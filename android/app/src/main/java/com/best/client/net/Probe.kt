package com.best.client.net

import android.content.Context
import android.os.SystemClock
import com.best.client.vpn.CoreLock
import com.best.client.vpn.SingBox
import java.io.InputStream
import java.net.DatagramPacket
import java.net.DatagramSocket
import java.net.InetSocketAddress
import java.net.Socket
import java.net.SocketTimeoutException
import java.net.URL
import libv2ray.CoreCallbackHandler
import libv2ray.Libv2ray
import org.json.JSONArray
import org.json.JSONObject

/**
 * Speed and UDP tests through one config (and the delay test of sing-box configs). A short-lived
 * core is started with the config's outbound and a SOCKS inbound on 127.0.0.1 with a random port,
 * user name and password (any app on the phone can reach 127.0.0.1, so the inbound is never open to
 * them), used, then stopped: Xray in-process, or sing-box (`core` "singbox") for configs Xray
 * can't open. Best itself is outside the VPN, so a running connection is not involved at all.
 */
object Probe {

    private val seq = java.util.concurrent.atomic.AtomicInteger()

    /**
     * Delay through the config; ms, or -1: how long a request takes on a connection that is already
     * open, which is what browsing feels like (as the quick in-process check and Windows measure it).
     */
    fun delay(ctx: Context, core: String, config: String, url: String, timeoutMs: Int): Long {
        val u = URL(url)
        require(u.protocol == "https" || u.protocol == "http") { "BAD_URL" }
        val host = u.host ?: throw IllegalArgumentException("BAD_URL")
        val port = if (u.port > 0) u.port else u.defaultPort
        return withProxy(ctx, core, config) { p ->
            val t0 = SystemClock.elapsedRealtime()
            Socks.connect(p, host, port, timeoutMs).use { raw ->
                val sock: Socket = if (u.protocol == "https") Socks.tls(raw, host, port, timeoutMs) else raw
                sock.soTimeout = timeoutMs
                val path = (u.path.ifEmpty { "/" }) + (u.query?.let { "?$it" } ?: "")
                val req = "GET $path HTTP/1.1\r\nHost: $host\r\nUser-Agent: Mozilla/5.0\r\nAccept: */*\r\n\r\n".toByteArray(Charsets.US_ASCII)
                val input = sock.getInputStream()
                val sent = SystemClock.elapsedRealtime()
                sock.getOutputStream().apply { write(req); flush() }
                val first = readHead(input)
                val now = SystemClock.elapsedRealtime()
                if (first.status !in 200..399) throw IllegalStateException("HTTP ${first.status}")
                // Over https the tunnel is up before the first request; over http that request still opened it.
                var best = if (u.protocol == "https") now - sent else now - t0
                // Asked once more on the same connection, when the first answer can be read to its end.
                val left = timeoutMs - (now - t0)
                if (first.keeps && first.length in 0..MAX_BODY && left > 20) try {
                    sock.soTimeout = minOf(left, best * 2 + 100).toInt()
                    skip(input, first.length)
                    val again = SystemClock.elapsedRealtime()
                    sock.getOutputStream().apply { write(req); flush() }
                    if (readHead(input).status in 200..399) best = minOf(best, SystemClock.elapsedRealtime() - again)
                } catch (_: Exception) {
                    // the site closes after one answer: the first one counts
                }
                maxOf(1L, best)
            }
        }
    }

    /** Download until the speed has settled, at most `seconds`; decimal MB/s, or -1 when nothing came through. */
    fun speed(ctx: Context, core: String, config: String, url: String, seconds: Int, cancelled: () -> Boolean): Double {
        val u = URL(url)
        require(u.protocol == "https" || u.protocol == "http") { "BAD_URL" }
        val host = u.host ?: throw IllegalArgumentException("BAD_URL")
        val port = if (u.port > 0) u.port else u.defaultPort
        return withProxy(ctx, core, config) { p ->
            Socks.connect(p, host, port, 10_000).use { raw ->
                val sock: Socket = if (u.protocol == "https") Socks.tls(raw, host, port) else raw
                sock.soTimeout = 10_000
                val path = (u.path.ifEmpty { "/" }) + (u.query?.let { "?$it" } ?: "")
                val req = "GET $path HTTP/1.1\r\nHost: $host\r\nUser-Agent: Mozilla/5.0\r\nAccept: */*\r\nAccept-Encoding: identity\r\nConnection: close\r\n\r\n"
                sock.getOutputStream().apply { write(req.toByteArray(Charsets.US_ASCII)); flush() }
                val input = sock.getInputStream()
                val status = readHead(input).status
                if (status !in 200..299) throw IllegalStateException("HTTP $status")
                val buf = ByteArray(64 * 1024)
                val limit = seconds.coerceIn(3, 30) * 1000L
                var bytes = 0L
                val t0 = SystemClock.elapsedRealtime()
                val rate = SpeedMeter()
                try {
                    while (!cancelled()) {
                        sock.soTimeout = maxOf(1L, limit - (SystemClock.elapsedRealtime() - t0)).toInt()
                        val n = input.read(buf)
                        if (n < 0) break
                        bytes += n
                        val at = SystemClock.elapsedRealtime() - t0
                        if (rate.add(at, bytes) || at >= limit) break
                    }
                } catch (_: SocketTimeoutException) {
                    // what arrived until the stall still counts
                }
                if (bytes <= 0) -1.0 else Math.round(rate.end(SystemClock.elapsedRealtime() - t0, bytes) * 100) / 100.0
            }
        }
    }

