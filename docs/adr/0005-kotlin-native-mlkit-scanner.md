# Kotlin Native with ML Kit Document Scanner for Android

We chose native Kotlin with Google ML Kit Document Scanner over Flutter or a custom OpenCV pipeline for the Android Scanner app. This yields a minimal APK size and production-grade offline auto-crop, perspective correction, and enhancement out of the box, trading off support for non-GMS Android devices (such as newer Huawei phones) in v1.
