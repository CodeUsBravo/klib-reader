package com.readest.native_tts

import android.content.Context
import android.os.Bundle
import android.os.Handler
import android.os.Looper
import android.provider.Settings
import android.speech.tts.TextToSpeech
import android.speech.tts.UtteranceProgressListener
import android.speech.tts.Voice
import android.util.Log
import java.io.File
import java.util.Collections
import java.util.Locale
import java.util.concurrent.ConcurrentHashMap

// KLib Reader: the phone's own voices (Google, Samsung, ...) written to a WAV
// file instead of spoken, so read-aloud speeds them up with KLib's clear
// stretch like its other voices; Android's own speech rate slurs words above
// 1x. It has its own TextToSpeech, apart from the plugin's speaking one, and
// always synthesizes at the normal rate. Requests queue in the engine in the
// order asked; a withdrawn one is answered at once and its audio ignored.
object SystemVoiceSynth {
    private const val TAG = "KLibSystemVoice"

    class Result(val wav: ByteArray, val sampleRate: Int, val ranges: List<IntArray>)

    private class Job(val file: File, val done: (Result?, String?) -> Unit) {
        @Volatile var sampleRate = 0
        val ranges: MutableList<IntArray> = Collections.synchronizedList(ArrayList())
    }

    private val lock = Any()
    private var tts: TextToSpeech? = null
    private var ready = false
    private var voices: Map<String, Voice> = emptyMap()
    private val waiting = ArrayList<(Boolean) -> Unit>()
    private val jobs = ConcurrentHashMap<String, Job>()

    private val listener = object : UtteranceProgressListener() {
        override fun onStart(utteranceId: String?) {}

        override fun onBeginSynthesis(
            utteranceId: String?,
            sampleRateInHz: Int,
            audioFormat: Int,
            channelCount: Int,
        ) {
            jobs[utteranceId ?: return]?.sampleRate = sampleRateInHz
        }

        override fun onRangeStart(utteranceId: String?, start: Int, end: Int, frame: Int) {
            jobs[utteranceId ?: return]?.ranges?.add(intArrayOf(start, end, frame))
        }

        override fun onDone(utteranceId: String?) {
            val job = jobs.remove(utteranceId ?: return) ?: return
            try {
                job.done(Result(job.file.readBytes(), job.sampleRate, ArrayList(job.ranges)), null)
            } catch (e: Exception) {
                job.done(null, "System voice audio unreadable: ${e.message}")
            } finally {
                job.file.delete()
            }
        }

        @Deprecated("Deprecated in Java")
        override fun onError(utteranceId: String?) {
            fail(utteranceId, "System voice failed")
        }

        override fun onError(utteranceId: String?, errorCode: Int) {
            fail(utteranceId, "System voice failed ($errorCode)")
        }

        override fun onStop(utteranceId: String?, interrupted: Boolean) {
            fail(utteranceId, "cancelled")
        }
    }

    private fun fail(utteranceId: String?, message: String) {
        val job = jobs.remove(utteranceId ?: return) ?: return
        job.file.delete()
        job.done(null, message)
    }

    // Starts the engine once; calls back with whether it is ready.
    private fun ensure(context: Context, callback: (Boolean) -> Unit) {
        var start = false
        val isReady = synchronized(lock) {
            if (!ready) {
                waiting.add(callback)
                if (tts == null) start = true
            }
            ready
        }
        if (isReady) return callback(true)
        if (!start) return
        Handler(Looper.getMainLooper()).post {
            val app = context.applicationContext
            val engine = Settings.Secure.getString(app.contentResolver, Settings.Secure.TTS_DEFAULT_SYNTH)
            synchronized(lock) {
                tts = TextToSpeech(app, { status -> onInit(status == TextToSpeech.SUCCESS) }, engine)
            }
        }
    }

    private fun onInit(ok: Boolean) {
        val callbacks = synchronized(lock) {
            val engine = tts
            if (ok && engine != null) {
                engine.setOnUtteranceProgressListener(listener)
                voices = try {
                    engine.voices?.associateBy { it.name } ?: emptyMap()
                } catch (e: Exception) {
                    emptyMap()
                }
                ready = true
            } else {
                Log.e(TAG, "System voices could not start")
                engine?.shutdown()
                tts = null
            }
            ArrayList(waiting).also { waiting.clear() }
        }
        callbacks.forEach { it(ok) }
    }

    // The plugin lists a voice by its name, or by its language tag when the
    // name is just that tag (NativeTTSPlugin.get_all_voices).
    private fun findVoice(id: String): Voice? =
        voices[id] ?: voices.values.find { voice ->
            val tag = voice.locale.toLanguageTag()
            tag.contains(voice.name) && tag == id
        }

    fun synthesize(
        context: Context,
        id: String,
        voice: String?,
        lang: String?,
        pitch: Float,
        text: String,
        done: (Result?, String?) -> Unit,
    ) {
        ensure(context) { ok ->
            val engine = synchronized(lock) { tts }
            if (!ok || engine == null) {
                done(null, "System voices are not available")
                return@ensure
            }
            val dir = File(context.cacheDir, "klib-system-voice").apply { mkdirs() }
            val job = Job(File(dir, "$id.wav"), done)
            jobs[id] = job
            // Voice, pitch and rate are taken when the request is queued.
            val started = synchronized(lock) {
                val target = voice?.takeIf { it.isNotEmpty() }?.let { findVoice(it) }
                if (target != null) {
                    engine.voice = target
                } else if (!lang.isNullOrEmpty()) {
                    engine.language = Locale.forLanguageTag(lang)
                }
                engine.setPitch(pitch)
                engine.setSpeechRate(1.0f)
                engine.synthesizeToFile(text, Bundle(), job.file, id)
            }
            if (started != TextToSpeech.SUCCESS) {
                jobs.remove(id)
                done(null, "System voice could not start")
            }
        }
    }

    fun cancel(id: String) {
        jobs.remove(id)?.done?.invoke(null, "cancelled")
    }
}
