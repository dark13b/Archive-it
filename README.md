<div align="center">

# Archive it

### Local-First Windows Station & Android ML Kit Document Scanner

[![CI](https://github.com/dark13b/Archive-it/actions/workflows/ci.yml/badge.svg)](https://github.com/dark13b/Archive-it/actions/workflows/ci.yml)
[![Release](https://img.shields.io/badge/release-Alpha%200.0.1%20(v0.0.1--alpha.1)-0A58CA.svg)](https://github.com/dark13b/Archive-it/releases/tag/v0.0.1-alpha.1)
[![License](https://img.shields.io/badge/license-MIT-0A58CA.svg)](LICENSE)
[![Platform](https://img.shields.io/badge/platform-Windows%2010%2F11%20x64%20%7C%20Android%208%2B-0078D6.svg)](#quick-start)
[![Languages](https://img.shields.io/badge/languages-8%20(Full%20Arabic%20RTL)-0f766e.svg)](#languages--full-rtl-support)
[![Telemetry](https://img.shields.io/badge/telemetry-zero-15803d.svg)](#security--privacy-model)

**100% local · Portable PDF Archive + SQLite index · Wi-Fi QR & USB ADB · Zero cloud · Zero telemetry**

[Features](#highlights-in-alpha-001) · [Previews](#interface-preview) · [Quick Start](#quick-start) · [Languages](#languages--full-rtl-support) · [Architecture](#architecture--protocol) · [Terminology](#canonical-terminology) · [Build](#build-from-source) · [Honest Limits](#honest-limits-alpha-001)

</div>

---

**Archive it** is an open-source, **local-first document scanning and administrative archiving system** that pairs an Android phone (**Scanner**) directly with a Windows PC (**Station**) over **Wi-Fi QR** or **USB ADB**. Capture, crop, and deskew paper records on-device with **Google ML Kit Document Scanner**, stream **Pages** live into a **Scan Session**, attach correspondence metadata (`Direction`, reference number, subject, `Entity`, `Tags`), and save searchable, portable PDF **Documents** straight to a folder you own.

> [!NOTE]
> **Alpha 0.0.1 (`v0.0.1-alpha.1`)** is an early public pre-release. See [Honest Limits](#honest-limits-alpha-001) and [SECURITY.md](SECURITY.md) before using it in sensitive environments.

---

## Interface Preview

### Windows Station (`desktop/`)

| Live Scan Session & Correspondence Metadata | Archive Browser & Faceted Search |
| :---: | :---: |
| ![Archive it Station Scan Session](design/station-scan-session.png) | ![Archive it Station Archive Browser](design/station-archive-browser.png) |

| Document Viewer & Admin PIN Editing | Wi-Fi QR & USB ADB Pairing Modal |
| :---: | :---: |
| ![Archive it Station Document Viewer](design/station-document-viewer.png) | ![Archive it Station Pairing Modal](design/station-pairing-modal.png) |

### Android Scanner (`android/`) & Design System

<details>
<summary><b>View Android Scanner screens & design system</b></summary>
<br/>

| Android Pairing (CameraX + QR) | Android Live Upload Queue |
| :---: | :---: |
| ![Archive it Scanner Pairing](design/scanner-pairing.png) | ![Archive it Scanner Live Queue](design/scanner-live-queue.png) |

| Archive it Design System (`#0A58CA` Sapphire · Warm Light) |
| :---: |
| ![Archive it Design System](design/design-system.png) |

</details>

---

## Highlights in Alpha 0.0.1

| Area | Capabilities |
| :--- | :--- |
| **Dual Transport (Same Protocol)** | Seamless **Wi-Fi LAN** (`<host>:47821`) and **USB ADB** (`adb reverse tcp:47821 tcp:47821` -> `127.0.0.1:47821`). Scanner probes USB first and falls back to Wi-Fi automatically with zero dropped **Pages**. |
| **Zero Lost / Zero Duplicate Pages** | Persistent UUIDv4 `page_id` idempotency keys queued locally on the Scanner + Station ACK ledger so retries over Wi-Fi or USB never duplicate or reorder **Pages**. |
| **Trusted Scanner Controls** | Pair via QR code, approve/reject/kick up to **4** simultaneous **Trusted Scanners**, attribute every archived **Document** to its Scanner identity, and switch between `individual` and `shared` **Scan Session** modes. |
| **On-Device ML Kit Scanning** | Native Kotlin + Jetpack Compose **Scanner** using Google ML Kit Document Scanner for auto-crop, perspective correction, and image enhancement, plus CameraX QR pairing. |
| **Portable Filesystem-First Archive** | Standard PDFs at `<ArchiveRoot>/<YYYY-MM>/<Direction>/<RefNumber> - <Subject> - <Date>.pdf` indexed by `<ArchiveRoot>/archive-it.db` (legacy `arshfa.db` read fallback supported) storing **relative forward-slash paths only**. Move the folder anywhere and it keeps working. |
| **Admin PIN Guard & In-Place Editing** | Argon2id-hashed local **Admin PIN** (verified exclusively in Rust with 15-minute unlock TTL) protects metadata edits, **Page** edits, and **Document** deletion. |
| **Windows Integration & Offline UX** | Fixed **Reveal in Explorer** (`explorer.exe /select,"<path>"` handling spaces & Arabic Unicode), Windows Print verb, Excel-friendly UTF-8 BOM CSV ledger export, local bundled fonts (`IBM Plex Sans Arabic`, `Inter`), and local `pdfjs-dist` worker. |
| **8 Languages + Full Arabic RTL** | 100% key parity across both Station and Scanner with native-name picker and full RTL mirroring for Arabic. |

---

## Quick Start

### 1. Download Alpha 0.0.1

Grab the release assets from [Releases (`v0.0.1-alpha.1`)](https://github.com/dark13b/Archive-it/releases/tag/v0.0.1-alpha.1):

| Artifact | Purpose |
| :--- | :--- |
| **`Archive-it-Station-Windows-x64-Setup-alpha-0.0.1.exe`** | Recommended Windows NSIS installer (bundles `archive-it.exe`, Start Menu shortcut & ADB helpers) |
| **`Archive-it-Station-Windows-x64-Portable-alpha-0.0.1.zip`** | Portable ZIP bundle containing `archive-it.exe` + `resources/adb/` (`adb.exe`, `AdbWinApi.dll`, `AdbWinUsbApi.dll`) |
| **`Archive-it-Station-Windows-x64-alpha-0.0.1.exe`** | Optimized standalone Windows Station executable (Tauri v2 release build) |
| **`Archive-it-Scanner-Android-alpha-0.0.1.apk`** | Android Scanner APK (Android 8.0+ / API 26+, tested on Samsung Galaxy S26 Ultra) |
| **`SHA256SUMS.txt`** | SHA-256 checksums for verifying downloaded binaries |

Verify checksums in PowerShell:
```powershell
Get-FileHash .\Archive-it-Station-Windows-x64-Portable-alpha-0.0.1.zip -Algorithm SHA256
```

### 2. Pair Over Wi-Fi QR (No Cable)

1. Launch **Archive it Station** on Windows and choose an **Archive** folder.
2. Open the **Pairing** modal to display your QR code (allow Windows Firewall access on your **private** local network if prompted for port `47821`).
3. Install and open **Archive it Scanner** on Android, tap to scan the QR code, and enter your operator name.
4. Approve the phone under **Trusted Scanners** on the Station. Start scanning paper **Documents**!

### 3. Pair Over USB ADB (Fastest & Private)

1. Enable **USB Debugging** on Android and connect the phone to the Windows PC with a USB data cable.
2. Launch **Archive it Station** from the portable ZIP (so bundled `resources/adb/adb.exe` is beside `archive-it.exe`).
3. **Archive it** automatically runs `adb reverse tcp:47821 tcp:47821`. Pair once via QR (even if Wi-Fi is off, `pairing_token` and `port` still work over `127.0.0.1:47821`).
4. Scan away — uploads travel strictly over the USB loopback cable.

---

## Languages & Full RTL Support

Both **Station** and **Scanner** ship with **8 complete languages** (automated parity tests enforce zero missing or empty keys) and a native-name language selector:

| Code | Language | Native Name | Layout Direction |
| :---: | :--- | :--- | :---: |
| `ar` | Arabic | العربية | **RTL (Mirrored layout)** |
| `en` | English | English | LTR |
| `tr` | Turkish | Türkçe | LTR |
| `hi` | Hindi | हिन्दी | LTR |
| `zh` | Simplified Chinese | 中文 | LTR |
| `de` | German | Deutsch | LTR |
| `es` | Spanish | Español | LTR |
| `fr` | French | Français | LTR |

> **Canonical Archive rule:** Changing the UI language translates every screen, badge, and tooltip, while **`Direction` folder names and wire values stay canonical** (`وارد` / `صادر` / `داخلي`) so Archives remain consistent across multilingual teams.

---

## Architecture & Protocol

```text
+-----------------------------------+       Wi-Fi LAN (<host>:47821)        +-------------------------------------+
|   android/   (Archive it Scanner) |  or USB ADB (127.0.0.1:47821)         |   desktop/src-tauri/  (Station)     |
|   Kotlin + Jetpack Compose        | <===================================> |   Tauri v2 + Rust + Axum + Tokio    |
|   ML Kit Document Scanner + QR    |   GET  /api/v1/health                 |   HTTP/WS v1 · Argon2id Admin PIN   |
|   Offline Queue + UUIDv4 page_id  |   WS   /ws (register/heartbeat/ack)   |   lopdf PDF builder · SQLite index  |
|   8 locales + Arabic RTL          |   POST /api/v1/pages (raw JPEG/PNG)   |   Bundled adb.exe · Sanitizer       |
+-----------------------------------+                                       +-----------------+-------------------+
                                                                                              | Tauri v2 IPC
                                                                            +-----------------v-------------------+
                                                                            |   desktop/src/  (Station UI)        |
                                                                            |   React 18 + TypeScript + Tailwind  |
                                                                            |   Offline pdfjs-dist + Local Fonts  |
                                                                            |   8 locales + Arabic RTL            |
                                                                            +-----------------+-------------------+
                                                                                              |
                                                                            +-----------------v-------------------+
                                                                            |   <ArchiveRoot>/                    |
                                                                            |   archive-it.db (relative paths)    |
                                                                            |   <YYYY-MM>/<Direction>/<Stem>.pdf  |
                                                                            +-------------------------------------+
```

### Portable Archive Layout

```text
<ArchiveRoot>/
├── archive-it.db                                       # SQLite index (relative forward-slash paths only)
└── 2026-12/
    ├── وارد/
    │   └── 2026-418 - طلب اعتماد ميزانية - 2026-12-21.pdf
    ├── صادر/
    │   └── 2026-102 - رد رسمي - 2026-12-21.pdf
    └── داخلي/
        └── 2026-019 - تعميم إداري - 2026-12-21.pdf
```

Full wire specification, close codes, sanitization rules, and JSON Schemas live in [`protocol/spec.md`](protocol/spec.md) and [`protocol/schemas/`](protocol/schemas/).

---

## Canonical Terminology

**Archive it** uses strict domain terms defined in [`CONTEXT.md`](CONTEXT.md):

| Term | Meaning |
| :--- | :--- |
| **Station** | The Windows desktop application that pairs with Scanners, receives live Pages, and manages the Archive. |
| **Scanner** | The Android companion application that captures, crops, enhances, and transmits Pages. |
| **Trusted Scanner** | An approved paired Scanner (up to 4 active) with persistent identity and attribution. |
| **Page** | A single cropped, perspective-corrected, enhanced image inside a Scan Session or Document. |
| **Scan Session** | Active working draft on the Station (`individual` or `shared`) prior to archiving. |
| **Document** | An archived official record (one or more Pages + correspondence metadata). |
| **Direction** | Administrative routing classification: Incoming (`وارد`), Outgoing (`صادر`), or Internal (`داخلي`). |
| **Entity** | An organization, department, office, or person listed as sender or recipient. |
| **Tag** | User-defined keyword label attached to a Document for cross-cutting search. |
| **Archive** | The user-chosen folder holding PDF Documents and `archive-it.db`. |
| **Admin PIN** | Local Argon2id-hashed numeric passcode guarding edits/deletions of archived Documents. |

---

## Security & Privacy Model

- **100% offline runtime:** Zero telemetry, zero analytics, zero remote fonts or QR APIs (enforced by `tests/hostile-static-audit.mjs`).
- **Pairing token & operator approval:** Unknown Scanners stay `"pending"` until approved; kicked Scanners receive WS close `4003` and HTTP `403 SCANNER_KICKED`.
- **Argon2id Admin PIN:** Stored as a salted PHC hash and verified solely in Rust before archived **Document** mutations.
- **Deterministic filename sanitization:** Blocks traversal, control bytes, forbidden Windows characters, and reserved device names (`CON`, `PRN`, `AUX`, `NUL`, `COM1`–`COM9`, `LPT1`–`LPT9`).

See [SECURITY.md](SECURITY.md) for the full threat model and private vulnerability reporting process.

---

## Honest Limits (Alpha 0.0.1)

1. **Plaintext LAN HTTP/WS (No TLS yet):** Wi-Fi traffic on port `47821` is currently unencrypted HTTP/WebSocket. Use **USB ADB** or a trusted private LAN for sensitive **Documents** until TLS/pinning lands ([#7](https://github.com/dark13b/Archive-it/issues/7)).
2. **Unsigned Alpha Builds:** Release `.exe` and `.apk` files are not yet Authenticode- or Play-signed. Verify `SHA256SUMS.txt` and expect a Windows SmartScreen prompt on first launch.
3. **Google Play Services for ML Kit:** First launch of the Android **Scanner** requires Google Play Services to download/initialize the on-device ML Kit Document Scanner model; scanning itself runs on-device thereafter.
4. **Windows-Only Station:** The Station targets Windows 10/11 x64 (`explorer.exe` reveal, bundled Windows `adb.exe`, Print verb).

---

## Repository Layout

```text
Archive-it/
├── CONTEXT.md                 # Canonical domain glossary
├── protocol/                  # Canonical v1 spec, JSON Schemas & test fixtures
├── docs/adr/                  # Architecture Decision Records (0001–0009)
├── design/                    # Tokens, Archive-it.figcraft source & UI preview PNGs
├── desktop/
│   ├── src/                   # React 18 + TypeScript + Vite + Tailwind UI (8 locales)
│   └── src-tauri/             # Tauri v2 + Rust backend, bundled ADB resources & icons
├── android/                   # Kotlin + Jetpack Compose + ML Kit Scanner (8 locales)
└── tests/                     # Protocol validator, station driver, E2E & static auditor
```

---

## Build from Source

<details>
<summary><b>Windows 10/11 x64 · Rust Stable · Node.js 20+ · JDK 17 + Android SDK</b></summary>
<br/>

```powershell
git clone https://github.com/dark13b/Archive-it.git
cd Archive-it

# 1. Validate protocol schemas & fixtures
node tests/validate-protocol.mjs

# 2. Build & test Desktop UI
cd desktop
npm ci
npm run typecheck
npm test
npm run build

# 3. Test & clippy Rust Station backend
cd src-tauri
cargo test --no-fail-fast
cargo clippy --all-targets -- -D warnings

# 4. Build optimized Release Windows Station executable & NSIS installer
cd ..
npx.cmd tauri build --bundles nsis

# 5. Build & test Android Scanner APK
cd ..\android
.\gradlew.bat --no-daemon testDebugUnitTest assembleDebug

# 6. Run full master verification suite (from repo root)
cd ..
.\tests\run-all-verifications.ps1
```

</details>

---

## Third-Party Notices

- `desktop/src-tauri/resources/adb/` bundles `adb.exe`, `AdbWinApi.dll`, and `AdbWinUsbApi.dll` from Google's **Android SDK Platform Tools** (Apache License 2.0) solely to establish local `adb reverse` USB tunnels.
- UI fonts (`IBM Plex Sans Arabic`, `Inter`) are bundled offline via Fontsource / local Android font resources.

---

## Contributing & License

- Contributions are welcome — please read [CONTRIBUTING.md](CONTRIBUTING.md) and [CODE_OF_CONDUCT.md](CODE_OF_CONDUCT.md) before opening a PR.
- Release history is maintained in [CHANGELOG.md](CHANGELOG.md).
- Licensed under the [MIT License](LICENSE).
