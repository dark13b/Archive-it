# Archive it End-to-End Verification & Hostile Audit Suite

Zero-external-npm-dependency verification suite (Node v24+ built-in `fetch`, `WebSocket`, `node:sqlite`, `zlib` + Rust `station-driver` linking `archive_it_lib` & `lopdf`).

## Test Suites

1. **`validate-protocol.mjs`** — Validates all JSON schemas and valid/invalid fixtures in `../protocol/`, plus deterministic Windows NTFS filename sanitization (`CON`, `NUL`, `COM1..9`, `LPT1..9`, `../` traversal, forbidden chars, UTF-16 truncation).
2. **`e2e-suite.mjs`** — Boots the real Rust Station Axum HTTP + WebSocket server (`station-driver`) and runs 18 live end-to-end phases:
   - **Phase A**: QR pairing token, `/api/v1/health` privacy & version check (`0.0.1-alpha.1`), unauthorized WS (`4001`) & HTTP (`401`) token rejection, malformed WS frame (`4005`) rejection, 4 Trusted Scanners (`wifi` + `usb`) approval, 5th Scanner `capacity_full` (`4004`), approved Scanner Wi-Fi -> USB switchover at `4/4` capacity without offline race, and operator `kick_scanner` (`4003` WS drop + `403 SCANNER_KICKED` HTTP block).
   - **Phase B**: Individual vs Shared `Scan Session` isolation & multi-scanner convergence, `>2.3 MiB` binary Page upload (`DefaultBodyLimit` verification), mid-session WS drop & idempotent retry with identical `page_id` (`duplicate: true`, zero duplicate pages), cross-scanner `409 PAGE_ID_CONFLICT`, magic-byte/MIME validation (`400`/`415`), and staged Page rotate/delete/reorder.
   - **Phase C**: Targeted `remote_capture` dispatch over WebSocket + `remote_capture_ack` and `heartbeat`/`heartbeat_ack`.
   - **Phase D**: Archiving Arabic Documents across `وارد` / `صادر` / `داخلي`, hostile Windows filename sanitization & collision numbering (` (2).pdf`), direct `node:sqlite` inspection of `<ArchiveRoot>/archive-it.db` confirming relative forward-slash paths only, **full Archive folder portability** (copying `<ArchiveRoot>` to a different disk path, switching the Station, deleting the original folder to verify zero leaked SQLite file locks on Windows, and verifying search + PDF read), and **legacy `arshfa.db` backward-compatibility**.
   - **Phase E**: External PDF move/delete detection (`scan_missing_files`), Admin PIN-bypass block when `file_exists == true`, `relink_document_file`, and `remove_missing_document`.
   - **Phase F**: Admin PIN setup/lock/wrong-PIN rejection (`PIN_INVALID` / `PIN_LOCKED`), unlocked metadata edit with automatic safe PDF file rename, and in-place `lopdf` PDF page append (staged + disk), reorder (`[3, 0, 2, 1]`), and delete — verified structurally via `lopdf::Document::load` page counts and per-page image dimensions, plus zero leaked `.tmp` files.
   - **Phase G**: Arabic & English RFC 4180 CSV ledger export verified to start with UTF-8 BOM (`0xEF 0xBB 0xBF`) with all 13 canonical columns including `archived_by_scanner_name`, blank `ref_number` (`no-ref` fallback), SQLite `LIKE` `%`/`_` wildcard escaping, and zero leaked staging files.
3. **`hostile-static-audit.mjs`** — Audits `Archive it` brand & `0.0.1-alpha.1` version parity across all manifests and all 8 locales, verifies zero external CDN URLs, checks offline bundled `.woff2` fonts & bundled Windows ADB binaries in `desktop/src-tauri/resources/adb/`, and inspects `target/release/archive-it.exe` PE GUI subsystem (`2`).

## Running

```powershell
powershell -ExecutionPolicy Bypass -File .\tests\run-all-verifications.ps1
```