    /**
     * Does the config carry UDP, and how fast; ms, or -1. A time server (`host:port`, NTP) is asked
     * and, when it stays silent, a STUN server too (what calls and games use), so that one blocked
     * port does not look like "no UDP".
     */
    fun udp(ctx: Context, core: String, config: String, host: String, port: Int, timeoutMs: Int): Long = withProxy(ctx, core, config) { p ->
        val t0 = SystemClock.elapsedRealtime()
        val left = { timeoutMs - (SystemClock.elapsedRealtime() - t0) }
        val asks = mutableListOf<UdpAsk>()
        try {
            asks += UdpAsk(p, host, port, stun = false, timeoutMs)
            asks[0].send()
            var sent = SystemClock.elapsedRealtime()
            val later = minOf(700L, timeoutMs / 2L)
            while (left() > 0) {
                for (a in asks) {
                    val ms = a.answer(if (asks.size > 1) 60 else 100) ?: continue
                    // The first answer also paid for opening the tunnel: the answer to one more question is the delay.
                    a.send()
                    val warm = a.answer(minOf(ms + 50, maxOf(1L, left())).toInt())
                    return@withProxy maxOf(1L, if (warm != null) minOf(ms, warm) else ms)
                }
                if (asks.size == 1 && SystemClock.elapsedRealtime() - t0 >= later) {
                    // On an association of its own: some servers tie one to a single target.
                    asks += UdpAsk(p, STUN_HOST, STUN_PORT, stun = true, timeoutMs)
                    asks[1].send()
                }
                if (SystemClock.elapsedRealtime() - sent >= 1500) { // UDP may drop a packet: ask again
                    sent = SystemClock.elapsedRealtime()
                    asks.forEach { it.send() }
                }
            }
            -1L
        } finally {
            asks.forEach { it.close() }
        }
    }

    /** Questions to one UDP server over a SOCKS association of their own. */
    private class UdpAsk(p: Socks.Endpoint, host: String, port: Int, private val stun: Boolean, timeoutMs: Int) : AutoCloseable {
        private val control = Socket()
        private val socket = DatagramSocket()
        private val relay: InetSocketAddress
        private val head: ByteArray
        private val times = HashMap<String, Long>()
        private var first = 0L

        init {
            try {
                control.connect(InetSocketAddress(LOOPBACK, p.port), 3000)
                control.soTimeout = timeoutMs
                val out = control.getOutputStream()
                val input = control.getInputStream()
                Socks.authenticate(out, input, p)
                out.write(byteArrayOf(5, 3, 0, 1, 0, 0, 0, 0, 0, 0)); out.flush() // UDP ASSOCIATE; the relay address comes back
                val (relayHost, relayPort) = Socks.readReply(input)
                relay = InetSocketAddress(if (relayHost == null || relayHost.isAnyLocalAddress) LOOPBACK else relayHost, relayPort)
                val name = host.removePrefix("[").removeSuffix("]").toByteArray(Charsets.US_ASCII)
                head = byteArrayOf(0, 0, 0, 3, name.size.toByte()) + name + byteArrayOf((port shr 8).toByte(), port.toByte())
            } catch (e: Exception) {
                close()
                throw e
            }
        }

        /** NTP v3 with a random time stamp the server copies into its answer, or a STUN binding request with a random id. */
        fun send() {
            val id = ByteArray(if (stun) 12 else 8).also { random.nextBytes(it) }
            val body = if (stun) byteArrayOf(0, 1, 0, 0) + STUN_COOKIE + id else ByteArray(48).also { it[0] = 0x1b; id.copyInto(it, 40) }
            val now = SystemClock.elapsedRealtime()
            if (first == 0L) first = now
            times[key(id, 0, id.size)] = now
            socket.send(DatagramPacket(head + body, head.size + body.size, relay))
        }

