# Contributing to Archive it

Contributions from humans and AI coding agents are welcome under the same quality, privacy, and honesty bar. Keep changes focused, verifiable, and strictly local-first.

## Prerequisites & Local Setup

- **OS:** Windows 10 or Windows 11 (x64) for full Tauri v2 Desktop builds (`android/` and `protocol/` checks also work on Linux/macOS)
- **Rust:** Stable toolchain (`rustup` / `cargo`) + Tauri v2 prerequisites (WebView2, MSVC Build Tools)
- **Node.js:** Node.js 20+ (`npm`)
- **Android (optional):** JDK 17 + Android SDK (`compileSdk = 35`, `ANDROID_HOME` configured)

```powershell
# 1. Validate canonical protocol schemas and fixtures
node tests/validate-protocol.mjs

# 2. Desktop UI (in desktop/)
cd desktop
npm ci
npm run typecheck
npm test
npm run build
cd ..

# 3. Station Rust backend (in desktop/src-tauri/)
cd desktop/src-tauri
cargo test --no-fail-fast
cargo clippy --all-targets -- -D warnings
cd ..

# 4. Android Scanner (in android/)
cd android
.\gradlew.bat --no-daemon testDebugUnitTest assembleDebug
cd ..
```

## Pick & Claim, Scope, and Review Cost

1. **Pick & Claim before coding:** Comment on an open issue to claim it before starting work so contributors do not duplicate PRs. For substantial new work or protocol changes, open an issue first.
2. **One concern per PR:** Keep each PR focused on a single bug fix, feature, refactor, or doc update.
3. **Branch naming:** Branch from `main` using `feat/`, `fix/`, `docs/`, `test/`, `refactor/`, or `chore/` prefixes.
4. **Justify review & maintenance cost:** Bundle minor cosmetic or typo fixes with substantive work rather than opening drive-by one-line PRs.

## Human & AI Coding Agent Parity

- Read [CONTEXT.md](CONTEXT.md), [protocol/spec.md](protocol/spec.md), and [llms.txt](llms.txt) before modifying domain terms, wire messages, or Archive layout.
- Every bug fix must include a regression test that fails before the fix and passes after.
- Report honestly what you actually ran and what you did not or could not verify. Never claim a check passed unless you ran it on the final diff.

## Verification Gates & Unavailable Coverage

Run the checks relevant to your changes locally before opening a PR:

```powershell
# Full end-to-end verification suite (Windows PowerShell 5.1)
.\tests\run-all-verifications.ps1

# Static offline / CDN / bundled ADB resource audit
node tests/hostile-static-audit.mjs
```

- **Unavailable / untested coverage:** If any check cannot be executed in your environment (for example, physical Android ML Kit scanning, USB ADB hardware tunneling, or Windows `explorer.exe` invocation on a non-Windows host), explicitly list it under **Unavailable / Untested Coverage** in the PR description.

## Non-Negotiable Architecture & Privacy Rules

PRs that weaken any of these invariants will be rejected:

1. **Canonical Domain Vocabulary (`CONTEXT.md`):** Use `Document`, `Direction`, `Tag`, `Trusted Scanner`, `Admin PIN`, `Page`, `Scan Session`, `Archive`, `Station`, `Scanner`, and `Entity`.
2. **Canonical `Direction` Wire Values:** Always store and transmit `"وارد"`, `"صادر"`, and `"داخلي"` on disk and over IPC/HTTP; localize display labels strictly in the UI layer.
3. **Portable Archive Layout:** `<ArchiveRoot>/archive-it.db` must store **relative forward-slash paths only** — never machine-specific absolute paths.
4. **Zero Telemetry & Offline Assets:** Never add cloud relays, analytics, or external CDN references (fonts, icons, QR APIs). `tests/hostile-static-audit.mjs` enforces this.
5. **Server-Side Admin PIN Enforcement:** Any mutation or deletion of an already-archived `Document` must verify the **Admin PIN** unlock token inside Rust (`desktop/src-tauri/src/pin.rs`).
6. **Temp-Dir Test Hygiene & Zero Secrets:** All automated tests must use isolated temporary directories and clean up after themselves. Never commit `*.db` files, Archives, pairing tokens, keystores, or personal data.

## 8-Language Localization & Full RTL

- Any new or changed UI string must ship with **all 8 locales** in the same PR (both `desktop/src/i18n/` and `android/.../ui/strings/`):
  `ar` (`العربية`, RTL), `en` (`English`), `tr` (`Türkçe`), `hi` (`हिन्दी`), `zh` (`中文`), `de` (`Deutsch`), `es` (`Español`), `fr` (`Français`).
- Keep automated parity tests passing (zero missing or empty strings across all 8 locales).
- Prefer logical directional utilities (`ms-`/`me-`, `ps-`/`pe-`, `start-`/`end-`) over physical `ml-`/`mr-`/`pl-`/`pr-` so Arabic RTL mirrors cleanly.

## Security Disclosures

Do not report security vulnerabilities in public issues or pull requests. Follow the private disclosure process in [SECURITY.md](SECURITY.md).
