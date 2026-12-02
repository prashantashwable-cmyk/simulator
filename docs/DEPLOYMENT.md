# Deployment

## Web / PWA

```bash
npm ci
npm run build      # outputs dist/ with a Workbox service worker (offline demo mode)
```

Serve `dist/` from any static host (Netlify, Vercel, Cloudflare Pages, S3+CloudFront, nginx). The build
uses relative URLs and a hash router, so it works from a sub-path without rewrites. Serve over HTTPS for
the service worker and MediaRecorder to work.

Optional cloud sync: set `VITE_SUPABASE_URL` and `VITE_SUPABASE_ANON_KEY` at build time (see
`.env.example`) and apply `supabase/migrations/0001_projects.sql` to your project
(`supabase db push`). Without these variables the app runs in demo mode and stores everything on-device.

## Android (Capacitor)

Prerequisites: Node ≥ 24 (Capacitor CLI requirement), JDK 21, Android Studio / Android SDK (API 37
platform + build tools), `ANDROID_HOME` set.

```bash
npm ci
npm run build
npx cap sync android          # copies dist/ into android/app/src/main/assets/public
cd android
./gradlew assembleDebug       # app/build/outputs/apk/debug/app-debug.apk
./gradlew bundleRelease       # Play Store bundle (configure signing first)
```

Signing a release: create a keystore (`keytool -genkey -v -keystore aiec.keystore -alias aiec -keyalg RSA
-keysize 2048 -validity 10000`), then add `signingConfigs` to `android/app/build.gradle` reading the
passwords from environment variables (never commit the keystore).

The app is locked to portrait (`android:screenOrientation="portrait"`), hardware acceleration is on, and
min SDK is 26 (Android 8). WebGL2 requires a GPU driver supported by Chromium's WebView; on devices where
it is missing the app shows a clear "3D preview unavailable" message.

> In the cloud development container used to build this repository the Android SDK is not installed, so
> the APK was not compiled there. The Gradle project was generated with `npx cap add android` and is
> committed; build it on a machine with the SDK as above.

## Cinematic Studio render farm

Runs on any Linux/macOS/Windows machine with Node ≥ 20 and FFmpeg:

```bash
npm ci && npx playwright install chromium && npm run build
npm run studio -- tools          # report optional tools
npm run studio:serve             # http://127.0.0.1:8787 (AIEC_STUDIO_HOST / AIEC_STUDIO_PORT to change)
```

Optional tools and their environment overrides: Blender 5.2+ (`AIEC_BLENDER`), Piper TTS + voices
(`AIEC_PIPER`, `AIEC_PIPER_VOICES`), whisper.cpp + model (`AIEC_WHISPER`, `AIEC_WHISPER_MODEL`),
Python with `opentimelineio`, `otio-kdenlive-adapter`, `opencolorio` (`AIEC_PYTHON`), NatronRenderer
(`AIEC_NATRON`), ComfyUI (`COMFYUI_URL`), Anthropic credentials for the Claude writer. Set `AIEC_GPU=1` to
render with the hardware GPU instead of SwiftShader. Projects are stored in `studio-projects/`
(`AIEC_STUDIO_PROJECTS`).
