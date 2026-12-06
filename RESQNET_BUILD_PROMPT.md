# BUILD PROMPT — RESQNET AI (revised for what can actually be built and verified)

## 0. Ground rules for this build

You are building an offline-first Android prototype called **RESQNET AI** on a Windows 11 PC with an AI coding agent. The agent can write code, run Gradle builds and run JVM unit tests. It **cannot** touch physical phones, test Bluetooth between devices, take photos, or reliably run an Android emulator. Plan around that.

- **What "done" means for the agent:** the code compiles, `assembleDebug` produces an APK, and the unit tests pass. That's all the agent can prove.
- **What only the human can verify:** anything on a real device. That includes BLE transfer, camera, GPS, the UI on a real screen, and model speed. The agent writes a test checklist for each of these. It never marks them as tested.
- **Honesty labels:** every feature in the README is marked **Built + unit-tested**, **Built, needs device test**, or **Not built**.
- **No fakes:** no hardcoded stats, no random confidence values, no simulated Bluetooth success, no invented model files. Sample records are flagged `isDemo = true` and show a DEMO badge.
- This is a hackathon/research prototype, not a certified emergency system. Say so in the app and the README.

## 1. Environment setup (Stage 0, the agent does this first)

The PC currently has **no JDK, no Android SDK, no Gradle, no adb and no git**. Before writing app code, the agent must:

1. Ask the user's permission, then install **JDK 17** (Temurin) and the **Android command-line tools**. Use `sdkmanager` to install `platform-tools`, `platforms;android-35` and `build-tools;35.0.0`. Accept the SDK licences only after the user confirms.
2. Create the project with the **Gradle wrapper** (Gradle 8.x, AGP 8.x, Kotlin 2.x) so builds don't depend on a global Gradle.
3. Install git and initialise a repo. Commit after each stage.
4. Check that `gradlew assembleDebug` succeeds on an empty Compose app before going any further.

The user can install Android Studio separately to run the app on phones. The agent doesn't need it.

## 2. Tech stack (fixed, so versions stay compatible)

| Area | Choice |
|---|---|
| Language/UI | Kotlin, Jetpack Compose, Material 3, Navigation-Compose |
| Architecture | MVVM, Coroutines/Flow, manual DI or Hilt |
| Storage | Room (with exported schemas + migrations), DataStore for settings |
| Serialization | kotlinx.serialization (JSON for BLE payloads) |
| Crypto | Android Keystore (device identity key), ECDH P-256 + HKDF + AES-GCM for payloads, SHA-256 hashes |
| BLE | Android BLE APIs directly: `BluetoothLeAdvertiser`, `BluetoothLeScanner`, GATT server + client |
| Image processing | OpenCV Android from Maven Central (`org.opencv:opencv`) |
| On-device ML | TensorFlow Lite / LiteRT interpreter |
| Background | WorkManager (retry queue, expiry cleanup) |
| Maps | osmdroid with offline tiles from a user-imported **MBTiles** file |
| Location | `FusedLocationProvider` is a Play Services dependency, so use `LocationManager` instead to stay fully offline/de-Googled |
| Tests | JUnit, kotlinx-coroutines-test, Room in-memory DB via **Robolectric**, Turbine for Flows |

minSdk 26, targetSdk 35. Write the chosen versions down in `docs/VERSIONS.md`.

**Dropped from the original spec:** the FastAPI sync backend. It adds a second codebase that can't be tested end to end here. Keep only an empty `sync_queue` table and a `SyncRepository` interface so it can be added later. **SQLCipher full-DB encryption is optional.** The default is to encrypt BLE payloads and the sensitive columns (reporter name, exact location) with a Keystore key.

## 3. Screens

Bottom nav with 5 items: **Home · SOS · Network · Incidents · More**. More holds Satellite, Survivor Evidence, Thermal, Map, History and Settings. Ten top-level tabs don't fit on a phone.

Visual style: dark navy background, charcoal cards, cyan accents, red for SOS, green for OK/offline-ready, amber for warnings. 48dp touch targets, and text that respects the system font scale. Onboarding is 3 screens: purpose and limitations, permissions explained, and an optional device alias.

