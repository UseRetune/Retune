# Retune Mobile Architecture (Android & iOS Strategy)

## Android Implementation (`android/`)
- Preserves `com.ytm.cyberneon` package compatibility, background playback (`onPause` keeps WebView audio active), Picture-in-Picture, native `HttpURLConnection` CORS/CSP-free fetch bridge, and Google Sign-In UA compatibility.
- Adds multi-app switching (`YouTube Music`, `YouTube`, `X`, `Instagram`, plus user-added HTTPS web apps stored in `SharedPreferences`), Safe Mode toggle, and a touch-first bottom-sheet **Retune Mobile** drawer (`44px+` touch targets, `env(safe-area-inset-bottom)` padding) injected by `android-bridge.js` alongside `retune-layouts.css` and `retune-runtime.js`.
- **Verification Note:** `MainActivity.java` compiled cleanly with `javac` against Android SDK 35 (`android.jar`). Full APK assembly requires Gradle (`gradle`/`gradlew` not installed on this workstation) and physical-device/emulator testing.

## iOS Architecture Strategy (Design & Parity Roadmap)
An iOS Retune host aligns with the exact same shared `.retune` profile/adapter schemas via:
- `WKWebView` with `WKWebsiteDataStore` non-persistent/isolated data stores per app session.
- `WKUserContentController` injecting `retune-layouts.css` and `retune-runtime.js` at `atDocumentEnd`.
- `AVAudioSession` (`.playback` category) + `MPNowPlayingInfoCenter` / `MPRemoteCommandCenter` for lock-screen controls.
- Xcode/macOS toolchain, Apple Developer signing, and App Store compliance review are required for iOS builds and were not executed on this Windows host.
