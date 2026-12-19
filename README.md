# RollCall — Offline-First Class Attendance (Web, PWA & Android)

RollCall is a fast, private, offline-first class attendance app for class representatives and teachers. It opens directly into attendance with no login screen, stores everything locally in IndexedDB, supports CSV/Excel/Word/TXT/PDF/scanned-PDF (on-device OCR) roster imports, and generates clean printable A4 absentee PDF reports locally.

---

## Quick Start (Website / PWA)

### Prerequisites
- Node.js 18+ (tested with Node v24.22.0)
- npm 9+

### Commands (Windows PowerShell)

```powershell
# 1. Install dependencies
npm install

# 2. Run the website locally for testing (prepares local PDF.js, OCR & icon assets)
npm run dev

# 3. Run automated tests and TypeScript check
npm test
npm run typecheck

# 4. Build the production web app + installable offline PWA (outputs to dist/)
npm run build:pwa

# 5. Preview the built PWA locally (test offline mode & "Install app" prompt)
npm run preview
```

---

## Installing as a PWA (No App Store Account Needed)

After building/serving the app (via `npm run preview` or a local HTTPS host):
- **Android (Chrome):** Open RollCall, tap the menu (**⋮**), and choose **Install app** or **Add to Home screen**.
- **Windows / macOS / Linux (Chrome or Edge):** Click the **Install** icon in the address bar.
- **iPhone / iPad (Safari):** Tap **Share → Add to Home Screen**.

### Offline & Update Behavior
- RollCall uses a **prompt-mode Workbox service worker** (`dist/sw.js`). After the first load, the app shell, icons, PDF.js worker, and local Tesseract OCR engine/model are cached offline (~27.2 MiB total precache).
- When a new app version is available, a banner says **"New version of RollCall is ready."** — it **never** forces a silent reload while an attendance session is active.
- All student data stays locally in **IndexedDB** (`rollcall-attendance-db`) and persists across normal app updates.

---

## Packaging & Installing as a Native Android App (Capacitor)

The Capacitor Android project is already configured in `android/` with:
- **App name:** `RollCall`
- **Package ID:** `com.rollcall.attendance`
- **Permissions:** Zero runtime permissions requested! No `INTERNET`, contacts, camera, microphone, or broad storage permissions are declared.
  - Core app, PDF export, and OCR load locally from the bundled APK assets.
  - Selecting roster files uses Android's built-in **Storage Access Framework** picker.
  - Exporting PDFs, CSVs, and JSON backups writes temporarily to app-private cache and opens Android's **Share / Save** sheet (`@capacitor/filesystem` + `@capacitor/share`).
- **Icons:** RollCall clipboard launcher icons are generated automatically into `android/app/src/main/res/mipmap-*` by `npm run prepare:assets`.

### Android Prerequisites
- **JDK 17** (`JAVA_HOME` configured)
- **Android Studio** / **Android SDK** (`ANDROID_HOME` configured, e.g. `E:\AndroidHome\Sdk`)

### Android Build Commands (Windows PowerShell)

```powershell
# Sync latest web build & icons into the Android project
npm run cap:sync

# Open the Android project in Android Studio
npm run cap:open

# Build a Debug APK directly from PowerShell
npm run android:debug

# Build an unsigned Release App Bundle (.aab) or APK (.apk)
npm run android:release:bundle
npm run android:release:apk
```

### Where Build Outputs Are Created
- **Debug APK:** `android\app\build\outputs\apk\debug\app-debug.apk`
- **Release APK (after signing):** `android\app\build\outputs\apk\release\app-release.apk`
- **Release AAB (for Google Play, after signing):** `android\app\build\outputs\bundle\release\app-release.aab`