        /** The ms of an answer that comes within `waitMs`, or null. */
        fun answer(waitMs: Int): Long? {
            socket.soTimeout = maxOf(1, waitMs)
            val a = DatagramPacket(ByteArray(2048), 2048)
            try { socket.receive(a) } catch (_: SocketTimeoutException) { return null }
            val now = SystemClock.elapsedRealtime()
            val d = a.data
            if (a.length <= 10) return null
            val at = 4 + when (d[3].toInt()) { 1 -> 4; 4 -> 16; 3 -> 1 + (d[4].toInt() and 0xFF); else -> return null } + 2
            val n = a.length - at
            if (n <= 0) return null
            val from = if (stun) (if (n >= 20) at + 8 else -1) else (if (n >= 48) at + 24 else -1)
            val sent = if (from < 0) null else times[key(d, from, if (stun) 12 else 8)]
            return now - (sent ?: first) // a target of the user's own may answer in its own way
        }

        private fun key(b: ByteArray, from: Int, n: Int) = (from until from + n).joinToString("") { "%02x".format(b[it]) }

        override fun close() {
            control.close()
            socket.close()
        }
    }

    // ---------------------------------------------------------------- core

    private val LOOPBACK = Local.LOOPBACK
    private val random = java.security.SecureRandom()
    private const val STUN_HOST = "stun.cloudflare.com"
    private const val STUN_PORT = 3478
    private val STUN_COOKIE = byteArrayOf(0x21, 0x12, 0xa4.toByte(), 0x42)
    private const val MAX_BODY = 256L * 1024

    private fun <T> withProxy(ctx: Context, core: String, config: String, work: (Socks.Endpoint) -> T): T {
        // The OpenVPN server in use: a second login with the same account can end the first, so its own connection is measured.
        if (core == "live") return work(com.best.client.vpn.VpnState.tunnel ?: throw IllegalStateException("not connected"))
        if (core != "singbox") return withCore(config, work)
        val sb = SingBox.start(ctx, config, "probe-${seq.incrementAndGet()}")
        try {
            return work(Socks.Endpoint(sb.port, sb.user, sb.pass))
        } finally {
            sb.stop()
        }
    }

    private object Quiet : CoreCallbackHandler {
        override fun onEmitStatus(p0: Long, p1: String?): Long = 0
        override fun shutdown(): Long = 0
        override fun startup(): Long = 0
    }

    private fun <T> withCore(config: String, work: (Socks.Endpoint) -> T): T {
        val p = Socks.Endpoint(Local.freePort(), Local.token(), Local.token())
        val json = JSONObject(config)
        val inbound = JSONObject()
            .put("tag", "probe-in")
            .put("listen", "127.0.0.1")
            .put("port", p.port)
            .put("protocol", "socks")
            .put("settings", JSONObject()
                .put("auth", "password")
                .put("accounts", JSONArray().put(JSONObject().put("user", p.user).put("pass", p.pass)))
                .put("udp", true)
                .put("ip", "127.0.0.1"))
        // The config's own inbounds (the local forwarder of an unencrypted server) stay; the probe
        // inbound has no routing rule, so its traffic takes the first outbound.
        val inbounds = json.optJSONArray("inbounds") ?: JSONArray()
        inbounds.put(inbound)
        json.put("inbounds", inbounds)
        val core = Libv2ray.newCoreController(Quiet)
        synchronized(CoreLock) { core.startLoop(json.toString(), 0) }
        try {
            Local.waitReady(p.port, 3000)
            return work(p)
        } finally {
            try { core.stopLoop() } catch (_: Exception) { }
        }
    }

    // ---------------------------------------------------------------- HTTP

    /** Status, length of the body (-1: not told) and whether the connection stays open for another request. */
    private class Head(val status: Int, val length: Long, val keeps: Boolean)

    /** Reads the status line and headers. */
    private fun readHead(input: InputStream): Head {
        val line = StringBuilder()
        var status = -1
        var length = -1L
        var keeps = true
        var total = 0
        while (true) {
            val c = input.read()
            if (c < 0 || ++total > 32 * 1024) throw IllegalStateException("connection closed")
            if (c != '\n'.code) { line.append(c.toChar()); continue }
            val l = line.toString().trimEnd('\r')
            line.setLength(0)
            when {
                status < 0 -> status = Regex("^HTTP/\\d(?:\\.\\d)? (\\d{3})").find(l)?.groupValues?.get(1)?.toInt() ?: throw IllegalStateException("not HTTP")
                l.isEmpty() -> return Head(status, if (status == 204 || status == 304) 0 else length, keeps)
                l.startsWith("content-length:", true) -> length = l.substringAfter(':').trim().toLongOrNull() ?: -1
                l.startsWith("connection:", true) && l.contains("close", true) -> keeps = false
            }
        }
    }

    private fun skip(input: InputStream, count: Long) {
        val buf = ByteArray(8192)
        var left = count
        while (left > 0) {
            val n = input.read(buf, 0, minOf(left, buf.size.toLong()).toInt())
            if (n < 0) throw IllegalStateException("connection closed")
            left -= n
        }
    }
}
