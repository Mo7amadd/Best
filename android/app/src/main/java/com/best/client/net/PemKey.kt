package com.best.client.net

import android.util.Base64
import java.security.MessageDigest
import javax.crypto.Cipher
import javax.crypto.Mac
import javax.crypto.spec.IvParameterSpec
import javax.crypto.spec.SecretKeySpec

/**
 * Opens a private key that is protected with a password (OpenVPN client files). sing-box cannot
 * read such keys. Both kinds OpenSSL writes: PKCS #8 (PBES2 with PBKDF2) and the older form with a
 * "DEK-Info" header.
 */
object PemKey {

    /** The key as PEM without a password; throws OVPN_KEY_PASSWORD when the password does not open it. */
    fun unlock(pem: String, password: String): String {
        val m = PEM.find(pem) ?: throw IllegalStateException("OVPN_KEY_FORMAT")
        val label = m.groupValues[1]
        val body = m.groupValues[2]
        val info = DEK.find(body)
        val data = try { Base64.decode(if (info == null) body else body.substring(info.range.last + 1), Base64.DEFAULT) } catch (_: IllegalArgumentException) { throw IllegalStateException("OVPN_KEY_FORMAT") }
        val secret = password.toByteArray(Charsets.UTF_8)
        val plain = if (info != null) legacy(data, info.groupValues[1].uppercase(), hex(info.groupValues[2]), secret)
        else if (label == "ENCRYPTED PRIVATE KEY") pbes2(data, secret)
        else throw IllegalStateException("OVPN_KEY_FORMAT")
        // Wrong passwords can leave valid padding by chance: the result must be one whole ASN.1 sequence.
        val whole = try { Der(plain).let { it.enter(0x30); it.end == plain.size } } catch (_: Exception) { false }
        if (!whole) throw IllegalStateException("OVPN_KEY_PASSWORD")
        val name = if (info != null) label else "PRIVATE KEY"
        val text = Base64.encodeToString(plain, Base64.NO_WRAP).chunked(64).joinToString("\n")
        return "-----BEGIN $name-----\n$text\n-----END $name-----"
    }

    private fun legacy(data: ByteArray, cipher: String, iv: ByteArray, password: ByteArray): ByteArray {
        val (algorithm, length) = when (cipher) {
            "AES-128-CBC" -> "AES" to 16
            "AES-192-CBC" -> "AES" to 24
            "AES-256-CBC" -> "AES" to 32
            "DES-EDE3-CBC" -> "DESede" to 24
            else -> throw IllegalStateException("OVPN_KEY_FORMAT")
        }
        // OpenSSL's own derivation: MD5 over what came before, the password and the first 8 bytes of the IV.
        var key = ByteArray(0)
        var last = ByteArray(0)
        while (key.size < length) {
            last = MessageDigest.getInstance("MD5").digest(last + password + iv.copyOf(8))
            key += last
        }
        return decrypt(algorithm, key.copyOf(length), iv, data)
    }

