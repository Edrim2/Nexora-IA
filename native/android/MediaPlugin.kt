// NEXORA AI — galeria e compartilhamento de imagens
// Salva imagens criadas/editadas na galeria (Pictures/NEXORA) via MediaStore
// e compartilha pelo menu do sistema usando FileProvider.
package br.com.edrim2.nexoraai

import android.content.ContentValues
import android.content.Intent
import android.net.Uri
import android.os.Build
import android.os.Environment
import android.provider.MediaStore
import android.util.Base64
import androidx.core.content.FileProvider
import com.getcapacitor.JSObject
import com.getcapacitor.Plugin
import com.getcapacitor.PluginCall
import com.getcapacitor.PluginMethod
import com.getcapacitor.annotation.CapacitorPlugin
import java.io.File

@CapacitorPlugin(name = "Media")
class MediaPlugin : Plugin() {

    private data class DecodedImage(val bytes: ByteArray, val mime: String, val extension: String)

    private fun extensionFor(mime: String): String = when (mime) {
        "image/png" -> "png"
        "image/webp" -> "webp"
        "image/gif" -> "gif"
        else -> "jpg"
    }

    private fun decodeDataUrl(dataUrl: String): DecodedImage {
        val match = Regex("^data:([^;,]+)?(;base64)?,(.*)$", RegexOption.DOT_MATCHES_ALL).matchEntire(dataUrl)
            ?: throw IllegalArgumentException("Imagem inválida.")
        if (match.groupValues[2] != ";base64") throw IllegalArgumentException("Imagem precisa estar em base64.")
        val mime = match.groupValues[1].lowercase().ifBlank { "image/jpeg" }
        if (!mime.startsWith("image/")) throw IllegalArgumentException("Arquivo não é uma imagem.")
        val bytes = Base64.decode(match.groupValues[3], Base64.DEFAULT)
        if (bytes.isEmpty()) throw IllegalArgumentException("Imagem vazia.")
        return DecodedImage(bytes, mime, extensionFor(mime))
    }

    private fun safeFilename(filename: String?, image: DecodedImage): String {
        val base = (filename ?: "nexora-imagem").substringAfterLast('/').substringAfterLast('\\')
            .replace(Regex("[^A-Za-z0-9._-]"), "-")
            .trim('-', '.')
            .ifBlank { "nexora-imagem" }
        val withoutExt = base.substringBeforeLast(".")
        return "${withoutExt.ifBlank { "nexora-imagem" }}.${image.extension}"
    }

    @PluginMethod
    fun saveImage(call: PluginCall) {
        val dataUrl = call.getString("dataUrl")
        if (dataUrl.isNullOrBlank()) {
            call.reject("dataUrl obrigatória")
            return
        }
        try {
            val image = decodeDataUrl(dataUrl)
            if (Build.VERSION.SDK_INT < Build.VERSION_CODES.Q) {
                call.reject("Salvar na galeria requer Android 10 ou superior.")
                return
            }
            val filename = safeFilename(call.getString("filename"), image)
            val values = ContentValues().apply {
                put(MediaStore.Images.Media.DISPLAY_NAME, filename)
                put(MediaStore.Images.Media.MIME_TYPE, image.mime)
                put(MediaStore.Images.Media.RELATIVE_PATH, Environment.DIRECTORY_PICTURES + "/NEXORA")
                put(MediaStore.Images.Media.IS_PENDING, 1)
            }
            val resolver = context.contentResolver
            val uri = resolver.insert(MediaStore.Images.Media.EXTERNAL_CONTENT_URI, values)
                ?: throw IllegalStateException("Não foi possível criar a imagem na galeria.")
            try {
                resolver.openOutputStream(uri)?.use { it.write(image.bytes) }
                    ?: throw IllegalStateException("Não foi possível gravar a imagem.")
            } catch (error: Exception) {
                resolver.delete(uri, null, null)
                throw error
            }
            values.clear()
            values.put(MediaStore.Images.Media.IS_PENDING, 0)
            resolver.update(uri, values, null, null)
            call.resolve(JSObject().put("saved", true).put("location", "Pictures/NEXORA"))
        } catch (error: Exception) {
            call.reject(error.message ?: "Falha ao salvar imagem")
        }
    }

    @PluginMethod
    fun shareImage(call: PluginCall) {
        val dataUrl = call.getString("dataUrl")
        if (dataUrl.isNullOrBlank()) {
            call.reject("dataUrl obrigatória")
            return
        }
        try {
            val image = decodeDataUrl(dataUrl)
            val dir = File(context.cacheDir, "share")
            if (!dir.exists()) dir.mkdirs()
            val file = File(dir, safeFilename(call.getString("filename"), image))
            file.writeBytes(image.bytes)
            val uri = FileProvider.getUriForFile(
                context,
                "br.com.edrim2.nexoraai.fileprovider",
                file
            )
            val send = Intent(Intent.ACTION_SEND).apply {
                type = image.mime
                putExtra(Intent.EXTRA_STREAM, uri)
                addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION)
            }
            val chooser = Intent.createChooser(send, "Compartilhar imagem").apply {
                addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
            }
            bridge.activity.runOnUiThread { context.startActivity(chooser) }
            call.resolve(JSObject().put("shared", true))
        } catch (error: Exception) {
            call.reject(error.message ?: "Falha ao compartilhar imagem")
        }
    }
}
