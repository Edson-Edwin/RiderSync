plugins {
    id("com.android.application")
    id("dev.flutter.flutter-gradle-plugin")
}

if (file("google-services.json").isFile) {
    apply(plugin = "com.google.gms.google-services")
}

val qaBuild = providers.environmentVariable("RIDERSYNC_ANDROID_QA").orNull == "1"
val signingInputs = listOf("STORE_FILE", "STORE_PASSWORD", "KEY_ALIAS", "KEY_PASSWORD")
    .associateWith { providers.environmentVariable("RIDERSYNC_ANDROID_" + it).orNull }
val releaseSigningReady = signingInputs.values.all { !it.isNullOrBlank() }

android {
    namespace = "com.example.roadsync_mobile"
    compileSdk = flutter.compileSdkVersion
    ndkVersion = flutter.ndkVersion

    compileOptions {
        sourceCompatibility = JavaVersion.VERSION_17
        targetCompatibility = JavaVersion.VERSION_17
    }

    defaultConfig {
        applicationId = "io.ridersync.mobile"
        // You can update the following values to match your application needs.
        // For more information, see: https://flutter.dev/to/review-gradle-config.
        minSdk = flutter.minSdkVersion
        targetSdk = flutter.targetSdkVersion
        // Uses the version code from pubspec.yaml. When using split APKs, 1000 * ABI_VERSION
        // is added automatically by Flutter. (https://developer.android.com/studio/build/configure-apk-splits#configure-APK-versions)
        // You can force using the value of versionCode by specifying the `-P force-version-code-ignoring-abi=true`
        // flag during build.
        versionCode = flutter.versionCode
        versionName = flutter.versionName
    }

    signingConfigs {
        if (releaseSigningReady) {
            create("distribution") {
                storeFile = file(signingInputs.getValue("STORE_FILE")!!)
                storePassword = signingInputs.getValue("STORE_PASSWORD")
                keyAlias = signingInputs.getValue("KEY_ALIAS")
                keyPassword = signingInputs.getValue("KEY_PASSWORD")
            }
        }
    }

    buildTypes {
        debug {
            if (qaBuild) {
                applicationIdSuffix = ".qa"
            }
        }
        release {
            if (qaBuild) {
                applicationIdSuffix = ".qa"
                signingConfig = signingConfigs.getByName("debug")
            } else {
                signingConfig = signingConfigs.findByName("distribution")
            }
        }
    }
}


tasks.matching { it.name == "preReleaseBuild" }.configureEach {
    doFirst {
        check(qaBuild || releaseSigningReady) {
            "Distribution builds require RIDERSYNC_ANDROID_STORE_FILE, STORE_PASSWORD, KEY_ALIAS and KEY_PASSWORD (all prefixed RIDERSYNC_ANDROID_)."
        }
    }
}

flutter {
    source = "../.."
}