### Installing the Debug APK on Your Own Android Phone
1. On your phone: **Settings → About phone** → tap **Build number** 7 times to enable **Developer options**.
2. Go to **Settings → System → Developer options** and turn on **USB debugging**.
3. Connect your phone via USB and tap **Allow** on the debugging prompt.
4. Run in PowerShell:
   ```powershell
   & "$env:ANDROID_HOME\platform-tools\adb.exe" install -r "android\app\build\outputs\apk\debug\app-debug.apk"
   ```
   *(Or copy `app-debug.apk` to your phone's Files app and tap it to install directly.)*

### Creating Your Own Release Signing Key (Do Not Invent or Share Keys)
No signing keystore is checked into this project. When you are ready to sign a release build for distribution:

```powershell
# Create a private keystore OUTSIDE the project folder (or never commit it to Git)
keytool -genkey -v -keystore C:\Keys\rollcall-release.keystore -alias rollcall -keyalg RSA -keysize 2048 -validity 10000
```
- **Protect the `.keystore` file and passwords safely** — losing them means you cannot publish updates to the same package ID.
- Configure signing in Android Studio (**Build → Generate Signed Bundle / APK**) or via a local untracked `android/keystore.properties` file.

---

## Moving Data Between Browser PWA and Android App

- **Important:** Browser/PWA **IndexedDB** storage and the installed **Android app's WebView IndexedDB** are separate private databases. Data from your browser does **not** automatically transfer into the Android app.
- To move your classes, rosters, and attendance history safely:
  1. In the browser/PWA, open **Settings → Backup & restore → Save backup file** to download a `.json` backup.
  2. Open the installed Android app, go to **Settings → Backup & restore → Restore from backup**, and select that `.json` file.
- Clearing browser site data or uninstalling an app permanently erases its local IndexedDB database — export a JSON backup regularly.

---

## Supported Roster Import Formats (All 100% Local)

- **Column 1 — Import a file:**
  - **CSV / Excel (`.csv`, `.tsv`, `.xlsx`, `.xls`, `.ods`):** Parsed locally with SheetJS (`xlsx`). Auto-detects headings, removes blank rows, supports multi-sheet Excel workbooks, and lets you remap columns.
  - **Word / Text (`.docx`, `.txt`):** Parsed locally with Mammoth (`mammoth`). Word tables go straight into column mapping; paragraphs/lists parse numbered, bulleted, and plain names while flagging headings/page labels. (Legacy binary `.doc` files show a friendly error asking to re-save as `.docx`, `.pdf`, or `.csv`.)
  - **PDF / Scanned (`.pdf`):** Extracts embedded text locally using PDF.js (`pdfjs-dist`). For image-only/scanned pages (or when *Force OCR* is enabled), renders pages in memory and runs local **Tesseract.js** (`OEM=1`, LSTM) English **printed-text** OCR. Canvas buffers are released immediately; original PDFs are never retained.
- **Column 2 — Enter a roster:**
  - **Paste a list:** Paste multi-line rosters directly from chat, email, or notes.
  - **Type names manually:** Row-by-row editor for student name, roll number, and student ID.

### Bundled Offline Assets & Licenses

| Package / Asset | Purpose | Approx. Size | License |
| --- | --- | --- | --- |
| `pdfjs-dist` (`pdf.worker.min.mjs`) | Local PDF text extraction & page rendering | 1.31 MB | Apache-2.0 |
| `tesseract.js` (`worker.min.js`) | Local OCR Web Worker | 0.11 MB | Apache-2.0 |
| `tesseract.js-core` (LSTM & SIMD-LSTM JS/WASM) | On-device OCR WebAssembly runtime | ~13.3 MB | Apache-2.0 |
| `@tesseract.js-data/eng` (`eng.traineddata.gz`) | Offline English printed-text LSTM model | 10.42 MB | Apache-2.0 |
| `xlsx` (SheetJS) | Local Excel/ODS spreadsheet parsing | Bundled in app JS | Apache-2.0 |
| `mammoth` | Local Word `.docx` table & text parsing | Bundled in app JS | BSD-2-Clause |
| `jspdf` + `jspdf-autotable` | Client-side A4 absentee PDF generation | Bundled in app JS | MIT |
| `idb` | Promise wrapper for IndexedDB | Bundled in app JS | ISC |
| `@capacitor/*` | Android native shell, private cache save, share sheet | Native runtime | MIT |

> **OCR scope note:** The bundled OCR model targets **printed English text**. Handwritten names are not claimed as reliably supported; always review the editable preview screen before saving a roster.
