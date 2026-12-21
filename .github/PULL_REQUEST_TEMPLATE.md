## Summary & Linked Issue

<!-- Concise summary of what changed and why it justifies its review/maintenance cost. -->

Closes #

## Verification Run

<!-- Record exact commands executed on the final diff and their actual results. -->

- [ ] `node tests/validate-protocol.mjs`
- [ ] `cd desktop && npm run typecheck && npm test && npm run build`
- [ ] `cd desktop/src-tauri && cargo fmt --check`
- [ ] `cd desktop/src-tauri && cargo clippy --all-targets -- -D warnings`
- [ ] `cd desktop/src-tauri && cargo test --no-fail-fast`
- [ ] `node tests/hostile-static-audit.mjs`
- [ ] `cd android && ./gradlew --no-daemon testDebugUnitTest assembleDebug` *(if touching `android/`)*
- [ ] Full suite: `tests/run-all-verifications.ps1` *(required for protocol/cross-platform changes)*

**Results / notes:**
-

## Unavailable / Untested Coverage

<!-- Explicitly state anything you could not run or verify (e.g., physical Android device scan, USB ADB hardware tunnel, non-Windows host), or write "None". -->

-

## Non-Negotiable Safety & Scope Checklist

- [ ] Single concern per PR; issue claimed/linked before coding.
- [ ] Canonical vocabulary from `CONTEXT.md` respected (`Document`, `Direction`, `Tag`, `Trusted Scanner`, `Admin PIN`, `Page`, `Scan Session`, `Archive`, `Station`, `Scanner`, `Entity`).
- [ ] `Direction` wire/disk values remain canonical (`وارد`, `صادر`, `داخلي`).
- [ ] Bug fixes include a regression test (isolated temp dirs only; never touches live user Archives).
- [ ] Zero telemetry, zero external CDNs/fonts, and portable relative-path `archive-it.db` preserved.
- [ ] Admin PIN verification remains strictly server-side (Rust) for archived `Document` mutations.
- [ ] UI string changes maintain 100% parity across all 8 languages (`ar`, `en`, `tr`, `hi`, `zh`, `de`, `es`, `fr`) and preserve RTL (`ar`) *(or N/A)*.
- [ ] Zero secrets, keystores, local `*.db` files, pairing tokens, or build artifacts in diff.
