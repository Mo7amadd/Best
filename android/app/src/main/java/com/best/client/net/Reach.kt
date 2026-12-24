package com.best.client.net

import android.os.SystemClock
import java.net.InetAddress
import java.net.InetSocketAddress
import java.net.SocketTimeoutException
import java.nio.channels.SelectionKey
import java.nio.channels.Selector
import java.nio.channels.SocketChannel

/** Does a server's TCP port open, and how fast. Nothing is sent. */
object Reach {

    /**
     * Milliseconds until the first address of `host` accepts a connection (the name lookup is not
     * counted). Every address is tried at once: a broken IPv6 must not hide a working IPv4. Throws
     * when none does.
     */
    fun open(host: String, port: Int, timeoutMs: Int): Long {
        val ips = InetAddress.getAllByName(host).take(8)
        val channels = ArrayList<SocketChannel>()
        var last: Exception? = null
        Selector.open().use { selector ->
            try {
                val t0 = SystemClock.elapsedRealtime()
                for (ip in ips) try {
                    val c = SocketChannel.open()
                    channels += c
                    c.configureBlocking(false)
                    if (c.connect(InetSocketAddress(ip, port))) return maxOf(1L, SystemClock.elapsedRealtime() - t0)
                    c.register(selector, SelectionKey.OP_CONNECT)
                } catch (e: Exception) { last = e }
                while (selector.keys().any { it.isValid }) {
                    val left = timeoutMs - (SystemClock.elapsedRealtime() - t0)
                    if (left <= 0) throw SocketTimeoutException()
                    selector.select(left)
                    val ready = selector.selectedKeys().toList()
                    selector.selectedKeys().clear()
                    for (k in ready) try {
                        if ((k.channel() as SocketChannel).finishConnect()) return maxOf(1L, SystemClock.elapsedRealtime() - t0)
                    } catch (e: Exception) {
                        last = e
                        k.cancel()
                    }
                }
                throw last ?: java.net.ConnectException()
            } finally {
                channels.forEach { try { it.close() } catch (_: Exception) { } }
            }
        }
    }
}
