package cc.agentlabs.opencode

import android.Manifest
import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.net.Uri
import android.os.Build
import android.provider.Settings
import androidx.core.content.ContextCompat
import androidx.core.content.FileProvider
import com.facebook.react.bridge.Arguments
import com.facebook.react.bridge.Promise
import com.facebook.react.bridge.ReactApplicationContext
import com.facebook.react.bridge.ReactContextBaseJavaModule
import com.facebook.react.bridge.ReactMethod
import com.facebook.react.modules.core.DeviceEventManagerModule
import java.io.File
import java.io.IOException
import java.io.RandomAccessFile
import java.net.HttpURLConnection
import java.net.URL
import java.security.MessageDigest
import java.util.concurrent.atomic.AtomicBoolean

/**
 * Helpers for the in-app "Set up Termux" wizard and self-update APK downloader:
 * ABI detection, "install unknown apps" permission, resumable SHA-256-verified APK downloads
 * with status bar progress notifications, and handing APKs to the system installer.
 */
class TermuxInstallerModule(private val ctx: ReactApplicationContext) : ReactContextBaseJavaModule(ctx) {
  companion object {
    const val TERMUX = "com.termux"
    const val DIR = "termux"
    const val EVENT = "TermuxDownloadProgress"
    const val MAX_REDIRECTS = 6
    const val EMIT_INTERVAL_MS = 200L
    const val CONNECT_TIMEOUT_MS = 20_000
    const val READ_TIMEOUT_MS = 30_000
    const val UPDATE_CHANNEL_ID = "agentlink_updates"
    const val UPDATE_NOTIFICATION_ID = 4209
  }

  private val cancelled = AtomicBoolean(false)
  private val busy = AtomicBoolean(false)
  @Volatile private var connection: HttpURLConnection? = null

  override fun getName() = "TermuxInstaller"

  private fun dir(): File = File(ctx.cacheDir, DIR).apply { mkdirs() }

  /** A bare file name inside our cache folder; anything with a path in it is refused. */
  private fun safeFile(name: String): File? {
    if (name.isBlank() || name.contains('/') || name.contains('\\') || name.startsWith(".")) return null
    return File(dir(), name)
  }

  @ReactMethod
  fun deviceAbis(promise: Promise) {
    val arr = Arguments.createArray()
    for (abi in Build.SUPPORTED_ABIS) arr.pushString(abi)
    promise.resolve(arr)
  }

  @ReactMethod
  fun launchTermux(promise: Promise) {
    val intent = ctx.packageManager.getLaunchIntentForPackage(TERMUX)
    if (intent == null) return promise.resolve(false)
    intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
    try {
      ctx.startActivity(intent)
      promise.resolve(true)
    } catch (e: Exception) {
      promise.reject("launch_failed", e.message ?: e.toString())
    }
  }

