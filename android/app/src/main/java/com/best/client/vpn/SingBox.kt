package com.best.client.vpn

import android.content.Context
import android.util.Log
import com.best.client.BuildConfig
import com.best.client.net.Local
import java.io.File
import org.json.JSONArray
import org.json.JSONObject

/**
 * sing-box, for configs Xray can't open. The official sing-box program for Android is packed as
 * lib/<abi>/libsingbox.so (Android only lets apps run programs from their library folder) and
 * started with a config holding just that server and one SOCKS inbound on 127.0.0.1, protected by
 * a random user name and password. It runs as Best itself, so like Best it is outside the VPN.
 * The config file is private to Best and removed as soon as sing-box has read it.
 */
object SingBox {

    private const val TAG = "BestSingBox"
    private const val START_TIMEOUT_MS = 8000L
    // Until an OpenVPN tunnel is up: the first address, then each further one of the file (three at most).
    private const val TUNNEL_MS = 25_000L
    private const val NEXT_ADDRESS_MS = 15_000L
    private const val PROBE_TUNNEL_MS = 15_000L

    class Running internal constructor(val process: Process, val port: Int, val user: String, val pass: String) {
        @Volatile var stopping = false

        val alive: Boolean get() = isAlive(process)

        fun stop() {
            stopping = true
            process.destroy()
            val until = android.os.SystemClock.elapsedRealtime() + 2000
            while (isAlive(process) && android.os.SystemClock.elapsedRealtime() < until) {
                try { Thread.sleep(50) } catch (_: InterruptedException) { break }
            }
            if (isAlive(process) && android.os.Build.VERSION.SDK_INT >= 26) process.destroyForcibly()
        }
    }

    /** Process.isAlive needs Android 8; this works on 7 too. */
    fun isAlive(p: Process): Boolean = try {
        p.exitValue()
        false
    } catch (_: IllegalThreadStateException) {
        true
    }

    private fun binary(ctx: Context) = File(ctx.applicationInfo.nativeLibraryDir, "libsingbox.so")

    fun available(ctx: Context) = binary(ctx).isFile

    fun version(ctx: Context): String = try {
        val p = ProcessBuilder(binary(ctx).path, "version").redirectErrorStream(true).start()
        val text = p.inputStream.bufferedReader().use { it.readText() }
        p.waitFor()
        Regex("version ([0-9][0-9A-Za-z.+-]*)").find(text)?.groupValues?.get(1).orEmpty()
    } catch (_: Exception) {
        ""
    }

    /** What the log says about an OpenVPN tunnel: nothing yet, up, or why it ended. */
    private class Tunnel(val addresses: Int) {
        @Volatile var up = false
        @Volatile var ended: String? = null

        fun read(line: String) {
            if (line.contains("openvpn-client[proxy]: tunnel established")) up = true
            else if (ended == null) Regex("openvpn-client\\[proxy]: client terminated: (.*)").find(line)?.let { ended = it.groupValues[1] }
        }

        fun await(timeoutMs: Long, alive: () -> Boolean, cancelled: () -> Boolean) {
            val until = android.os.SystemClock.elapsedRealtime() + timeoutMs
            while (!up) {
                if (cancelled()) throw IllegalStateException("CANCELLED")
                ended?.let { throw IllegalStateException(if (it.contains("authentication failed", true)) "OVPN_AUTH_FAILED" else "OVPN_REFUSED") }
                if (!alive()) throw IllegalStateException("SINGBOX_START")
                if (android.os.SystemClock.elapsedRealtime() > until) throw IllegalStateException("OVPN_NO_ANSWER")
                Thread.sleep(80)
            }
        }
    }

    /** An OpenVPN server by itself (not in a group): its tunnel needs a few seconds after sing-box has started. */
    private fun tunnelOf(json: JSONObject): Tunnel? {
        val list = json.optJSONArray("endpoints") ?: return null
        val e = (0 until list.length()).mapNotNull { list.optJSONObject(it) }.firstOrNull { it.optString("type") == "openvpn-client" && it.optString("tag") == "proxy" } ?: return null
        // Only the "info" lines tell when the tunnel is up; drain() keeps the others out of the log.
        json.put("log", (json.optJSONObject("log") ?: JSONObject()).put("level", "info"))
        return Tunnel(e.optJSONArray("servers")?.length() ?: 1)
    }

