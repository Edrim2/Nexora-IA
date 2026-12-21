// NEXORA AI — instalador de atualização
// Baixa o APK da release e abre o instalador do Android (PackageInstaller).
// O sistema sempre mostra a confirmação de instalação para o usuário.
package br.com.edrim2.nexoraai

import android.app.PendingIntent
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.content.pm.PackageInstaller
import android.net.Uri
import android.os.Build
import android.provider.Settings
import androidx.core.content.FileProvider
import com.getcapacitor.JSObject
import com.getcapacitor.Plugin
import com.getcapacitor.PluginCall
import com.getcapacitor.PluginMethod
import com.getcapacitor.annotation.CapacitorPlugin
import java.io.File
import java.io.FileOutputStream
import java.net.HttpURLConnection
import java.net.URL
import kotlin.concurrent.thread

@CapacitorPlugin(name = "Updater")
class UpdatePlugin : Plugin() {

    @PluginMethod
    fun installApk(call: PluginCall) {
        val url = call.getString("url")
        if (url.isNullOrBlank()) {
            call.reject("url obrigatória")
            return
        }

        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O &&
            !context.packageManager.canRequestPackageInstalls()
        ) {
            val intent = Intent(
                Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES,
                Uri.parse("package:${context.packageName}")
            )
            intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
            context.startActivity(intent)
            call.reject("Ative 'Instalar apps desconhecidos' para a NEXORA e tente de novo.")
            return
        }

        thread {
            try {
                val file = File(context.cacheDir, "nexora-update.apk")
                val connection = URL(url).openConnection() as HttpURLConnection
                connection.connectTimeout = 15000
                connection.readTimeout = 120000
                connection.instanceFollowRedirects = true
                connection.connect()

                val code = connection.responseCode
                if (code !in 200..299) throw IllegalStateException("HTTP $code")

                connection.inputStream.use { input ->
                    FileOutputStream(file).use { output -> input.copyTo(output) }
                }

                installPackage(file)
                bridge.activity.runOnUiThread {
                    call.resolve(JSObject().put("started", true))
                }
            } catch (error: Exception) {
                call.reject(error.message ?: "Falha ao baixar o APK")
            }
        }
    }

    private fun installPackage(file: File) {
        // Fluxo padrão do Android: abre a tela de instalação do sistema.
        try {
            val uri = FileProvider.getUriForFile(
                context,
                "br.com.edrim2.nexoraai.fileprovider",
                file
            )
            val intent = Intent(Intent.ACTION_VIEW).apply {
                setDataAndType(uri, "application/vnd.android.package-archive")
                addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION)
                addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
            }
            context.startActivity(intent)
            return
        } catch (_: Exception) {
            // Se não abrir, tenta o PackageInstaller abaixo.
        }

        val installer = context.packageManager.packageInstaller
        val params = PackageInstaller.SessionParams(PackageInstaller.SessionParams.MODE_FULL_INSTALL)
        val sessionId = installer.createSession(params)
        val session = installer.openSession(sessionId)

        try {
            file.inputStream().use { input ->
                session.openWrite("nexora-update", 0, file.length()).use { output ->
                    input.copyTo(output)
                    session.fsync(output)
                }
            }

            val intent = Intent(context, UpdateReceiver::class.java)
            val flags = PendingIntent.FLAG_UPDATE_CURRENT or
                (if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) PendingIntent.FLAG_MUTABLE else 0)
            val pending = PendingIntent.getBroadcast(context, 0, intent, flags)
            session.commit(pending.intentSender)
        } finally {
            session.close()
        }
    }
}

class UpdateReceiver : BroadcastReceiver() {
    override fun onReceive(context: Context, intent: Intent) {
        // O próprio Android mostra o resultado da instalação ao usuário.
    }
}