Dashboard (every number comes from a Room query): Bluetooth state, pending/sent/acknowledged/failed report counts, received count, active incidents, model install status, recent activity and a quick-SOS button.

## 4. Features: what to build and what's honestly achievable

### 4.1 SOS reports (highest priority, fully testable)
Fields: category, description (validated length), optional approximate location (consent toggle, rounded to ~100 m by default before sharing), optional photo (size/type validated, re-encoded to strip EXIF), timestamp, optional reporter name, priority, verification status.
Actions: create, edit while unshared, list mine vs received, attach extra evidence, mark for human verification, export as JSON + images via the Android share sheet / SAF, delete.
Show a persistent notice: *contact official emergency services when possible; do not enter dangerous areas.*

### 4.2 BLE direct exchange (most important; code complete, device-verified by the user)
- **Roles:** every device both advertises (custom 128-bit service UUID) and scans. Discovery is filtered to that UUID, so only RESQNET devices appear. Nothing else is collected.
- **Transport:** one GATT service with a write characteristic (client→server) and a notify characteristic (server→client). Request MTU 517 and chunk frames with a sequence number, total and CRC. Reassemble on the other side.
- **Session auth:** an ephemeral ECDH key exchange over GATT. Both screens show a **6-digit verification code** derived from the shared secret, and both users tap Confirm, like Bluetooth numeric comparison. Only then are reports exchanged. All reports are AES-GCM encrypted with the session key. Don't rely on OS-level bonding, which behaves inconsistently across vendors.
- **Protocol** (pure Kotlin in `communication/protocol`, no Android types, so it can be unit-tested): `HELLO → VERIFY → INVENTORY (list of report IDs + hashes) → REQUEST(ids) → REPORT(chunked) → ACK(id, hash) → BYE`.
- **Reliability:** per-report ACK. Unacked reports go back to PENDING. Retries back off exponentially. The transfer state lives in Room, so an app restart mid-transfer resumes or fails cleanly.
- **UI:** a nearby device list (alias, RSSI, last seen), connection state, verification dialog, per-report progress, connection history, disconnect button, and clear errors for BT off / unsupported / permission denied / advertiser unsupported. Some phones can't advertise. In that case show a compatibility warning and allow scan-only mode.
- **Permissions:** on API 31+, `BLUETOOTH_SCAN` (with `neverForLocation`), `BLUETOOTH_ADVERTISE` and `BLUETOOTH_CONNECT`. On API 26–30, `ACCESS_FINE_LOCATION`. Ask for each one in context, with an explanation.
- **Docs must state:** typical BLE range is roughly 10–50 m, both phones need RESQNET open with Bluetooth on, it is *not* a mesh, and transfers are slow (photos are capped, see 4.3).
- **Agent verification:** protocol encoding/decoding, chunking, crypto handshake and the ACK state machine are unit-tested over an in-memory fake transport. The real radio path is listed as **needs device test** in `docs/TWO_DEVICE_TEST.md`.

### 4.3 Store-and-forward (fully unit-testable)
Each report carries: UUID, incidentId, originDeviceId (random per-install ID, not hardware IDs), createdAt, type, optional rounded location, SHA-256 payload hash, status, hopCount, expiresAt, verificationStatus.
Rules: reject duplicate IDs, reject hash mismatches, max hops = 5, default TTL = 72 h, attachment cap = 256 KB (downscaled JPEG), never resend a report to a peer that already ACKed it (`peer_deliveries` table), and a WorkManager job that expires old reports.
Visible states: `CREATED → QUEUED → SENT → ACKNOWLEDGED`, plus `PENDING` / `FAILED`. A report never shows as delivered without an ACK.

### 4.4 Satellite change analysis (buildable, honestly scoped)
Pick before/after images. Validate them, resize to a common size, align with ORB features + homography (fall back to no alignment and warn if there are too few matches), compute an absolute-difference map, threshold it, find contours and show changed-area percentage, a side-by-side view, an overlay slider and a heatmap.
The label always reads **"visible image change"**, never "damage". The summary explains that lighting, season, clouds and misalignment also cause changes. No damage classifier is shipped. The code leaves a documented hook for one.