    /**
     * Starts sing-box with `config` (no inbounds) plus the SOCKS inbound; returns once it listens
     * and an OpenVPN tunnel is up. `cancelled` ends that wait early.
     */
    fun start(ctx: Context, config: String, name: String, cancelled: () -> Boolean = { false }): Running {
        if (!available(ctx)) throw IllegalStateException("NEEDS_SINGBOX")
        val json = JSONObject(config)
        val tunnel = tunnelOf(json)
        val probe = name.startsWith("probe")
        val port = Local.freePort()
        val user = Local.token()
        val pass = Local.token()
        json.put("inbounds", JSONArray().put(JSONObject()
            .put("type", "socks")
            .put("tag", "best-in")
            .put("listen", "127.0.0.1")
            .put("listen_port", port)
            .put("users", JSONArray().put(JSONObject().put("username", user).put("password", pass)))))
        // Nothing that opens other listeners or writes files elsewhere.
        json.remove("experimental")
        val dir = File(ctx.noBackupFilesDir, "singbox").apply { mkdirs() }
        val file = File(dir, "$name.json")
        file.writeText(json.toString())
        file.setReadable(false, false)
        file.setReadable(true, true)
        val process = try {
            ProcessBuilder(binary(ctx).path, "run", "-c", file.path, "-D", dir.path, "--disable-color")
                .directory(dir)
                .redirectErrorStream(true)
                // Naive configs load Chromium's network library (libcronet.so) from next to sing-box.
                .apply {
                    environment()["LD_LIBRARY_PATH"] = ctx.applicationInfo.nativeLibraryDir
                    // Up-to-date root certificates (see BestApp.caBundle).
                    val ca = File(ctx.filesDir, "xray/${com.best.client.BestApp.CA_FILE}")
                    if (ca.isFile) environment()["SSL_CERT_FILE"] = ca.absolutePath
                }
                .start()
        } catch (e: Exception) {
            file.delete()
            throw IllegalStateException("SINGBOX_START")
        }
        drain(process, if (probe) null else ctx.applicationContext, tunnel)
        val running = Running(process, port, user, pass)
        try {
            Local.waitReady(port, START_TIMEOUT_MS) { isAlive(process) }
        } catch (e: Exception) {
            running.stop()
            throw IllegalStateException("SINGBOX_START")
        } finally {
            file.delete()
        }
        try {
            tunnel?.await(if (probe) PROBE_TUNNEL_MS else TUNNEL_MS + NEXT_ADDRESS_MS * minOf(tunnel.addresses - 1, 3), { isAlive(process) }, cancelled)
        } catch (e: Exception) {
            running.stop()
            throw e
        }
        return running
    }

    /**
     * Reads sing-box's output so it never blocks on a full pipe. The connection's sing-box (not the
     * short ones of the tests) goes to the Logs page; its level is in the line ("ERROR [..] …").
     */
    private fun drain(p: Process, logTo: Context?, tunnel: Tunnel?) {
        Thread({
            try {
                p.inputStream.bufferedReader().useLines { lines ->
                    lines.forEach { line ->
                        if (BuildConfig.DEBUG) Log.d(TAG, line.take(300))
                        tunnel?.read(line)
                        if (logTo != null) {
                            val m = Regex("^(?:\\S+ \\S+ \\S+ )?(TRACE|DEBUG|INFO|WARN|ERROR|FATAL|PANIC)\\b\\s*(.*)$").find(line)
                            val level = when (m?.groupValues?.get(1)) { "TRACE", "DEBUG" -> "debug"; "INFO" -> "info"; "WARN" -> "warning"; null -> "info"; else -> "error" }
                            // With a tunnel the level is "info", which also names every site: those lines stay out.
                            if (tunnel == null || level == "error" || (line.contains("openvpn-client[") && !line.contains("]: outbound "))) Logs.add(logTo, level, "sing-box", m?.groupValues?.get(2) ?: line)
                        }
                    }
                }
            } catch (_: Exception) { }
        }, "best-singbox-log").apply { isDaemon = true }.start()
    }

    /**
     * Points Xray's "proxy" SOCKS outbound (built with a placeholder) at the running sing-box.
     * The outbound is in the flat form (address, port, user, pass in settings); the older nested
     * one (settings.servers[0] with users) is still understood.
     */
    fun linkXray(xrayConfig: String, sb: Running): String {
        val json = JSONObject(xrayConfig)
        val outs = json.getJSONArray("outbounds")
        for (i in 0 until outs.length()) {
            val o = outs.getJSONObject(i)
            if (o.optString("tag") != "proxy" || o.optString("protocol") != "socks") continue
            val settings = o.getJSONObject("settings")
            val nested = settings.optJSONArray("servers")?.optJSONObject(0)
            val server = nested ?: settings
            if (server.optString("address") != "127.0.0.1") break
            server.put("port", sb.port)
            if (nested != null) {
                server.put("users", JSONArray().put(JSONObject().put("user", sb.user).put("pass", sb.pass)))
            } else {
                server.put("user", sb.user)
                server.put("pass", sb.pass)
            }
            return json.toString()
        }
        throw IllegalStateException("CORE_CONFIG")
    }
}