  @ReactMethod
  fun canInstallApps(promise: Promise) {
    promise.resolve(if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) ctx.packageManager.canRequestPackageInstalls() else true)
  }

  @ReactMethod
  fun openInstallSettings(promise: Promise) {
    if (Build.VERSION.SDK_INT < Build.VERSION_CODES.O) return promise.resolve(false)
    val intent = Intent(Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES, Uri.parse("package:${ctx.packageName}"))
      .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
    try {
      ctx.startActivity(intent)
      promise.resolve(true)
    } catch (e: Exception) {
      promise.reject("settings_failed", e.message ?: e.toString())
    }
  }

  @ReactMethod
  fun cancelDownload(promise: Promise) {
    cancelled.set(true)
    runCatching { connection?.disconnect() }
    clearProgressNotification()
    promise.resolve(true)
  }

  // EN: Inspect cached partial or completed APK bytes so the JS UI can offer instant Resume.
  // RU: Проверяем наличие докачиваемого .part или готового APK для быстрого продолжения.
  @ReactMethod
  fun getDownloadState(fileName: String, promise: Promise) {
    val target = safeFile(fileName) ?: return promise.reject("bad_name", "Bad file name")
    val part = File(target.parentFile, "${target.name}.part")
    val map = Arguments.createMap()
    map.putDouble("partialBytes", if (part.isFile) part.length().toDouble() else 0.0)
    map.putString("completedPath", if (target.isFile) target.absolutePath else null)
    map.putBoolean("busy", busy.get())
    promise.resolve(map)
  }

  private fun emit(received: Long, total: Long, phase: String = "downloading") {
    val map = Arguments.createMap()
    map.putDouble("received", received.toDouble())
    map.putDouble("total", total.toDouble())
    map.putString("phase", phase)
    runCatching {
      ctx.getJSModule(DeviceEventManagerModule.RCTDeviceEventEmitter::class.java).emit(EVENT, map)
    }
  }

  // EN: Stream existing file SHA-256 so resumed downloads are verified end-to-end before install.
  // RU: Считаем SHA-256 по всему файлу на диске, чтобы докачанный APK прошёл полную проверку.
  private fun fileSha256(file: File): String {
    val digest = MessageDigest.getInstance("SHA-256")
    file.inputStream().buffered().use { input ->
      val buf = ByteArray(256 * 1024)
      while (true) {
        if (cancelled.get()) throw InterruptedException("cancelled")
        val n = input.read(buf)
        if (n < 0) break
        digest.update(buf, 0, n)
      }
    }
    return digest.digest().joinToString("") { "%02x".format(it) }
  }

  private fun canPostStatusNotification(): Boolean {
    return Build.VERSION.SDK_INT < Build.VERSION_CODES.TIRAMISU ||
      ContextCompat.checkSelfPermission(ctx, Manifest.permission.POST_NOTIFICATIONS) == PackageManager.PERMISSION_GRANTED
  }

  private fun notificationManager(): NotificationManager? =
    ctx.getSystemService(Context.NOTIFICATION_SERVICE) as? NotificationManager

  // EN: Update Android status bar notification while downloading, verifying, or pausing on drop.
  // RU: Обновляем системное уведомление в статус-баре при скачивании, проверке или обрыве.
  private fun postProgressNotification(fileName: String, received: Long, total: Long, phase: String) {
    if (!canPostStatusNotification()) return
    runCatching {
      val manager = notificationManager() ?: return
      if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
        val channel = NotificationChannel(UPDATE_CHANNEL_ID, "AgentLink Downloads", NotificationManager.IMPORTANCE_LOW).apply {
          setSound(null, null)
          enableVibration(false)
        }
        manager.createNotificationChannel(channel)
      }
      val launch = ctx.packageManager.getLaunchIntentForPackage(ctx.packageName)?.apply {
        addFlags(Intent.FLAG_ACTIVITY_SINGLE_TOP or Intent.FLAG_ACTIVITY_NEW_TASK)
      }
      val contentIntent = launch?.let {
        PendingIntent.getActivity(ctx, 0, it, PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE)
      }
      val pct = if (total > 0L) ((received * 100L) / total).toInt().coerceIn(0, 100) else 0
      val ru = ctx.resources.configuration.locales.let { if (it.size() > 0) it[0].language == "ru" else false }
      val title = if (fileName.startsWith("AgentLink-", ignoreCase = true)) "AgentLink" else fileName
      val (text, ongoing, indeterminate) = when (phase) {
        "verifying" -> Triple(if (ru) "Проверка файла…" else "Verifying package…", true, true)
        "ready" -> Triple(if (ru) "Готово к установке" else "Ready to install", false, false)
        "interrupted" -> Triple(if (ru) "Загрузка прервана · $pct% (нажмите для докачки)" else "Download paused · $pct% (tap to resume)", false, false)
        else -> {
          val mibDone = "%.1f".format(received / (1024.0 * 1024.0))
          val msg = if (total > 0L) {
            val mibTotal = "%.1f".format(total / (1024.0 * 1024.0))
            if (ru) "Скачивание: $mibDone / $mibTotal МиБ ($pct%)" else "Downloading: $mibDone / $mibTotal MiB ($pct%)"
          } else {
            if (ru) "Скачивание: $mibDone МиБ…" else "Downloading: $mibDone MiB…"
          }
          Triple(msg, true, total <= 0L)
        }
      }
      val builder = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
        Notification.Builder(ctx, UPDATE_CHANNEL_ID)
      } else {
        @Suppress("DEPRECATION")
        Notification.Builder(ctx)
      }
      builder
        .setSmallIcon(if (phase == "ready") android.R.drawable.stat_sys_download_done else android.R.drawable.stat_sys_download)
        .setContentTitle(title)
        .setContentText(text)
        .setOnlyAlertOnce(true)
        .setOngoing(ongoing)
        .setAutoCancel(!ongoing)
      if (contentIntent != null) builder.setContentIntent(contentIntent)
      if (phase == "downloading" || phase == "verifying") {
        builder.setProgress(100, pct, indeterminate)
      } else {
        builder.setProgress(0, 0, false)
      }
      manager.notify(UPDATE_NOTIFICATION_ID, builder.build())
    }
  }

  private fun clearProgressNotification() {
    runCatching { notificationManager()?.cancel(UPDATE_NOTIFICATION_ID) }
  }

  private data class OpenedStream(val connection: HttpURLConnection, val startOffset: Long, val totalBytes: Long)

  // EN: Open HTTPS URL manually following redirects and honoring HTTP Range resume when possible.
  // RU: Открываем HTTPS с ручными редиректами и поддержкой Range-докачки при наличии .part.
  private fun open(start: String, requestedOffset: Long): OpenedStream {
    var current = start
    var offset = requestedOffset.coerceAtLeast(0L)
    for (i in 0..MAX_REDIRECTS) {
      val url = URL(current)
      if (url.protocol != "https") throw IllegalArgumentException("only https links are allowed")
      val c = url.openConnection() as HttpURLConnection
      c.instanceFollowRedirects = false
      c.connectTimeout = CONNECT_TIMEOUT_MS
      c.readTimeout = READ_TIMEOUT_MS
      c.setRequestProperty("User-Agent", "AgentLink-Updater")
      c.setRequestProperty("Accept-Encoding", "identity")
      if (offset > 0L) c.setRequestProperty("Range", "bytes=$offset-")
      connection = c
      val code = c.responseCode
      if (code in 300..399) {
        val loc = c.getHeaderField("Location") ?: throw IllegalStateException("redirect without a location")
        c.disconnect()
        current = URL(url, loc).toString()
        continue
      }
      if (code == 206 && offset > 0L) {
        val range = c.getHeaderField("Content-Range") ?: ""
        val match = Regex("bytes\\s+(\\d+)-(\\d+)/(\\d+|\\*)").find(range)
        val startByte = match?.groupValues?.get(1)?.toLongOrNull()
        val totalStr = match?.groupValues?.get(3)
        val totalFromRange = if (totalStr != null && totalStr != "*") totalStr.toLongOrNull() else null
        if (startByte == offset) {
          val total = totalFromRange ?: if (c.contentLengthLong > 0L) offset + c.contentLengthLong else -1L
          return OpenedStream(c, offset, total)
        }
        c.disconnect()
        offset = 0L
        current = start
        continue
      }
      if (code == 416 && offset > 0L) {
        // EN: Partial offset rejected (e.g. remote size changed); restart cleanly once.
        // RU: Смещение отклонено сервером (например, файл сменился); перезапускаем с начала.
        c.disconnect()
        offset = 0L
        current = start
        continue
      }
      if (code == 200) {
        return OpenedStream(c, 0L, c.contentLengthLong)
      }
      c.disconnect()
      throw IllegalStateException("HTTP $code")
    }
    throw IllegalStateException("too many redirects")
  }

  @ReactMethod
  fun downloadApk(url: String, sha256: String, fileName: String, promise: Promise) {
    val target = safeFile(fileName) ?: return promise.reject("bad_name", "Bad file name")
    if (!busy.compareAndSet(false, true)) return promise.reject("busy", "A download is already running")
    cancelled.set(false)
    val expectedHash = sha256.trim().lowercase()
    Thread {
      val part = File(target.parentFile, "${target.name}.part")
      var received = 0L
      var total = -1L
      try {
        // EN: Reuse already verified APK without wasting mobile/Wi-Fi traffic.
        // RU: Не качаем заново, если нужный APK уже лежит в кэше с тем же SHA-256.
        if (target.isFile && target.length() > 0L) {
          val existingLen = target.length()
          emit(existingLen, existingLen, "verifying")
          if (runCatching { fileSha256(target).equals(expectedHash, ignoreCase = true) }.getOrDefault(false)) {
            emit(existingLen, existingLen, "ready")
            postProgressNotification(target.name, existingLen, existingLen, "ready")
            promise.resolve(target.absolutePath)
            return@Thread
          }
          target.delete()
        }

        val initialOffset = if (part.isFile && part.length() > 0L) part.length() else 0L
        val opened = open(url, initialOffset)
        val c = opened.connection
        val startOffset = opened.startOffset
        total = opened.totalBytes
        received = startOffset
        var lastEmit = 0L
        var lastNotify = 0L
        emit(received, total, "downloading")
        postProgressNotification(target.name, received, total, "downloading")

        c.inputStream.use { input ->
          RandomAccessFile(part, "rw").use { out ->
            out.setLength(startOffset)
            out.seek(startOffset)
            val buf = ByteArray(64 * 1024)
            while (true) {
              if (cancelled.get()) throw InterruptedException("cancelled")
              val n = input.read(buf)
              if (n < 0) break
              out.write(buf, 0, n)
              received += n
              val now = System.currentTimeMillis()
              if (now - lastEmit >= EMIT_INTERVAL_MS) {
                lastEmit = now
                emit(received, total, "downloading")
              }
              if (now - lastNotify >= 800L) {
                lastNotify = now
                postProgressNotification(target.name, received, total, "downloading")
              }
            }
          }
        }

        val finalTotal = if (total > 0L) total else received
        emit(received, finalTotal, "verifying")
        postProgressNotification(target.name, received, finalTotal, "verifying")
        val actual = fileSha256(part)
        if (!actual.equals(expectedHash, ignoreCase = true)) {
          part.delete()
          clearProgressNotification()
          promise.reject("checksum", "The downloaded file does not match its checksum")
          return@Thread
        }
        target.delete()
        if (!part.renameTo(target)) throw IllegalStateException("could not save the file")
        emit(received, finalTotal, "ready")
        postProgressNotification(target.name, received, finalTotal, "ready")
        promise.resolve(target.absolutePath)
      } catch (e: InterruptedException) {
        part.delete()
        clearProgressNotification()
        promise.reject("cancelled", "Download cancelled")
      } catch (e: IOException) {
        if (cancelled.get()) {
          part.delete()
          clearProgressNotification()
          promise.reject("cancelled", "Download cancelled")
        } else {
          // EN: Keep partial .part bytes intact so the user can resume instead of re-downloading.
          // RU: Сохраняем скачанную часть .part при обрыве связи для докачки без потери трафика.
          val resumableBytes = if (part.isFile) part.length() else received
          val knownTotal = if (total > 0L) total else -1L
          emit(resumableBytes, knownTotal, "interrupted")
          postProgressNotification(target.name, resumableBytes, knownTotal, "interrupted")
          promise.reject("download_interrupted", e.message ?: e.toString())
        }
      } catch (e: Exception) {
        part.delete()
        clearProgressNotification()
        promise.reject(if (cancelled.get()) "cancelled" else "download_failed", e.message ?: e.toString())
      } finally {
        runCatching { connection?.disconnect() }
        connection = null
        busy.set(false)
      }
    }.start()
  }

  @ReactMethod
  fun installAppUpdate(path: String, promise: Promise) {
    try {
      val file = File(path)
      if (file.canonicalFile.parentFile != dir().canonicalFile || !file.isFile) {
        return promise.reject("bad_path", "Update file is missing")
      }
      val pm = ctx.packageManager
      @Suppress("DEPRECATION")
      val archive = pm.getPackageArchiveInfo(file.absolutePath, 0)
      @Suppress("DEPRECATION")
      val installed = pm.getPackageInfo(ctx.packageName, 0)
      @Suppress("DEPRECATION")
      fun version(info: android.content.pm.PackageInfo): Long =
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.P) info.longVersionCode else info.versionCode.toLong()
      if (archive == null || archive.packageName != ctx.packageName || version(archive) <= version(installed)) {
        return promise.reject("bad_update", "APK must be a newer version of AgentLink")
      }
      installApk(path, promise)
    } catch (e: Exception) {
      promise.reject("bad_update", e)
    }
  }

  @ReactMethod
  fun installApk(path: String, promise: Promise) {
    val file = File(path)
    val inside = runCatching { file.canonicalFile.parentFile == dir().canonicalFile }.getOrDefault(false)
    if (!inside || !file.isFile) return promise.reject("bad_path", "The APK is not in the app download folder")
    try {
      clearProgressNotification()
      val uri = FileProvider.getUriForFile(ctx, "${ctx.packageName}.termuxfiles", file)
      val intent = Intent(Intent.ACTION_VIEW)
        .setDataAndType(uri, "application/vnd.android.package-archive")
        .addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION or Intent.FLAG_ACTIVITY_NEW_TASK)
      ctx.startActivity(intent)
      promise.resolve(true)
    } catch (e: Exception) {
      promise.reject("install_failed", e.message ?: e.toString())
    }
  }

  override fun invalidate() {
    cancelled.set(true)
    runCatching { connection?.disconnect() }
    super.invalidate()
  }
}
