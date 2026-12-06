# RESQNET Android app (get an APK + download link)

I could not compile this here (no Android SDK), so the first build is untested. Fixes may be needed.

## Easiest: GitHub builds the APK for you (free)
1. Create a GitHub repo and upload this whole folder (`web/`, `android/`, `.github/`).
2. Open the repo's Actions tab. "Build RESQNET APK" runs on every push (or press Run workflow).
3. When it is green, open Releases, "RESQNET latest APK", and download `resqnet.apk`. That page is your shareable download link.
4. On the phone: open the link, download, allow "Install unknown apps", install.

## Or build locally
Open the `android/` folder in Android Studio and press Run. Before building, copy `web/` into
`android/app/src/main/assets/www` (already done in this zip).

## First-run setup on the phone
Allow Microphone, Location, SMS, Camera, Notifications. In Settings add emergency contacts. Tap "Voice SOS".
For offline voice, install the offline English (India) speech pack: Settings > System > Languages > Voice / Google app > Offline speech recognition.
Disable battery optimisation for RESQNET so Android does not stop the service.
