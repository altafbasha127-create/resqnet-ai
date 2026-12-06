# RESQNET AI (web edition)

**Real-time Emergency Surveillance, Quantification, Network and Emergency Tracking with AI**
*"When the network goes down, intelligence stays alive."*

An offline-first disaster-intelligence web app (installable PWA). It runs entirely in the browser
with **no internet, no cloud, no accounts and no third-party libraries**.

> Research and hackathon prototype, **not** a certified emergency system. Always contact official
> emergency services when possible, and never enter dangerous areas.

---

## Run it

**Windows (no install needed):** double-click `start.bat`, or run:

```powershell
powershell -ExecutionPolicy Bypass -File serve.ps1 -Port 8080
```

Then open <http://localhost:8080/>. Run the tests at <http://localhost:8080/tests.html>.

After the first visit the service worker caches the whole app, so it keeps working with the
server stopped and the internet off (verified).

**On phones:** browsers only allow Web Crypto and offline mode on `https://` or `localhost`.
To use it on two phones, host the `web/` folder on any HTTPS static host (GitHub Pages,
Netlify, a local HTTPS server…), open it once while online, and use "Add to Home screen".
After that it works fully offline.

## Project layout

```
serve.ps1, start.bat      local static server (PowerShell, no dependencies)
web/index.html            app shell
web/css/app.css           command-centre theme (responsive: sidebar on desktop, bottom nav on mobile)
web/sw.js                 service worker (offline cache)
web/js/
  db.js                   IndexedDB storage (reports, transfers, peers, settings, keys, reviews, assets)
  crypto.js               device identity (ECDSA P-256, non-extractable), AES-256-GCM + PBKDF2, signatures
  reports.js              report model, validation, payload hashing, lifecycle states
  exchange.js             store-and-forward engine: bundles, ACKs, duplicate/tamper/expiry checks
  fusion.js               incident fusion engine + explainable review-priority score
  imaging.js              satellite change detection + thermal analysis (pure JS computer vision)
  imageio.js              safe image loading (magic-byte check, size limits, EXIF stripping)
  mapview.js              offline canvas map (Web Mercator, clusters, accuracy circles, basemap)
  demo.js                 DEMO data
  ui.js, app.js, views/   screens
  tests.js + tests.html   automated test suite (26 tests)
```

## Feature status (honest)

| Feature | Status |
|---|---|
| SOS create / edit-while-unshared / queue / verify / export / delete | ✅ Built, tested |
| Local persistence across restarts (IndexedDB) | ✅ Built, tested |
| Offline operation (service worker) | ✅ Built, verified with server stopped |
| Encrypted + signed bundles, key pinning, fingerprints | ✅ Built, tested |
| Store-and-forward: dedupe, integrity, hop limit (5), TTL, no echo, retry after failure | ✅ Built, tested |
| CREATED → QUEUED → SENT → ACKNOWLEDGED (+ PENDING / FAILED) | ✅ Built, tested |
| Incident fusion: grouping, duplicates, conflicts, uncertainty, review confirm/reject/split | ✅ Built, tested |
| Explainable review-priority score with editable weights | ✅ Built, tested |
| Satellite visible-change analysis (alignment, diff, Otsu, regions, overlay) | ✅ Built, tested |
| Thermal warm-region analysis + "not thermal" warning for colour photos | ✅ Built, tested |
| Visual evidence: photo + **manual** annotation | ✅ Built, tested in browser |
| Offline map with clusters, accuracy, incident halos, imported basemap | ✅ Built, checked in browser |
| Demo mode (labelled, never exchanged, one-click clear) | ✅ Built, tested |
| Real file sharing between two physical phones (share sheet → Bluetooth/Nearby) | ⚠️ Built, **not tested on real phones** (only two simulated devices in one browser) |
| GPS location on a phone | ⚠️ Built (`navigator.geolocation`), not tested on a phone |
| AI person detector (YOLO) | ❌ Not included (see below) |
| Direct BLE link between phones | ❌ Not possible in browsers (see below) |
| Internet sync backend | ❌ Not built (optional in the spec) |

## Emergency alerts (SOS Centre)

- **Auto-on sensors:** opening the SOS Centre turns on the **live camera** and **GPS location**
  automatically (the browser asks for permission the first time), and the SOS form's location
  fills in by itself. **Bluetooth** status is shown, but a web app cannot switch Bluetooth on, so
  the app asks you to turn it on in quick settings.
