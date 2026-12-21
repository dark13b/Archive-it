# Security Policy

## Supported Versions

| Version | Supported |
| --- | --- |
| `0.0.1-alpha.1` (`Alpha 0.0.1`) | Active alpha — report issues privately below |

> **Alpha notice:** **Archive it** `Alpha 0.0.1` is an early public alpha intended for **trusted local networks and direct USB ADB connections**. Review the threat model and current alpha limitations honestly before deploying on shared or untrusted Wi-Fi networks.

---

## Local-First Threat Model & Current Mitigations

**Archive it** connects an Android **Scanner** to a Windows **Station** directly over LAN Wi-Fi or a USB ADB loopback tunnel (`adb reverse tcp:47821 tcp:47821`). There is **no cloud relay**, **no internet account**, and **zero telemetry**.

### 1. Device Pairing & Trusted Scanner Lifecycle
- **Mechanism (`desktop/src-tauri/src/network.rs`, `desktop/src-tauri/src/state.rs`):**
  - Every Scanner must present the Station's active `pairing_token` during WebSocket `register` (within 10 seconds of connect) and on every `POST /api/v1/pages` upload (`X-Pairing-Token`).
  - New Scanners enter `"pending"` state until explicitly approved by the Station operator (maximum **4** approved **Trusted Scanners** simultaneously).
  - Rotating the pairing token immediately invalidates prior QR tokens for new registrations and uploads.
  - Kicking a Trusted Scanner persists `"kicked"` status, immediately closes its WebSocket (`4003`), and rejects subsequent HTTP uploads with `403 Forbidden` (`SCANNER_KICKED`).
  - Unauthenticated `GET /api/v1/health` exposes only minimal station reachability/status metadata (never `pairing_token`, Trusted Scanner details, or Archive contents).

### 2. Admin PIN Protection for Archived Documents
- **Mechanism (`desktop/src-tauri/src/pin.rs`):**
  - Numeric **Admin PIN** (4–12 ASCII digits) is hashed at rest using **Argon2id** with an OS-CSPRNG salt (`SaltString::generate(&mut OsRng)`) in PHC string format.
  - Verification and unlock enforcement happen exclusively in the Rust Station backend (not solely in React UI state).
  - Unlock sessions issue a random token compared in constant time (`subtle::ConstantTimeEq`) with a **15-minute TTL**.

### 3. Upload Validation, Idempotency & Path Traversal Safety
- **Mechanism (`desktop/src-tauri/src/network.rs`, `desktop/src-tauri/src/sanitizer.rs`):**
  - `POST /api/v1/pages` enforces a **25 MiB** (`26,214,400` byte) body cap, validates JPEG (`FF D8 FF`) / PNG (`89 50 4E 47`) magic bytes, validates `X-Scanner-Id` / `X-Page-Id` UUIDs and `X-Rotation`, and rejects `page_id` collisions across different `scanner_id`s with `409 Conflict`.
  - Archive paths are deterministically sanitized: forbidden Windows characters, control bytes, and `..` segments are stripped; reserved device names (`CON`, `PRN`, `AUX`, `NUL`, `COM1`–`COM9`, `LPT1`–`LPT9`) are prefixed with `_`; lengths are bounded cleanly on Unicode boundaries; final resolved paths are verified strictly inside `<ArchiveRoot>`.
  - `<ArchiveRoot>/archive-it.db` stores relative forward-slash paths only.

### 4. Zero Telemetry & Offline-First Assets
- No external font CDNs, QR generation APIs, analytics SDKs, or cloud relays. Fonts (`IBM Plex Sans Arabic`, `Inter`) and `pdfjs-dist` worker assets are bundled locally and audited by `tests/hostile-static-audit.mjs`.

---

## Known Alpha 0.0.1 Limitations (Transparent Disclosure)

We document current alpha trade-offs openly rather than hiding them:

1. **Plaintext LAN HTTP / WebSocket (No TLS yet):** On Wi-Fi LAN, `archive-it` binds `0.0.0.0:47821` and serves HTTP/WebSocket without TLS, and Android allows cleartext local traffic (`network_security_config.xml`). On untrusted/public Wi-Fi, pairing tokens and scanned **Pages** could be intercepted on the wire. **Recommendation for Alpha:** use **USB ADB** (`127.0.0.1:47821`) or a private trusted office/home LAN.
2. **Permissive CORS on Local HTTP Server:** `desktop/src-tauri/src/network.rs` currently attaches `CorsLayer::permissive()` on the Axum router. Tightening CORS/Origin rules and adding TLS/certificate pinning are tracked in [#7](https://github.com/dark13b/Archive-it/issues/7).
3. **Unsigned Alpha Binaries:** `Alpha 0.0.1` Windows `.exe` and Android `.apk` builds are not yet Authenticode- or Play-signed. Always verify published `SHA256SUMS.txt` checksums before running release binaries.
4. **Windows SmartScreen / Firewall Prompts:** First launch may trigger Windows Defender SmartScreen (unsigned alpha) and a local network firewall prompt for port `47821` (needed only for Wi-Fi LAN scanning; not needed for USB ADB).

---

## Reporting a Vulnerability

If you discover a security vulnerability — such as an Admin PIN bypass, pairing token leak, path traversal out of `<ArchiveRoot>`, arbitrary command execution, or Scanner auth bypass — please **do not** open a public GitHub issue.

Report it privately via:

1. **GitHub Security Advisories (Preferred):**
   [https://github.com/dark13b/Archive-it/security/advisories/new](https://github.com/dark13b/Archive-it/security/advisories/new)
2. **Direct Email:**
   **hzayni43@gmail.com** with the subject `[Archive it Security] <short description>`.

Please include:
- A clear description of the vulnerability and its potential impact.
- Reproduction steps or a minimal proof of concept.
- Affected file(s), version/commit, and Windows / Android versions.

We aim to acknowledge reports within **48 hours** and coordinate a fix and disclosure timeline with the reporter.