### 4.5 Survivor visual evidence: person detection (buildable; model supplied by the user)
- The agent **cannot download or invent a model.** The app looks for `assets/models/detector.tflite` + `labels.txt` (or a file the user imports at runtime through Settings, copied to internal storage).
- `docs/MODELS.md` gives exact steps to export a COCO-trained YOLOv8n to TFLite with Ultralytics (`yolo export model=yolov8n.pt format=tflite`). It also states the licence (AGPL-3.0) and the expected input/output tensor shapes. The code checks the tensor shapes on load and rejects an incompatible model with a clear message.
- With no model, the screen shows **MODEL NOT INSTALLED** + instructions. Everything else in the app keeps working.
- With a model: run inference on a picked/captured image, apply NMS, draw boxes with real scores, show the count of *visible detections* and the inference time, save the original + annotated image, store results in Room and create an evidence report.
- The wording never claims a person is trapped or alive.
- **Agent verification:** pre/post-processing (letterboxing, NMS, coordinate mapping) is unit-tested with synthetic tensors. Real inference is listed as **needs device test**.

### 4.6 Thermal image analysis (buildable, heavily caveated)
Ordinary JPEG/PNG files can't be proven to be thermal. Check whether the image is grayscale or uses a known false-colour palette (ironbow/rainbow). If it looks like a normal colour photo, warn *"this does not appear to be thermal imagery"* and let the user continue at their own risk.
Processing: convert to an intensity map, apply local contrast enhancement, find hot-spot blobs (above a percentile threshold, with min/max area), and show the blob locations and relative intensities. These are **relative brightness values, not temperatures**, unless a radiometric format is supported (not in scope).
Wording: "unusual warm-looking region". Never "person detected".

### 4.7 Incident fusion engine (pure Kotlin, fully unit-testable; the core innovation)
- **Grouping:** reports within a configurable distance (default 250 m) and time window (default 6 h) are grouped with union-find. Reports with no location only group by explicit user linking.
- **Possible duplicates:** same origin + near-identical text/time, or the same payload hash.
- Each group shows its member report IDs, *why* they were grouped (distance and time gap per pair), conflicting evidence (e.g. SOS says flood, satellite shows no change), freshness, and verification state.
- **Review-priority score** (0–100) is a weighted sum of factors. Weights are editable in Settings, and the UI shows a per-factor breakdown. The label is always: *"Experimental review-priority indicator — not a probability of casualties or survival."*
- Human reviewers can confirm/reject a grouping or split a report out. The score recalculates whenever evidence changes.
- **Hard rules:** never sum detections, SOS reports and anomalies into a "people count". Never count devices as people. No automatic dispatch.

### 4.8 Offline map (buildable; tiles supplied by the user)
osmdroid with no online tile source configured. The user imports an `.mbtiles` file via SAF, and the docs explain how to make one, e.g. with an offline tile download tool on a PC beforehand. Without tiles, show a blank grid + a **"No offline map installed"** banner, but still plot markers on lat/lon gridlines. Show markers for SOS / evidence / incident groups, clustering, category colours and accuracy circles when known. Only real stored coordinates are plotted. Demo records use clearly labelled demo coordinates.

### 4.9 Security & privacy
Keystore-backed keys. Encrypted payloads and sensitive columns. Input validation and length limits. MIME sniffing + size limits on images, decoded with downsampling. EXIF stripped. Location off by default, and rounded unless the user opts in to exact. Random install ID. A "Delete all local data" button. A plain-language privacy screen. No contacts, phone numbers, SMS or device lists of non-RESQNET phones.

### 4.10 Demo mode
Settings → "Load demo data" inserts clearly flagged sample SOS reports, analyses and an incident group, each with a DEMO badge. "Clear demo data" removes only `isDemo` rows. Demo mode **never** fakes a BLE transfer. The two-device demo uses the real BLE path.

## 5. Database (Room)
Tables: devices, peers, incidents, sos_reports, attachments, satellite_analyses, detection_analyses, detections, thermal_analyses, thermal_regions, incident_evidence (join), priority_assessments, ble_connections, transfer_log, forward_queue, peer_deliveries, sync_queue (unused stub). Use foreign keys + indexes on reportId, incidentId, status and createdAt. Export schemas to `app/schemas/` and add a migration test for each version bump.