    private fun pbes2(der: ByteArray, password: ByteArray): ByteArray {
        val d = Der(der)
        d.enter(0x30)
        d.enter(0x30)
        if (d.oid() != "2a864886f70d01050d") throw IllegalStateException("OVPN_KEY_FORMAT") // PBES2
        d.enter(0x30)
        d.enter(0x30)
        if (d.oid() != "2a864886f70d01050c") throw IllegalStateException("OVPN_KEY_FORMAT") // PBKDF2
        val kdfEnd = d.enter(0x30)
        val salt = d.take(0x04)
        val rounds = d.take(0x02).fold(0L) { n, b -> (n shl 8) or (b.toLong() and 0xFF) }
        if (rounds !in 1..10_000_000L) throw IllegalStateException("OVPN_KEY_FORMAT")
        if (d.pos < kdfEnd && d.tag() == 0x02) d.take(0x02) // the key's length, known from the cipher
        var mac = "HmacSHA1"
        if (d.pos < kdfEnd) {
            d.enter(0x30)
            mac = when (d.oid()) {
                "2a864886f70d0207" -> "HmacSHA1"
                "2a864886f70d0209" -> "HmacSHA256"
                "2a864886f70d020a" -> "HmacSHA384"
                "2a864886f70d020b" -> "HmacSHA512"
                else -> throw IllegalStateException("OVPN_KEY_FORMAT")
            }
        }
        d.pos = kdfEnd
        d.enter(0x30)
        val (algorithm, length) = when (d.oid()) {
            "60864801650304" + "0102" -> "AES" to 16
            "60864801650304" + "0116" -> "AES" to 24
            "60864801650304" + "012a" -> "AES" to 32
            "2a864886f70d0307" -> "DESede" to 24
            else -> throw IllegalStateException("OVPN_KEY_FORMAT")
        }
        val iv = d.take(0x04)
        return decrypt(algorithm, pbkdf2(mac, password, salt, rounds, length), iv, d.take(0x04))
    }

    private fun pbkdf2(name: String, password: ByteArray, salt: ByteArray, rounds: Long, length: Int): ByteArray {
        val mac = Mac.getInstance(name)
        mac.init(SecretKeySpec(if (password.isEmpty()) ByteArray(1) else password, name))
        var out = ByteArray(0)
        var block = 1
        while (out.size < length) {
            var u = mac.doFinal(salt + byteArrayOf((block shr 24).toByte(), (block shr 16).toByte(), (block shr 8).toByte(), block.toByte()))
            val t = u.copyOf()
            for (i in 1 until rounds) {
                u = mac.doFinal(u)
                for (k in t.indices) t[k] = (t[k].toInt() xor u[k].toInt()).toByte()
            }
            out += t
            block++
        }
        return out.copyOf(length)
    }

    private fun decrypt(algorithm: String, key: ByteArray, iv: ByteArray, data: ByteArray): ByteArray = try {
        Cipher.getInstance("$algorithm/CBC/PKCS5Padding").run {
            init(Cipher.DECRYPT_MODE, SecretKeySpec(key, algorithm), IvParameterSpec(iv))
            doFinal(data)
        }
    } catch (_: java.security.GeneralSecurityException) {
        throw IllegalStateException("OVPN_KEY_PASSWORD")
    }

    private fun hex(s: String) = ByteArray(s.length / 2) { s.substring(it * 2, it * 2 + 2).toInt(16).toByte() }

    /** Just enough ASN.1 to walk through the header of an encrypted key. */
    private class Der(private val b: ByteArray) {
        var pos = 0
        var end = 0

        fun tag() = b[pos].toInt() and 0xFF

        /** Steps into the element (checked to be `tag`); returns where it ends. */
        fun enter(tag: Int): Int {
            if (tag() != tag) throw IllegalStateException("OVPN_KEY_FORMAT")
            var n = b[pos + 1].toInt() and 0xFF
            pos += 2
            if (n and 0x80 != 0) {
                val bytes = n and 0x7F
                if (bytes !in 1..3) throw IllegalStateException("OVPN_KEY_FORMAT")
                n = 0
                repeat(bytes) { n = (n shl 8) or (b[pos++].toInt() and 0xFF) }
            }
            end = pos + n
            if (end > b.size) throw IllegalStateException("OVPN_KEY_FORMAT")
            return end
        }

        fun take(tag: Int): ByteArray {
            val to = enter(tag)
            return b.copyOfRange(pos, to).also { pos = to }
        }

        fun oid() = take(0x06).joinToString("") { "%02x".format(it) }
    }

    private val PEM = Regex("-----BEGIN ([A-Z0-9 ]*PRIVATE KEY)-----([\\s\\S]+?)-----END")
    private val DEK = Regex("DEK-Info:\\s*([A-Za-z0-9-]+),([0-9A-Fa-f]{16,32})\\s")
}
