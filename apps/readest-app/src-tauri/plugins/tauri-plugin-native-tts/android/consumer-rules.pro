# KLib Reader: sherpa-onnx's native code reads its Kotlin config classes'
# fields by name, so the app's minified release build must keep them as they are.
-keep class com.k2fsa.sherpa.onnx.** { *; }