- **Take photo & alert:** captures a photo, attaches your exact location, and lets you tap the
  situation (Fire, Flood, Collapse, Medical…). Then send:
  - **SMS** to all emergency contacts (location, situation, map link). The phone's SMS app opens
    with everything filled in; press Send. SMS needs mobile signal, but not data or internet.
  - **Share photo + location** via the share sheet (WhatsApp, MMS, email, Bluetooth), because
    photos can't be attached to an SMS link.
  - The situation is **chosen by you**: there's no offline AI model that can reliably describe
    a photo, so the app doesn't guess.
- **EMERGENCY SOS (one tap)** on the SOS Centre and dashboard: no typing. It sends your current
  location to all emergency contacts by SMS, offers one-tap call buttons, and saves a CRITICAL SOS
  report queued for device-to-device exchange. If GPS has no fix, the alert still goes out and asks
  contacts to call.
- **Emergency contacts** (Settings): hospitals, ambulance, fire brigade, rescue, police, family.
  None are pre-filled, so add the correct numbers for your area.

Limits: browsers can't send SMS without your final tap on Send, and can't toggle Bluetooth.
The flows were verified in a browser with a simulated GPS fix and camera, **not yet on a real phone**.

## What changed from the original prompt, and why

The original prompt was for a native Android app (Kotlin, Room, BLE, TensorFlow Lite). This PC has
no Android SDK, Java, Node or Python, so this is a web build. Changes:

1. **Bluetooth → encrypted bundle files.** Browsers can't advertise as a BLE peripheral, so two
   browsers can't open a Bluetooth link to each other. RESQNET instead creates an encrypted, signed
   bundle file and hands it to the phone's **share sheet** (Bluetooth file transfer, Nearby/Quick
   Share, AirDrop) or saves it for USB/SD transfer. The receiver imports it and sends back an
   **ACK file**. Nothing is marked delivered without that ACK. This keeps every store-and-forward
   rule from the spec: unique IDs, duplicate rejection, hashes, hop limit, expiry, retry, no echo.
2. **Authenticated sessions → signed bundles + fingerprints.** Every device has a non-extractable
   ECDSA key. Bundles are signed, peers' keys are pinned on first contact, and users compare
   12-character fingerprints in person. Payloads use AES-256-GCM with a team passphrase.
3. **YOLO detector → honest manual annotation.** There is no offline web runtime or model file
   available here, and the spec forbids fake detections. The screen says *AI detector: NOT
   INSTALLED*, and a person draws the boxes. Reports record `method: manual-annotation`.
4. **OpenCV → hand-written computer vision** in plain JavaScript (alignment, Otsu thresholding,
   morphology, connected components), unit-tested.
5. **Offline map tiles → imported georeferenced image.** No tile server is used. Without a
   basemap the map shows a lat/lon grid and a clear banner.
6. **Room/SQLite → IndexedDB.** Data at rest relies on the device lock and browser profile; the app
   says so on the Privacy screen. Bundles are encrypted.
7. **Navigation:** 10 sections; on mobile, 4 primary tabs plus "More".

## Two-device test (do this before a demo)

1. Host `web/` over HTTPS, open it on phones A and B once while online, then add it to the home
   screen. Turn on airplane mode (and Bluetooth for transfer).
2. On both phones: Settings → set the **same team passphrase**.
3. A: SOS → create a report → **Save & queue**.
4. A: Network → **Share bundle** → choose Bluetooth/Nearby Share → send to B.
5. B: Network → **Choose a bundle file** → pick the received file. Expect "1 new report saved".
6. B: **Share ACK** back to A. A: import it. The report now shows **ACKNOWLEDGED**.
7. Compare fingerprints (Network → Known devices) and tick "Fingerprint compared".
8. Forwarding: B → C repeats steps 4–6; C sees hop 2. B won't offer the report back to A.
9. Import the same bundle on B twice: expect "1 duplicate ignored".

## Hackathon demo script

1. Show the dashboard (all figures are live database values).
2. Settings → **Load demo data** → Incident Fusion: the corroborated collapse incident, the possible
   duplicate, the flood conflict, the uncertainty notes and the score breakdown. Change a weight in
   Settings and watch the score recalculate.
3. Satellite → *Load synthetic test pair* → Analyse. Thermal → *Load synthetic thermal test image*.
4. Do the live two-phone exchange above in airplane mode.
5. Run `/tests.html` to show 26 passing tests.
