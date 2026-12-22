plugins {
    id("com.android.application")
}

android {
    namespace = "com.ytm.cyberneon"
    compileSdk = 35

    defaultConfig {
        applicationId = "com.ytm.cyberneon"
        minSdk = 26
        targetSdk = 35
        versionCode = 1
        versionName = "3.0.0"
    }

    buildTypes {
        release {
            isMinifyEnabled = true
            isShrinkResources = true
            proguardFiles(
                getDefaultProguardFile("proguard-android-optimize.txt")
            )
            signingConfig = signingConfigs.getByName("debug")
        }
    }

    compileOptions {
        sourceCompatibility = JavaVersion.VERSION_17
        targetCompatibility = JavaVersion.VERSION_17
    }
}

val syncYtmAssets by tasks.registering(Copy::class) {
    val root = rootProject.projectDir.parentFile
    from(File(root, "styles.css"))
    from(File(root, "content.js"))
    from(File(root, "src/plugins/playback-metadata.js"))
    from(File(root, "src/runtime/retune-layouts.css"))
    from(File(root, "src/runtime/retune-runtime.js"))
    into(layout.projectDirectory.dir("src/main/assets/ytm"))
}

val syncYtmIcon by tasks.registering(Copy::class) {
    val root = rootProject.projectDir.parentFile
    from(File(root, "icons/icon-128.png"))
    into(layout.projectDirectory.dir("src/main/res/drawable"))
    rename("icon-128.png", "ic_launcher.png")
}

tasks.named("preBuild") {
    dependsOn(syncYtmAssets, syncYtmIcon)
}
