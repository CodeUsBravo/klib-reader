import java.net.URL
import java.security.MessageDigest
import java.util.zip.ZipFile

plugins {
    id("com.android.library")
    id("org.jetbrains.kotlin.android")
}

// KLib Reader: sherpa-onnx (Apache-2.0, https://github.com/k2-fsa/sherpa-onnx)
// reads KLib's offline voices (LocalVoiceEngine.kt). Its Android library is
// downloaded once from the project's GitHub release, checked by hash, and kept
// in Gradle's home folder. Only its classes and the two 64-bit ARM native
// libraries the voices need are used, which keeps the APK about 70 MB smaller
// than the whole library.
val sherpaOnnxVersion = "1.13.8"
val sherpaOnnxSha256 = "633c24321e06b1fe79feafa03ea16cbc0f8a286641e2da3559bac91bdb13bd96"

fun prepareSherpaOnnx(): File {
    val dir = File(gradle.gradleUserHomeDir, "klib/sherpa-onnx-$sherpaOnnxVersion")
    val complete = File(dir, ".complete")
    if (complete.isFile) return dir
    dir.mkdirs()
    val aar = File(dir, "sherpa-onnx.aar")
    val url = "https://github.com/k2-fsa/sherpa-onnx/releases/download/" +
        "v$sherpaOnnxVersion/sherpa-onnx-$sherpaOnnxVersion.aar"
    for (attempt in 1..3) {
        try {
            URL(url).openStream().use { input -> aar.outputStream().use { input.copyTo(it) } }
            break
        } catch (e: Exception) {
            if (attempt == 3) throw GradleException("Could not download sherpa-onnx from $url", e)
            Thread.sleep(10_000L * attempt)
        }
    }
    val digest = MessageDigest.getInstance("SHA-256").digest(aar.readBytes())
        .joinToString("") { "%02x".format(it) }
    if (digest != sherpaOnnxSha256) {
        aar.delete()
        throw GradleException("The sherpa-onnx download is damaged (SHA-256 $digest)")
    }
    ZipFile(aar).use { zip ->
        for (name in listOf(
            "classes.jar",
            "jni/arm64-v8a/libsherpa-onnx-jni.so",
            "jni/arm64-v8a/libonnxruntime.so",
        )) {
            val entry = zip.getEntry(name) ?: throw GradleException("$name is missing from sherpa-onnx")
            val out = File(dir, name.replace("jni/", "jniLibs/"))
            out.parentFile.mkdirs()
            zip.getInputStream(entry).use { input -> out.outputStream().use { input.copyTo(it) } }
        }
    }
    aar.delete()
    complete.writeText(sherpaOnnxVersion)
    return dir
}

val sherpaOnnxDir = prepareSherpaOnnx()

android {
    namespace = "com.readest.native_tts"
    compileSdk = 36

    defaultConfig {
        minSdk = 21

        testInstrumentationRunner = "androidx.test.runner.AndroidJUnitRunner"
        consumerProguardFiles("consumer-rules.pro")
    }

    buildTypes {
        release {
            isMinifyEnabled = false
            proguardFiles(
                getDefaultProguardFile("proguard-android-optimize.txt"),
                "proguard-rules.pro"
            )
        }
    }
    compileOptions {
        sourceCompatibility = JavaVersion.VERSION_1_8
        targetCompatibility = JavaVersion.VERSION_1_8
    }
    kotlinOptions {
        jvmTarget = "1.8"
    }
    sourceSets["main"].jniLibs.srcDir(File(sherpaOnnxDir, "jniLibs"))
}

dependencies {
    implementation("androidx.media:media:1.7.1")
    implementation("androidx.media3:media3-exoplayer:1.3.1")
    implementation("androidx.core:core-ktx:1.12.0")
    implementation("androidx.appcompat:appcompat:1.6.1")
    implementation("com.google.android.material:material:1.7.0")
    implementation(files(File(sherpaOnnxDir, "classes.jar")))
    testImplementation("junit:junit:4.13.2")
    androidTestImplementation("androidx.test.ext:junit:1.1.5")
    androidTestImplementation("androidx.test.espresso:espresso-core:3.5.1")
    implementation(project(":tauri-android"))
}
