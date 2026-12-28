package com.best.client.vpn

import android.content.Context
import android.system.Os
import android.system.OsConstants
import java.io.File
import java.io.FileDescriptor
import java.io.RandomAccessFile

/**
 * Did an app open a connection through the server since the last look? With a dead server Xray
 * counts no bytes at all, so this is the only sign that apps are asking. Xray names each connection
 * in its access log; that goes into a pipe here, is looked at once a second and forgotten: the
 * sites are never written down. When the user keeps the access log, its new lines are read instead.
 */
class Opened(ctx: Context, private val kept: File?) {

    private var pipe: FileDescriptor? = null
    private var seen = 0L
    private val buf = ByteArray(16 * 1024)

    /** Where Xray writes its access log. */
    val target: String

    init {
        target = kept?.path ?: try {
            val f = File(ctx.noBackupFilesDir, "opened")
            f.delete()
            Os.mkfifo(f.path, OsConstants.S_IRUSR or OsConstants.S_IWUSR)
            // Open for both ends, so neither side ever waits for the other.
            pipe = Os.open(f.path, OsConstants.O_RDWR or OsConstants.O_NONBLOCK, 0)
            f.path
        } catch (_: Exception) { "none" } // silence is then noticed by the bytes alone
    }

    @Synchronized
    fun sinceLast(): Boolean = try { if (kept != null) fromFile(kept) else fromPipe() } catch (_: Exception) { false }

    private fun fromPipe(): Boolean {
        val fd = pipe ?: return false
        var any = false
        while (true) {
            val n = try { Os.read(fd, buf, 0, buf.size) } catch (_: Exception) { 0 } // nothing there
            if (n <= 0) return any
            if (!any) any = isProxied(String(buf, 0, n, Charsets.ISO_8859_1))
        }
    }

    private fun fromFile(f: File): Boolean {
        val len = f.length()
        val from = if (len < seen) 0 else maxOf(seen, len - buf.size) // cut in between: from the start
        seen = len
        if (len <= from) return false
        return RandomAccessFile(f, "r").use { r ->
            r.seek(from)
            val n = r.read(buf)
            n > 0 && isProxied(String(buf, 0, n, Charsets.ISO_8859_1))
        }
    }

    /** After Xray has stopped writing. */
    @Synchronized
    fun close() {
        pipe?.let { try { Os.close(it) } catch (_: Exception) { } }
        pipe = null
    }

    private companion object {
        /** "… accepted tcp:1.2.3.4:443 [tun -> proxy]": anything but what stays on the phone's own network. */
        val PROXIED = Regex("(?:>>|->) (?!direct|block|best-block|dns-out|loop-out)")
        fun isProxied(text: String) = PROXIED.containsMatchIn(text)
    }
}
