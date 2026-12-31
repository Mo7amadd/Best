package com.best.client.net

import android.content.Context
import android.os.SystemClock
import android.util.Log
import com.best.client.BuildConfig
import java.net.InetAddress
import libv2ray.Libv2ray
import org.json.JSONArray
import org.json.JSONObject

/** The quick tests a page may ask for: delay through a config, time to a server's port, addresses of server names. */
object Measure {

    private const val MAX_CONFIG = 2 * 1024 * 1024
    private const val DEFAULT_TEST_URL = "https://www.gstatic.com/generate_204"
    private val NAME = Regex("^[a-z0-9.-]{1,253}$")

    fun delay(ctx: Context, a: JSONObject): JSONObject {
        val config = a.getString("config")
        require(config.length <= MAX_CONFIG) { "TOO_LARGE" }
        val url = a.optString("url").ifBlank { DEFAULT_TEST_URL }
        require(url.startsWith("https://") || url.startsWith("http://")) { "BAD_URL" }
        val core = coreOf(a)
        // The quick in-process check drops inbounds; a config that needs its own (the local
        // forwarder of an unencrypted server) runs in a short-lived full core instead.
        val withInbounds = (JSONObject(config).optJSONArray("inbounds")?.length() ?: 0) > 0
        val timeout = a.optInt("timeout", 6000).coerceIn(1000, 15_000)
        return try {
            val ms = if (core != "xray" || withInbounds) Probe.delay(ctx, core, config, url, timeout) else xrayDelay(config, url, timeout)
            JSONObject().put("ms", ms).apply { if (ms <= 0) put("error", "failed") }
        } catch (e: Exception) {
            if (BuildConfig.DEBUG) Log.w("BestMeasure", "delay", e)
            JSONObject().put("ms", -1).put("error", reasonOf(e))
        }
    }

    /**
     * The library stops at the first error, so one dropped connection would show a working server as
     * failed: asked once more when that error came early, within the same total time.
     */
    private fun xrayDelay(config: String, url: String, timeoutMs: Int): Long {
        val end = SystemClock.elapsedRealtime() + timeoutMs
        return try {
            Libv2ray.measureOutboundDelay(config, url, seconds(timeoutMs.toLong()))
        } catch (e: Exception) {
            val left = end - SystemClock.elapsedRealtime()
            if (left < 1000) throw e
            Libv2ray.measureOutboundDelay(config, url, seconds(left))
        }
    }

    private fun seconds(ms: Long) = (ms + 999) / 1000

    /** Time to open a TCP connection to the server (name lookup not counted), with the reason when it fails. */
    fun tcping(a: JSONObject): JSONObject {
        val host = a.getString("host")
        val port = a.getInt("port")
        require(host.length in 1..253 && port in 1..65535) { "BAD_ARGUMENTS" }
        return try {
            JSONObject().put("ms", Reach.open(host, port, a.optInt("timeout", 5000).coerceIn(500, 10_000)))
        } catch (e: Exception) {
            JSONObject().put("ms", -1).put("error", reasonOf(e))
        }
    }

    /**
     * Addresses of server names, looked up by Android (its own DNS settings, Private DNS too) so
     * sing-box never has to find a DNS server by itself.
     */
    fun resolve(a: JSONObject): JSONObject {
        val arr = a.getJSONArray("names")
        val names = (0 until minOf(arr.length(), 24)).map { arr.getString(it).lowercase() }.filter { NAME.matches(it) }
        val out = JSONObject()
        for (n in names) {
            val ips = try { InetAddress.getAllByName(n).mapNotNull { it.hostAddress }.distinct().take(8) } catch (_: Exception) { emptyList() }
            if (ips.isNotEmpty()) out.put(n, JSONArray(ips))
        }
        return out
    }

    fun coreOf(a: JSONObject) = a.optString("core").takeIf { it == "singbox" || it == "live" } ?: "xray"

    /** Why a test failed, short and readable, for the Logs page (never an address of the phone). */
    fun reasonOf(e: Throwable): String = when (e) {
        is java.net.SocketTimeoutException -> "timeout"
        is java.net.ConnectException -> "connection refused"
        is java.net.UnknownHostException -> "name not found"
        is java.net.NoRouteToHostException -> "host unreachable"
        is javax.net.ssl.SSLException -> "TLS: ${e.message ?: e.javaClass.simpleName}"
        else -> e.message?.takeIf { it.isNotBlank() } ?: e.javaClass.simpleName
    }.lineSequence().first().take(120)
}
