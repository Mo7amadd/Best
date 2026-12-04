package com.best.client.net

import com.best.client.vpn.VpnState

/**
 * Does the connected server reach IPv6? Asked through the connection (Best's own SOCKS inbound),
 * with an IPv4 check next to it: when even IPv4 fails the network is just slow or down, and nothing
 * is concluded. Used with "IPv6 through the VPN" on: many servers have no IPv6 exit, and then
 * IPv6-first apps hang (the VPN takes their connection, the server cannot carry it, and they never
 * fall back to IPv4). As on Windows.
 */
object Ipv6Probe {

    // Cloudflare's resolver answers TLS on 443 at both addresses, with a certificate for this name.
    private const val V4 = "1.1.1.1"
    private const val V6 = "2606:4700:4700::1111"
    private const val NAME = "one.one.one.one"
    private const val TIMEOUT_MS = 7_000

    /** true: the server reaches IPv6; false: IPv4 works through it, IPv6 not (asked twice); null: not known. */
    fun serverHasIpv6(): Boolean? {
        val via = VpnState.tunnel ?: return null
        var v4 = false
        val t = Thread { v4 = handshake(via, V4) }.apply { start() }
        val v6 = handshake(via, V6)
        t.join(TIMEOUT_MS + 3_000L)
        if (v6) return true
        if (!v4) return null
        // IPv4 fine, IPv6 not: once more before deciding (a single lost handshake is not enough).
        return handshake(via, V6)
    }

    private fun handshake(via: Socks.Endpoint, ip: String): Boolean = try {
        Socks.tls(Socks.connect(via, ip, 443, TIMEOUT_MS), NAME, 443, TIMEOUT_MS).close()
        true
    } catch (_: Exception) { false }
}
