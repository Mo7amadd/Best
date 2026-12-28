package com.best.client.vpn

import android.os.Handler
import android.os.SystemClock
import com.best.client.net.Socks
import java.net.URL
import java.util.concurrent.Executors

/**
 * Does the connected server answer? The core stays "running" when its server is dead, so Best asks
 * through the tunnel: once after connecting, again when apps keep asking and nothing comes back,
 * and then every now and then until there is an answer. While everything works, nothing is sent.
 * The same rules as the Windows app. Main thread only; [ask] runs on a thread of its own and tells
 * true (an answer), false (none) or null (the phone itself is offline: that says nothing about the server).
 */
class Health(private val main: Handler, private val ask: () -> Boolean?, private val changed: (Boolean) -> Unit) {

    private val line = Executors.newCachedThreadPool { r -> Thread(r, "best-health") }
    private var seq = 0
    private var answers: Boolean? = null
    private var askedAt = 0L
    private var silentSince = 0L
    private var lastUp = 0L
    private var misses = 0
    private val again = Runnable { check() }

    fun start() {
        stop()
        check()
    }

    fun stop() {
        seq++
        main.removeCallbacks(again)
        answers = null
        askedAt = 0
        silentSince = 0
        misses = 0
    }

    fun close() {
        stop()
        line.shutdownNow()
    }

    fun check() {
        val mine = ++seq
        main.removeCallbacks(again)
        askedAt = now()
        line.execute {
            val r = try { ask() } catch (_: Exception) { false }
            main.post {
                if (mine != seq) return@post // disconnected, another server, or asked again
                silentSince = 0
                if (r != null) set(r)
                // set() may have started or ended something: only a question that is still open is repeated.
                if (mine == seq && r != true) main.postDelayed(again, AGAIN_MS[minOf(misses++, AGAIN_MS.size - 1)])
            }
        }
    }

    private fun set(now: Boolean) {
        if (now) misses = 0
        if (answers == now) return
        answers = now
        changed(now)
    }

    /**
     * Once a second: the tunnel's bytes of that second, and whether apps `opened` connections. `twoCores`: Xray hands everything to sing-box
     * on the phone itself, and the greeting between the two is counted as well (about 80 bytes up and
     * at most 26 down for each new connection), also when the server is dead: that is no answer.
     */
    fun traffic(up: Long, down: Long, opened: Boolean, twoCores: Boolean) {
        val answer = if (twoCores) down > GREETING && down > (up + lastUp) / 3 else down > 0
        lastUp = up
        if (askedAt == 0L) return
        val now = now()
        if (down > REAL_TRAFFIC && answers != true) {
            seq++
            main.removeCallbacks(again)
            set(true)
        }
        if (answer) silentSince = 0 else if ((up > 0 || opened) && silentSince == 0L) silentSince = now
        if (answers == true && silentSince > 0 && now - silentSince >= SILENT_MS && now - askedAt >= AGAIN_MS[0]) check()
    }

    /** Does not count while the phone sleeps. */
    private fun now() = SystemClock.uptimeMillis()

    companion object {
        private const val SILENT_MS = 8000L // apps ask, nothing comes back
        private const val REAL_TRAFFIC = 20_000L // bytes in one second: more than a refused handshake brings
        private const val GREETING = 32L // bytes
        private val AGAIN_MS = longArrayOf(15_000, 15_000, 30_000, 60_000) // between two questions
        private const val TIMEOUT_MS = 8000

        /** A request for `url` through the running connection: true when anything answered. */
        fun answered(via: Socks.Endpoint, url: String): Boolean {
            val u = URL(url)
            val port = if (u.port > 0) u.port else u.defaultPort
            return try {
                Socks.connect(via, u.host, port, TIMEOUT_MS).use { raw ->
                    val s = if (u.protocol == "https") Socks.tls(raw, u.host, port, TIMEOUT_MS) else raw
                    s.soTimeout = TIMEOUT_MS
                    s.getOutputStream().apply {
                        write("GET ${u.path.ifEmpty { "/" }} HTTP/1.1\r\nHost: ${u.host}\r\nUser-Agent: Mozilla/5.0\r\nConnection: close\r\n\r\n".toByteArray(Charsets.US_ASCII))
                        flush()
                    }
                    s.getInputStream().read() >= 0
                }
            } catch (_: Exception) { false }
        }
    }
}
