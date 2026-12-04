# M-Tech POS — installed apps

Both apps open the live POS at https://aminuddeenimam.github.io/mtech-pos/, so every improvement to the
web app reaches phones and PCs automatically. They work offline after the first start.

- `android/` — Android app (WebView + Android printing, camera, file import, Downloads, WhatsApp links).
- `desktop/` — Windows app (Electron), installer built with electron-builder.

GitHub Actions (`.github/workflows/build-apps.yml`) builds both on every change under `native/` and publishes:
- https://github.com/aminuddeenimam/mtech-pos/releases/latest/download/MTech-POS.apk
- https://github.com/aminuddeenimam/mtech-pos/releases/latest/download/MTech-POS-Setup.exe

Android signing: add repository secrets `ANDROID_KEYSTORE_BASE64` and `ANDROID_KEYSTORE_PASSWORD`
(Settings → Secrets and variables → Actions). Without them the APK uses a temporary debug key.
