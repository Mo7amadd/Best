package com.best.client.net

import android.content.Context
import android.content.pm.PackageManager
import android.net.ConnectivityManager
import android.net.NetworkCapabilities
import com.best.client.vpn.BestVpnService
import com.best.client.vpn.Session
import com.best.client.vpn.VpnState
import java.net.Inet4Address
import java.net.URL
import java.util.concurrent.Callable
import java.util.concurrent.Executors
import java.util.concurrent.TimeUnit
import org.json.JSONObject

/**
 * What the leak test (js/leak.js) judges, collected only when the user presses its button:
 *  - what an address service sees through the server, and what it sees of the phone itself (Best is
 *    outside its own VPN, so a plain request of Best shows the phone's own address);
 *  - what Android says it does with the other apps: which networks it sends into the tunnel, which
 *    DNS servers it gives them. Best can't send a request as another app, so this is read from the
 *    system, not from Best's own settings.
 */
object Leaks {

    private const val TRACE_V6 = "https://[2606:4700:4700::1111]/cdn-cgi/trace"
    private const val TIMEOUT_MS = 8_000
    private const val ALL_MS = 15_000L

    fun facts(ctx: Context, url: String): JSONObject {
        val s = VpnState.session
        if (s == null || VpnState.tunnel == null) throw IllegalStateException("NOT_CONNECTED")
        val pool = Executors.newFixedThreadPool(4) { r -> Thread(r, "best-leaks") }
        try {
            val server = pool.submit(Callable { ask(url, tunnel = true) })
            val own = pool.submit(Callable { ask(url, tunnel = false) })
            val own6 = pool.submit(Callable { ask(TRACE_V6, tunnel = false) })
            // Only when IPv6 is let through; otherwise Xray refuses it inside the tunnel.
            val server6 = pool.submit(Callable { if (s.ipv6) ask(TRACE_V6, tunnel = true) else null })
            val until = System.nanoTime() + TimeUnit.MILLISECONDS.toNanos(ALL_MS)
            fun body(f: java.util.concurrent.Future<String?>): Any = try {
                f.get(maxOf(1, until - System.nanoTime()), TimeUnit.NANOSECONDS)
            } catch (_: Exception) { null } ?: JSONObject.NULL
            val out = JSONObject()
                .put("mode", s.mode)
                .put("ipv6", s.ipv6)
                .put("server", body(server)).put("own", body(own)).put("own6", body(own6)).put("server6", body(server6))
                .put("system", if (s.mode == "proxy") JSONObject.NULL else system(ctx) ?: JSONObject.NULL)
                .put("lockdown", BestVpnService.lockdown() ?: JSONObject.NULL)
            apps(ctx, s, out)
            // Another connection by now: the answers would be about two different ones.
            return out.put("changed", VpnState.session !== s)
        } finally { pool.shutdownNow() }
    }

    private fun ask(url: String, tunnel: Boolean): String? = try {
        // "tunnel" falls back to a plain request when the connection has just ended: never taken for the server's.
        if (tunnel && VpnState.tunnel == null) null
        else Http.request("GET", URL(url), mapOf("User-Agent" to "Mozilla/5.0", "Accept" to "*/*"), timeoutMs = TIMEOUT_MS, tunnel = tunnel).use { r ->
            if (r.status !in 200..299) null else {
                val b = ByteArray(4000)
                var n = 0
                while (n < b.size) { val k = r.body.read(b, n, b.size - n); if (k < 0) break; n += k }
                String(b, 0, n, Charsets.UTF_8)
            }
        }
    } catch (_: Exception) { null }

    /** Best's VPN as Android runs it: { v4, v6: all of it goes into the tunnel; dns: only Best's }. Null when Android does not show it. */
    @Suppress("DEPRECATION") // the replacement (a callback) says the same, later
    private fun system(ctx: Context): JSONObject? = try {
        val cm = ctx.getSystemService(ConnectivityManager::class.java)
        cm.allNetworks.asSequence()
            .filter { cm.getNetworkCapabilities(it)?.hasTransport(NetworkCapabilities.TRANSPORT_VPN) == true }
            .mapNotNull { cm.getLinkProperties(it) }
            .firstOrNull { p -> p.linkAddresses.any { it.address.hostAddress == BestVpnService.TUN_V4 } }
            ?.let { p ->
                // A route without an interface is one that refuses.
                val open = p.routes.filter { it.isDefaultRoute && it.`interface` != null }
                JSONObject()
                    .put("v4", open.any { it.destination.address is Inet4Address })
                    .put("v6", open.any { it.destination.address !is Inet4Address })
                    .put("dns", p.dnsServers.isNotEmpty() && p.dnsServers.all { it.hostAddress == BestVpnService.TUN_DNS_V4 })
            }
    } catch (_: Exception) { null }

    /** The user's own choice of apps, counting only those on the phone. */
    private fun apps(ctx: Context, s: Session, out: JSONObject) {
        val n = if (s.appMode == "all") 0 else s.apps.count { p ->
            p != ctx.packageName && try { ctx.packageManager.getPackageInfo(p, 0); true } catch (_: PackageManager.NameNotFoundException) { false }
        }
        out.put("apps", if (n == 0) "all" else s.appMode).put("count", n)
    }
}
