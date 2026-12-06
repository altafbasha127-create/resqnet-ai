package com.resqnet.app

import android.Manifest
import android.app.*
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.content.pm.ServiceInfo
import android.location.Location
import android.location.LocationManager
import android.os.*
import android.speech.RecognitionListener
import android.speech.RecognizerIntent
import android.speech.SpeechRecognizer
import android.telephony.SmsManager
import org.json.JSONArray
import java.text.SimpleDateFormat
import java.util.*

/** Foreground service: keeps listening (screen locked, app in background) and sends an SMS alert with GPS on the trigger phrase. */
class VoiceService : Service() {
    companion object { @Volatile var running = false }

    private val main = Handler(Looper.getMainLooper())
    private var rec: SpeechRecognizer? = null
    private var lastFire = 0L
    private val phrases = listOf("emergency resqnet", "resqnet emergency", "resqnet help", "help resqnet", "emergency rescue net", "rescue net emergency")

    override fun onBind(i: Intent?): IBinder? = null

    override fun onStartCommand(i: Intent?, f: Int, id: Int): Int {
        val nm = getSystemService(NotificationManager::class.java)
        nm.createNotificationChannel(NotificationChannel("voice", "Voice SOS", NotificationManager.IMPORTANCE_LOW))
        val n = note("Listening for “Emergency RESQNET”")
        if (Build.VERSION.SDK_INT >= 29) {
            var t = ServiceInfo.FOREGROUND_SERVICE_TYPE_MICROPHONE
            if (checkSelfPermission(Manifest.permission.ACCESS_FINE_LOCATION) == PackageManager.PERMISSION_GRANTED) t = t or ServiceInfo.FOREGROUND_SERVICE_TYPE_LOCATION
            startForeground(1, n, t)
        } else startForeground(1, n)
        running = true
        main.post { listen() }
        return START_STICKY
    }

    override fun onDestroy() { running = false; main.removeCallbacksAndMessages(null); rec?.destroy(); rec = null; super.onDestroy() }

    private fun note(text: String) = Notification.Builder(this, "voice").setContentTitle("RESQNET Voice SOS").setContentText(text)
        .setSmallIcon(android.R.drawable.ic_btn_speak_now).setOngoing(true).build()

    private fun listen() {
        if (!running) return
        rec?.destroy()
        rec = SpeechRecognizer.createSpeechRecognizer(this).apply {
            setRecognitionListener(object : RecognitionListener {
                override fun onResults(r: Bundle?) { check(r); again() }
                override fun onPartialResults(r: Bundle?) { check(r) }
                override fun onError(e: Int) { again() }
                override fun onReadyForSpeech(p: Bundle?) {}
                override fun onBeginningOfSpeech() {}
                override fun onRmsChanged(v: Float) {}
                override fun onBufferReceived(b: ByteArray?) {}
                override fun onEndOfSpeech() {}
                override fun onEvent(t: Int, p: Bundle?) {}
            })
            startListening(Intent(RecognizerIntent.ACTION_RECOGNIZE_SPEECH)
                .putExtra(RecognizerIntent.EXTRA_LANGUAGE_MODEL, RecognizerIntent.LANGUAGE_MODEL_FREE_FORM)
                .putExtra(RecognizerIntent.EXTRA_PARTIAL_RESULTS, true)
                .putExtra(RecognizerIntent.EXTRA_PREFER_OFFLINE, true)
                .putExtra(RecognizerIntent.EXTRA_LANGUAGE, "en-IN"))
        }
    }

    private fun again() { main.postDelayed({ listen() }, 500) }

    private fun check(r: Bundle?) {
        val heard = r?.getStringArrayList(SpeechRecognizer.RESULTS_RECOGNITION) ?: return
        val hit = heard.any { h -> val t = h.lowercase().replace(Regex("[^\\p{L}\\p{N} ]"), " ").replace(Regex("\\s+"), " "); phrases.any { t.contains(it) } }
        if (hit && System.currentTimeMillis() - lastFire > 30_000) { lastFire = System.currentTimeMillis(); trigger() }
    }

    private fun trigger() {
        val v = getSystemService(Vibrator::class.java)
        v?.vibrate(VibrationEffect.createWaveform(longArrayOf(0, 300, 100, 300), -1))
        var sent = false
        fun go(loc: Location?) { if (sent) return; sent = true; sendAlert(loc) }
        val lm = getSystemService(LocationManager::class.java)
        val last = try { listOf("gps", "network", "passive").mapNotNull { lm.getLastKnownLocation(it) }.maxByOrNull { it.time } } catch (e: SecurityException) { null }
        main.postDelayed({ go(last) }, 10_000)   // never wait longer than 10 s for a fresh fix
        try {
            if (Build.VERSION.SDK_INT >= 30) lm.getCurrentLocation(LocationManager.GPS_PROVIDER, null, mainExecutor) { go(it ?: last) } else go(last)
        } catch (e: Exception) { go(last) }
    }

    private fun sendAlert(loc: Location?) {
        val p = getSharedPreferences("resq", Context.MODE_PRIVATE)
        val arr = JSONArray(p.getString("contacts", "[]"))
        val sender = p.getString("sender", "") ?: ""
        val sb = StringBuilder("SOS EMERGENCY - please send help.\nSituation: Voice-triggered emergency\n")
        if (loc != null) sb.append("Location: %.6f, %.6f (+/-%d m)\nMap: https://maps.google.com/?q=%.6f,%.6f\n".format(Locale.US, loc.latitude, loc.longitude, loc.accuracy.toInt(), loc.latitude, loc.longitude))
        else sb.append("Location: not available. Call me to confirm.\n")
        if (sender.isNotBlank()) sb.append("From: $sender\n")
        sb.append("Time: ${SimpleDateFormat("dd MMM HH:mm", Locale.getDefault()).format(Date())}\n(Sent via RESQNET)")
        var ok = 0
        val sms = if (Build.VERSION.SDK_INT >= 31) getSystemService(SmsManager::class.java) else @Suppress("DEPRECATION") SmsManager.getDefault()
        for (i in 0 until arr.length()) {
            val num = arr.getJSONObject(i).optString("phone").replace(Regex("[^\\d+]"), "")
            if (num.isEmpty()) continue
            try { sms.sendMultipartTextMessage(num, null, sms.divideMessage(sb.toString()), null, null); ok++ } catch (e: Exception) { /* permission or SIM issue */ }
        }
        getSystemService(NotificationManager::class.java).notify(1,
            note(if (ok > 0) "Alert sent to $ok contact(s)" + if (loc == null) " (no GPS fix)" else "" else "Alert NOT sent: no contacts saved or SMS blocked"))
    }
}