## 6. Error handling
Every module returns a `Result`/sealed state. Nothing throws to the UI. Cover: BT off/unsupported/advertising unsupported, permission denied, disconnect mid-transfer, duplicate, hash mismatch, corrupt or unsupported image, missing/incompatible model, low storage (check before saving attachments), DB errors, missing tiles, invalid location and expired reports. Each one gets a human-readable message.

## 7. Tests the agent must write and run (JVM / Robolectric)
1. SOS create/read with no network.
2. Satellite analysis saved and reloaded (Room).
3. Detection result saved and reloaded.
4. Duplicate report rejected.
5. Tampered payload rejected (hash/GCM tag).
6. Forward queue: hop limit, TTL expiry, no resend to an ACKed peer.
7. ACK moves status to ACKNOWLEDGED; a missing ACK leaves PENDING.
8. Transfer interrupted mid-chunk → resumes/fails correctly (fake transport).
9. Fusion grouping by distance/time.
10. Priority score calculation and weight changes.
11. Data persists after closing and reopening the DB file.
12. Missing/incompatible model → MODEL NOT INSTALLED state.
13. Protocol frame encode/decode + chunk reassembly round-trip.
14. ECDH handshake: both sides derive the same key and verification code.

OpenCV-dependent code is kept behind small interfaces. Its pure-math parts (thresholds, percentages, palette detection) are tested in Kotlin. Native OpenCV calls are **device test**.

## 8. Build stages (commit + build + test after each; stop and report if a stage fails)

| Stage | Deliverable | Agent can verify |
|---|---|---|
| 0 | Toolchain installed, empty Compose app builds | ✅ build |
| 1 | Theme, navigation, onboarding, dashboard wired to Room | ✅ build + tests |
| 2 | Room schema, SOS CRUD, history, export, demo data | ✅ build + tests |
| 3 | Protocol + crypto + store-and-forward (pure Kotlin) | ✅ unit tests |
| 4 | BLE advertiser/scanner/GATT layer + Network screen | ⚠️ build only; device test |
| 5 | Satellite + thermal (OpenCV), detector (TFLite) | ⚠️ build + logic tests; device test |
| 6 | Fusion engine + UI | ✅ unit tests |
| 7 | Offline map, privacy/security controls, settings | ⚠️ build; device test |
| 8 | Full test run, signed release APK (debug keystore unless user provides one), docs | ✅ build + tests |

After each stage, update `README.md` with the status table (Built + unit-tested / Needs device test / Not built).

## 9. Deliverables
- Gradle project (wrapper included) and the `app-debug.apk` + `app-release.apk` paths
- `README.md`: overview, limitations, status table, build steps (`gradlew assembleDebug`, `gradlew testDebugUnitTest`)
- `docs/ARCHITECTURE.md`: modules, data flow, BLE protocol diagram
- `docs/MODELS.md`: how to produce and install the detector model, plus its licence
- `docs/OFFLINE_MAPS.md`: how to create and import MBTiles
- `docs/TWO_DEVICE_TEST.md`: step-by-step checklist with expected results, for the user to run on 2–3 phones
- `docs/DEMO_SCRIPT.md`: hackathon walkthrough (airplane mode + Bluetooth on, SOS on A → verify code → transfer → ACK → shows on B → forward to C → fusion view)
- `docs/VERSIONS.md`

## 10. What the user must do (the agent cannot)
1. Approve the toolchain install (JDK, Android SDK, git).
2. Provide the YOLO `.tflite` model (or run the export command in `docs/MODELS.md`).
3. Provide an `.mbtiles` map file for the demo area.
4. Install the APK on 2+ physical Android phones (Android 8+ with BLE; advertising support is needed on at least one) and run `docs/TWO_DEVICE_TEST.md`.
5. Report device test failures back to the agent with logcat output (`adb logcat -s RESQNET`) for fixing.

Start with Stage 0. Don't move to the next stage until the current one builds and its tests pass.
