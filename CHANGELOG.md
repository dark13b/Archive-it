# Changelog

All notable changes to **Archive it** will be documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/),
and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [Unreleased]

## [0.0.1-alpha.1] - 2026-12-21

**Alpha 0.0.1** — First public alpha release of **Archive it** (Windows Station + Android Scanner).

### Changed
- **Project Rebrand (`Archive it`)**: Renamed the project, Windows Station crate/binary (`archive-it.exe`, identifier `app.archiveit.station`), Android Scanner (`app.archiveit.scanner`), SQLite index (`archive-it.db` with legacy `arshfa.db` read fallback), GitHub repository (`dark13b/Archive-it`), and release artifacts (`Archive-it-*`) to **Archive it**.

### Added
- **Windows Station (`desktop/` — Tauri v2 + Rust + React 18)**:
  - Embedded local HTTP/WebSocket server (`axum` + `tokio`) on TCP port `47821` implementing `protocol/spec.md` v1.
  - Automatic USB ADB tunnel orchestration (`adb reverse tcp:47821 tcp:47821`) using bundled Android SDK Platform Tools (`adb.exe`, `AdbWinApi.dll`, `AdbWinUsbApi.dll`).
  - Wi-Fi QR pairing modal with pairing token rotation, **Trusted Scanner** approval/reject/kick controls (up to 4 simultaneous approved Scanners), and `individual` / `shared` **Scan Session** modes.
  - Live **Scan Session** workspace with Page rotation, drag/button reordering, deletion, compression presets, and correspondence metadata entry (`ref_number`, `subject`, `date`, `Direction`, sender/recipient `Entity` autocomplete, `Tags`, notes).
  - Portable filesystem-first **Archive** (`<ArchiveRoot>/archive-it.db` storing relative forward-slash paths only + `<YYYY-MM>/<Direction>/<RefNumber> - <Subject> - <Date>.pdf`), optional per-page image export, deterministic Windows filename sanitization, and Excel-friendly UTF-8 BOM CSV ledger export.
  - In-place PDF viewer (`pdfjs-dist` with local offline worker), Document editing/reordering/deletion guarded by **Admin PIN** (Argon2id hash, constant-time unlock token, 15-minute TTL), **Reveal in Explorer**, and Windows Print support.
  - Production `[profile.release]` build configuration (`opt-level = "s"`, LTO, stripped symbols) and multi-resolution Windows `.ico` branding.
  - Subtle `Alpha 0.0.1` version badge and `/api/v1/health` version reporting (`0.0.1-alpha.1`).
- **Android Scanner (`android/` — Kotlin + Jetpack Compose + ML Kit)**:
  - On-device **Google ML Kit Document Scanner** capture with auto-crop, perspective correction, and enhancement.
  - **CameraX + ML Kit Barcode Scanning** QR pairing and persistent **Trusted Scanner** identity (`scanner_id` UUIDv4).
  - Dual-transport endpoint selector probing USB ADB loopback (`127.0.0.1:47821`) first with automatic Wi-Fi LAN fallback and zero-loss switchover.
  - Offline-durable **Page** queue with persistent UUIDv4 `page_id` idempotency keys and exponential-backoff WebSocket reconnect.
  - Edge-to-edge display inset padding tested on tall flagship screens (e.g., Samsung Galaxy S26 Ultra / Android 15–16).
  - `Alpha 0.0.1` (`versionName = "0.0.1-alpha.1"`, `versionCode = 1`) header/pairing badge.
- **Full 8-Language Localization (100% Key Parity)**:
  - Complete native translations across both Station and Scanner for: `ar` (`العربية`, full RTL), `en` (`English`), `tr` (`Türkçe`), `hi` (`हिन्दी`), `zh` (`中文`), `de` (`Deutsch`), `es` (`Español`), and `fr` (`Français`).
  - Native-name language selector persisted locally, automatically switching `dir` (`rtl` for `ar`, `ltr` for the other 7) while keeping `Direction` wire/disk values canonical (`وارد`, `صادر`, `داخلي`).
  - Automated Vitest and JVM unit tests enforcing 100% non-empty key parity across all 8 locales.
- **Protocol, Tests & Open-Source Governance**:
  - Canonical `protocol/spec.md` v1, 6 JSON Schemas, shared filename sanitization & protocol fixtures, and 9 ADRs (`docs/adr/0001`–`0009`).
  - Master verification suite (`tests/run-all-verifications.ps1`), live Rust station driver, 18-phase E2E suite, and hostile static offline/CDN/resource auditor.
  - Open-source repository files (`LICENSE` MIT, `README.md`, `CONTRIBUTING.md`, `CODE_OF_CONDUCT.md`, `SECURITY.md`, `llms.txt`), GitHub issue/PR templates, and CI/Release workflows.

### Fixed
- **Reveal in Explorer on Windows (`desktop/src-tauri/src/os_actions.rs`)**: Fixed a bug where paths containing spaces, Arabic Unicode characters, or `\\?\` verbatim prefixes caused `explorer.exe` to silently fall back to opening Windows `Documents`. Switched to `CommandExt::raw_arg` with `/select,"<clean>"` (keeping `/select,` outside quotes), prefix stripping (`\\?\` / `\\?\UNC\`), and unit tests covering spaces, Arabic paths, forward slashes, and extended prefixes.
