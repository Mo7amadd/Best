package com.best.client.net

import java.io.ByteArrayOutputStream
import java.net.Inet4Address
import java.net.InetAddress
import java.net.URL
import android.util.Base64

/**
 * One server name → one IP, with the resolver chosen for a subscription ("Pre-resolve server
 * names", as on Windows): the phone's own DNS, or DoH by IP (RFC 8484), so the answer is one that
 * the local DNS did not touch. The page checks that the IP is a public one before using it.
 */
object PreResolve {

    /** The DoH servers on offer (by IP: a DoH server given by name would first need the very DNS this avoids). */
    private val DOH = setOf("https://1.1.1.1/dns-query", "https://8.8.8.8/dns-query")
    private val NAME = Regex("^[a-z0-9.-]{1,253}$")

    /** "" when nothing usable came back in time. `tunnel`: the DoH request goes through the connection (when there is one). */
    fun resolve(resolver: String, name: String, ipv4Only: Boolean, tunnel: Boolean): String {
        val n = name.lowercase().trimEnd('.')
        if (!NAME.matches(n) || !n.contains('.') || !n.any { it in 'a'..'z' }) return ""
        if (resolver == "localhost") {
            val all = try { InetAddress.getAllByName(n).toList() } catch (_: Exception) { emptyList() }
            val pick = all.firstOrNull { it is Inet4Address } ?: if (ipv4Only) null else all.firstOrNull()
            return pick?.hostAddress ?: ""
        }
        if (resolver !in DOH) return ""
        for (type in if (ipv4Only) listOf(1) else listOf(1, 28)) {
            val q = Base64.encodeToString(query(n, type), Base64.URL_SAFE or Base64.NO_PADDING or Base64.NO_WRAP)
            val ips = try {
                Http.request("GET", URL("$resolver?dns=$q"), mapOf("Accept" to "application/dns-message"), timeoutMs = 6_000, tunnel = tunnel).use { res ->
                    if (res.status != 200) emptyList() else answers(readUpTo(res.body, 64 * 1024), type)
                }
            } catch (_: Exception) { emptyList() }
            if (ips.isNotEmpty()) return ips[0]
        }
        return ""
    }

    /** At most `max` bytes of a stream (readNBytes needs Android 13). */
    private fun readUpTo(input: java.io.InputStream, max: Int): ByteArray {
        val out = ByteArrayOutputStream()
        val buf = ByteArray(4096)
        while (out.size() < max) {
            val n = input.read(buf, 0, minOf(buf.size, max - out.size()))
            if (n < 0) break
            out.write(buf, 0, n)
        }
        return out.toByteArray()
    }

    /** A DNS query for `name` (type 1 = A, 28 = AAAA). */
    private fun query(name: String, type: Int): ByteArray {
        val out = ByteArrayOutputStream()
        out.write(byteArrayOf(0, 0, 1, 0, 0, 1, 0, 0, 0, 0, 0, 0))
        for (label in name.split('.')) {
            require(label.isNotEmpty() && label.length <= 63) { "bad name" }
            out.write(label.length)
            out.write(label.toByteArray(Charsets.US_ASCII))
        }
        out.write(byteArrayOf(0, (type shr 8).toByte(), type.toByte(), 0, 1))
        return out.toByteArray()
    }

    /** Skips a (possibly compressed) name at `start`; the offset after it. */
    private fun skipName(b: ByteArray, start: Int): Int {
        var i = start
        repeat(128) {
            require(i < b.size) { "short answer" }
            val len = b[i].toInt() and 0xff
            if (len == 0) return i + 1
            if (len and 0xc0 == 0xc0) return i + 2
            i += len + 1
        }
        throw IllegalArgumentException("bad name")
    }

    private fun u16(b: ByteArray, i: Int): Int {
        require(i + 1 < b.size) { "short answer" }
        return ((b[i].toInt() and 0xff) shl 8) or (b[i + 1].toInt() and 0xff)
    }

    /** The addresses of `type` in an answer (empty on an error code or a malformed answer). */
    private fun answers(b: ByteArray, type: Int): List<String> = try {
        require(b.size >= 12 && (b[3].toInt() and 15) == 0)
        val qd = u16(b, 4)
        val an = u16(b, 6)
        var i = 12
        repeat(qd) { i = skipName(b, i) + 4 }
        val out = mutableListOf<String>()
        for (a in 0 until minOf(an, 64)) {
            i = skipName(b, i)
            val t = u16(b, i)
            val len = u16(b, i + 8)
            val start = i + 10
            if (start + len > b.size) break
            if (t == type && ((type == 1 && len == 4) || (type == 28 && len == 16))) {
                InetAddress.getByAddress(b.copyOfRange(start, start + len)).hostAddress?.let { out.add(it.substringBefore('%')) }
            }
            i = start + len
        }
        out
    } catch (_: Exception) { emptyList() }
}
