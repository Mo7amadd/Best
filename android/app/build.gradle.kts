import java.security.MessageDigest
import java.util.Properties

plugins {
    id("com.android.application")
    id("org.jetbrains.kotlin.android")
}

// Xray core for Android (github.com/2dust/AndroidLibXrayLite). Not kept in git: scripts/fetch-libs.mjs
// downloads it, and the build refuses any file whose SHA-256 is not exactly this one.
val libv2rayVersion = "v26.12.22"
val libv2raySha256 = "6dd2e2a0d7a07713790b96109020667594db920153c5a0e924a7dbfa166330e0"

// sing-box for Android (github.com/SagerNet/sing-box releases), for configs Xray can't open. Not
// kept in git: scripts/fetch-singbox.mjs unpacks it into src/main/jniLibs, and the build refuses
// any program whose SHA-256 is not listed here.
val singboxVersion = "1.14.10"
val singboxSha256 = mapOf(
    "arm64-v8a/libsingbox.so" to "e20d40b6e17b0e78fe73fbc9df48b508e5a6bc83cf648925d01205b507180b17",
    "armeabi-v7a/libsingbox.so" to "dd60dd33a7282d8d3cb97d9e5cf576c26812899e784eca860e8ae5bfc80660fa",
    "x86_64/libsingbox.so" to "56722bb8109e7bb8b0cc88a52c3f2db61930d3d307781e4120c24ed45abca84d",
    "x86/libsingbox.so" to "74cafb882502ebac8b237d5c967d15006d5b780aaaec22d73390ed09a2b471c7",
)

// Release signing: a properties file outside the repository (storeFile, storePassword, keyAlias,
// keyPassword), named by the Gradle property "bestSigning" (e.g. in ~/.gradle/gradle.properties).
// Without it a release build is left unsigned.
val signingProps: Properties? = (findProperty("bestSigning") as String?)
    ?.let { File(it) }
    ?.takeIf { it.isFile }
    ?.let { f -> Properties().apply { f.inputStream().use { load(it) } } }

android {
    namespace = "com.best.client"
    compileSdk = 35
    buildToolsVersion = "35.0.0"

    defaultConfig {
        applicationId = "com.best.client"
        minSdk = 24
        targetSdk = 35
        versionCode = 15
        versionName = "1.0.1-beta.5"
        buildConfigField("String", "XRAY_LIB", "\"$libv2rayVersion\"")
        // Best's own updates come only from this repository's releases tagged android-v*.
        buildConfigField("String", "SINGBOX", "\"$singboxVersion\"")
        buildConfigField("String", "UPDATE_REPO", "\"Mo7amadd/Best\"")
    }

    signingConfigs {
        if (signingProps != null) {
            create("release") {
                storeFile = File(signingProps.getProperty("storeFile"))
                storePassword = signingProps.getProperty("storePassword")
                keyAlias = signingProps.getProperty("keyAlias")
                keyPassword = signingProps.getProperty("keyPassword")
                enableV1Signing = false // Android 7+ only: v2 / v3 are enough
                enableV2Signing = true
                enableV3Signing = true
            }
        }
    }

    buildTypes {
        release {
            signingConfig = signingConfigs.findByName("release")
            isMinifyEnabled = true
            isShrinkResources = true
            proguardFiles(getDefaultProguardFile("proguard-android-optimize.txt"), "proguard-rules.pro")
        }
        debug {
            applicationIdSuffix = ".dev"
            versionNameSuffix = "-dev"
        }
    }

    splits {
        abi {
            isEnable = true
            reset()
            // x86 (32-bit): BlueStacks and other PC emulators, and old phones with Intel chips.
            include("arm64-v8a", "armeabi-v7a", "x86_64", "x86")
            isUniversalApk = true
        }
    }

    packaging {
        // Native libraries are unpacked at install: sing-box is a program, and Android runs
        // programs only from the app's library folder, never from inside the APK.
        jniLibs.useLegacyPackaging = true
        // sing-box is used exactly as released (its checksum is checked above), not stripped.
        jniLibs.keepDebugSymbols += setOf("**/libsingbox.so", "**/libcronet.so")
    }

    buildFeatures {
        buildConfig = true
    }

    compileOptions {
        sourceCompatibility = JavaVersion.VERSION_17
        targetCompatibility = JavaVersion.VERSION_17
    }
    kotlinOptions {
        jvmTarget = "17"
    }

    lint {
        abortOnError = true
        checkReleaseBuilds = true
    }
}

dependencies {
    implementation(files("libs/libv2ray.aar"))
    implementation("androidx.core:core-ktx:1.15.0")
    implementation("androidx.activity:activity-ktx:1.9.3")
    implementation("androidx.webkit:webkit:1.12.1")
    // QR codes: reading (camera / photo) and drawing. ZXing core is plain Java, no Google services.
    implementation("com.google.zxing:core:3.5.3")
    implementation("androidx.camera:camera-camera2:1.4.1")
    implementation("androidx.camera:camera-lifecycle:1.4.1")
    implementation("androidx.camera:camera-view:1.4.1")
}

val verifyXrayLib by tasks.registering {
    description = "Checks the SHA-256 of libs/libv2ray.aar before it is packed into the app."
    val aar = file("libs/libv2ray.aar")
    inputs.file(aar)
    doLast {
        if (!aar.exists()) throw GradleException("libs/libv2ray.aar is missing: run node scripts/fetch-libs.mjs")
        val digest = MessageDigest.getInstance("SHA-256").digest(aar.readBytes()).joinToString("") { "%02x".format(it) }
        if (digest != libv2raySha256) throw GradleException("libs/libv2ray.aar has SHA-256 $digest, expected $libv2raySha256")
    }
}

// The web UI (assets/web) uses the same parsing / config code as the Windows app: src/core is
// bundled into assets/web/gen by scripts/build-web.mjs (plain Node, no extra packages).
val buildWeb by tasks.registering(Exec::class) {
    description = "Bundles the shared Best core and UI files into assets/web/gen."
    workingDir = rootProject.projectDir
    commandLine("node", "scripts/build-web.mjs")
    inputs.dir(rootProject.file("../src/core"))
    inputs.dir(rootProject.file("web"))
    inputs.dir(rootProject.file("../renderer"))
    inputs.file(rootProject.file("scripts/build-web.mjs"))
    outputs.dir(file("src/main/assets/web/gen"))
}

val verifySingBox by tasks.registering {
    description = "Checks the SHA-256 of the sing-box programs in src/main/jniLibs."
    val dir = file("src/main/jniLibs")
    inputs.files(singboxSha256.keys.map { File(dir, it) })
    doLast {
        for ((path, expected) in singboxSha256) {
            val f = File(dir, path)
            if (!f.exists()) throw GradleException("src/main/jniLibs/$path is missing: run node scripts/fetch-singbox.mjs <folder with the sing-box $singboxVersion android archives>")
            val digest = MessageDigest.getInstance("SHA-256").digest(f.readBytes()).joinToString("") { "%02x".format(it) }
            if (digest != expected) throw GradleException("src/main/jniLibs/$path has SHA-256 $digest, expected $expected")
        }
    }
}

tasks.named("preBuild") { dependsOn(verifyXrayLib, verifySingBox, buildWeb) }
