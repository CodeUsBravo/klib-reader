package com.readest.native_tts

import android.util.Log
import com.k2fsa.sherpa.onnx.OfflineTts
import com.k2fsa.sherpa.onnx.OfflineTtsConfig
import com.k2fsa.sherpa.onnx.OfflineTtsKittenModelConfig
import com.k2fsa.sherpa.onnx.OfflineTtsModelConfig
import com.k2fsa.sherpa.onnx.OfflineTtsVitsModelConfig
import java.nio.ByteBuffer
import java.nio.ByteOrder
import java.util.Collections
import java.util.concurrent.Executors

// KLib Reader: KLib's own offline voices (Kitten for English, Piper for
// Portuguese), read on the phone with sherpa-onnx. The app downloads each
// voice into its own folder (model, tokens, eSpeak NG data); this loads a
// folder once and synthesizes one sentence per call at the voice's own pace.
// The web side speeds the audio up with its pitch-keeping stretch, exactly as
// it does for Edge voices.
//
// Everything runs on one background thread, in the order asked, so a model
// is never used by two calls at once. Calls withdrawn before they start
// (the reader skipped ahead) are dropped.
object LocalVoiceEngine {
    private const val TAG = "KLibLocalVoice"
    private val executor = Executors.newSingleThreadExecutor()
    private val cancelled: MutableSet<Int> = Collections.synchronizedSet(HashSet())

    // Up to two voices stay loaded (an English and a Portuguese one).
    private val loaded = LinkedHashMap<String, OfflineTts>()

    class Audio(val pcm16: ByteArray, val sampleRate: Int)

    fun run(task: () -> Unit) = executor.execute(task)

    fun cancel(id: Int) {
        cancelled.add(id)
    }

    // Call on the engine thread only.
    fun takeCancelled(id: Int): Boolean = cancelled.remove(id)

    private fun threads(): Int = (Runtime.getRuntime().availableProcessors() / 2).coerceIn(1, 4)

    private fun load(dir: String, kind: String, modelFile: String): OfflineTts {
        loaded[dir]?.let { return it }
        if (loaded.size >= 2) {
            val oldest = loaded.keys.first()
            loaded.remove(oldest)?.release()
        }
        val model = if (kind == "kitten") {
            OfflineTtsModelConfig(
                kitten = OfflineTtsKittenModelConfig(
                    model = "$dir/$modelFile",
                    voices = "$dir/voices.bin",
                    tokens = "$dir/tokens.txt",
                    dataDir = "$dir/espeak-ng-data",
                ),
                numThreads = threads(),
                debug = false,
                provider = "cpu",
            )
        } else {
            OfflineTtsModelConfig(
                vits = OfflineTtsVitsModelConfig(
                    model = "$dir/$modelFile",
                    tokens = "$dir/tokens.txt",
                    dataDir = "$dir/espeak-ng-data",
                ),
                numThreads = threads(),
                debug = false,
                provider = "cpu",
            )
        }
        val started = System.currentTimeMillis()
        val tts = OfflineTts(null, OfflineTtsConfig(model = model, maxNumSentences = 1))
        Log.i(TAG, "Loaded $dir in ${System.currentTimeMillis() - started} ms")
        loaded[dir] = tts
        return tts
    }

    // Call on the engine thread only.
    fun synthesize(dir: String, kind: String, modelFile: String, sid: Int, text: String): Audio {
        val audio = load(dir, kind, modelFile).generate(text, sid, 1.0f)
        val buffer = ByteBuffer.allocate(audio.samples.size * 2).order(ByteOrder.LITTLE_ENDIAN)
        for (sample in audio.samples) {
            buffer.putShort((sample.coerceIn(-1f, 1f) * 32767f).toInt().toShort())
        }
        return Audio(buffer.array(), audio.sampleRate)
    }

    // Call on the engine thread only.
    fun unload(dir: String) {
        loaded.remove(dir)?.release()
    }
}
