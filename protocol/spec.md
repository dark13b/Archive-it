# Archive it Local Network & USB ADB Protocol Specification

**Version:** `1`  
**Status:** Canonical v1 contract (shared by `desktop/src-tauri`, `desktop/src`, `android`, and `tests`)  
**Canonical Domain Terms:** Follow [`CONTEXT.md`](../CONTEXT.md) strictly (`Document`, `Direction`, `Tag`, `Trusted Scanner`, `Admin PIN`, `Page`, `Scan Session`, `Archive`, `Station`, `Scanner`, `Entity`).

---

## 1. Design Principles & Wire Conventions

- **100% local & offline:** No internet, cloud relay, or external DNS required.
- **Single protocol across transports:** LAN Wi-Fi and USB ADB share the exact same TCP port, HTTP endpoints, WebSocket channel, pairing token, and `scanner_id`.
- **Station is source of truth:** The Station owns `session_mode`, Trusted Scanner approval state, `session_id` routing, `sequence` ordering, and `Archive` persistence.
- **Field naming:** All JSON wire objects use `snake_case`.
- **Encoding:** UTF-8 everywhere (Arabic strings MUST be preserved unescaped or standard UTF-8 JSON).
- **Timestamps:**
  - `ts` in WebSocket heartbeats: Unix epoch **milliseconds** integer (`int64`, e.g., `1766333210000`).
  - `received_at`, `created_at`, `updated_at`, `unlocked_until`: RFC 3339 UTC string (e.g., `"2026-12-21T16:06:50Z"`).
- **UUIDs:** Lowercase canonical UUIDv4 strings (`8-4-4-4-12`).
- **Direction values:** Exact Arabic strings matching ADR-0007 and `CONTEXT.md`:
  - `"وارد"` — Incoming
  - `"صادر"` — Outgoing
  - `"داخلي"` — Internal

---

## 2. Transport, Port & Discovery

| Parameter | Value | Notes |
|---|---|---|
| Default TCP port | `47821` | Configurable on Station (`1024..=65535`). |
| Station bind address | `0.0.0.0:<port>` | IPv4 LAN + loopback. |
| USB ADB tunnel | `adb reverse tcp:<port> tcp:<port>` | Managed automatically by Station using bundled `adb.exe`. |
| USB loopback base URL | `http://127.0.0.1:<port>` | WebSocket: `ws://127.0.0.1:<port>/ws`. |
| LAN Wi-Fi base URL | `http://<host>:<port>` | WebSocket: `ws://<host>:<port>/ws`. |

### Endpoint Selection (Scanner)

1. Probe `GET http://127.0.0.1:<port>/api/v1/health` with a `1500 ms` timeout.
2. If it returns `200 OK` with `"ok": true` and `"protocol_version": 1`, use USB loopback (`transport: "usb"`).
3. Otherwise, use the paired Wi-Fi `<host>:<port>` (`transport: "wifi"`).
4. Re-check USB availability when switching networks or on upload failure; never drop queued Pages during switchover.

---

## 3. QR Pairing Payload

Encoded as a compact UTF-8 JSON string in the QR code displayed by the Station.  
Schema: [`schemas/qr-pairing.schema.json`](schemas/qr-pairing.schema.json).

```json
{
  "v": 1,
  "host": "192.168.1.42",
  "port": 47821,
  "pairing_token": "archive_it_tok_9f8a7b6c5d4e3f2a1b0c9d8e",
  "station_name": "Archive it Station"
}
```

| Field | Type | Constraints |
|---|---|---|
| `v` | integer | Literal `1`. Reject unknown versions with a clear error. |
| `host` | string | Non-empty IPv4 address or local hostname (no scheme, no path, no port). |
| `port` | integer | `1024..=65535`. |
| `pairing_token` | string | `16..=128` ASCII chars matching `^[A-Za-z0-9_-]+$`. |
| `station_name` | string | `1..=80` UTF-8 chars (Arabic or Latin). |

> **USB-only note:** Even when `host` is a LAN IP (or `127.0.0.1` when no LAN adapter is up), the Scanner uses `pairing_token` and `port` over `127.0.0.1:<port>` whenever USB ADB loopback responds to `/api/v1/health`.

---

## 4. Health Endpoint (`GET /api/v1/health`)

Unauthenticated endpoint used for USB ADB loopback auto-detection and reachability checks. Must **never** expose `pairing_token`, Trusted Scanner details, or Archive contents.  
Schema: [`schemas/health-response.schema.json`](schemas/health-response.schema.json).

**Response `200 OK` (`application/json`):**

```json
{
  "ok": true,
  "protocol_version": 1,
  "version": "0.0.1-alpha.1",
  "station_name": "مكتب الإدارة",
  "port": 47821,
  "session_mode": "individual",
  "approved_scanners": 2,
  "max_scanners": 4
}
```

> `version` is optional and informational (Station SemVer string); Scanners MUST gate compatibility strictly on `protocol_version == 1`.

---

## 5. WebSocket Control Channel (`GET /ws`)

- Protocol: WebSocket upgrade at `ws://<host>:<port>/ws`.
- Framing: UTF-8 JSON text frames only. Every frame includes `"type"`.
- Schemas: [`schemas/ws-scanner-to-station.schema.json`](schemas/ws-scanner-to-station.schema.json), [`schemas/ws-station-to-scanner.schema.json`](schemas/ws-station-to-scanner.schema.json).

### 5.1 Scanner -> Station Messages

#### `register` (MUST be the first message within `10 s` of connect)
```json
{
  "type": "register",
  "scanner_id": "7c9e6679-7425-40de-944b-e07fc1f90ae7",
  "scanner_name": "هاتف أحمد - السكرتارية",
  "pairing_token": "archive_it_tok_9f8a7b6c5d4e3f2a1b0c9d8e",
  "transport": "wifi"
}
```
- `scanner_id`: Persistent UUIDv4 generated once on first launch and stored locally on the Scanner.
- `scanner_name`: Operator/device display name (`1..=64` UTF-8 chars).
- `pairing_token`: Current Station pairing token.
- `transport`: `"wifi"` or `"usb"`.

#### `heartbeat` (sent every `10 s` while connected)
```json
{
  "type": "heartbeat",
  "ts": 1766333210000
}
```

#### `remote_capture_ack`
```json
{
  "type": "remote_capture_ack",
  "request_id": "a1b2c3d4-e5f6-4a7b-8c9d-0e1f2a3b4c5d",
  "status": "accepted",
  "reason": null
}
```
- `status`: `"accepted"` | `"busy"` | `"declined"` | `"error"`.
- `reason`: Optional string (omitted or `null` when absent).

### 5.2 Station -> Scanner Messages

#### `registration_result` (reply to `register`)
```json
{
  "type": "registration_result",
  "status": "approved",
  "scanner_id": "7c9e6679-7425-40de-944b-e07fc1f90ae7",
  "session_mode": "individual",
  "station_name": "مكتب الإدارة",
  "reason": null
}
```
- `status`: `"pending"` | `"approved"` | `"rejected"` | `"kicked"` | `"capacity_full"`.
- `session_mode`: `"individual"` | `"shared"`.

#### `status_update` (pushed whenever approval status or `session_mode` changes)
```json
{
  "type": "status_update",
  "status": "approved",
  "session_mode": "shared",
  "reason": null
}
```

#### `remote_capture`
```json
{
  "type": "remote_capture",
  "request_id": "a1b2c3d4-e5f6-4a7b-8c9d-0e1f2a3b4c5d",
  "session_id": "scanner:7c9e6679-7425-40de-944b-e07fc1f90ae7"
}
```

#### `heartbeat_ack`
```json
{
  "type": "heartbeat_ack",
  "ts": 1766333210000
}
```

#### `error` (non-fatal or pre-close diagnostic)
```json
{
  "type": "error",
  "code": "PROTOCOL_ERROR",
  "message": "Expected register as first message."
}
```

### 5.3 Trusted Scanner Lifecycle & Capacity Rules

1. **Max 4 approved Trusted Scanners:** At most `4` Scanners may have status `"approved"` simultaneously.
2. **Invalid pairing token:** Station sends `registration_result` with `status: "rejected"`, `reason: "invalid_pairing_token"`, and closes WS with code `4001`.
3. **Previously kicked Scanner:** Station keeps kicked `scanner_id` entries persisted as `"kicked"` until the Station operator explicitly re-approves or removes the entry. Connecting while kicked returns `registration_result` with `status: "kicked"`, `reason: "scanner_kicked"`, and closes WS with code `4003`.
4. **Already approved Scanner:** Reconnecting (including mid-session Wi-Fi <-> USB switchover) succeeds **even when `approved_scanners == 4`**. The Station atomically replaces the active socket reference, updates `transport`, sends `registration_result` (`status: "approved"`), and closes the superseded socket with code `1000` (`"replaced_by_new_connection"`) without marking the Scanner offline.
5. **New Scanner when `< 4` approved:** Persisted as `"pending"`. Station sends `registration_result` (`status: "pending"`) and keeps the WS open so approval immediately pushes `status_update` (`status: "approved"`).
6. **New Scanner when `== 4` approved:** Station sends `registration_result` (`status: "capacity_full"`, `reason: "max_approved_scanners_reached"`) and closes WS with code `4004`.
7. **Operator Kick:** Station sets persisted status to `"kicked"`, immediately sends `status_update` (`status: "kicked"`, `reason: "kicked_by_operator"`), closes WS with code `4003`, and rejects all subsequent HTTP uploads with `403 Forbidden` (`SCANNER_KICKED`).
8. **Scanner Auto-Reconnect:** On unexpected drop (network/EOF), reconnect with exponential backoff (`1s, 2s, 4s, 8s, max 15s`). On `status: "kicked"`, `"rejected"`, or close codes `4001`/`4002`/`4003`, **stop auto-reconnecting** and show a clear user banner.
9. **Heartbeat Timeout:** Station marks a Scanner `online = false` if no frame arrives within `30 s` and closes the stale socket. This does **not** revoke `"approved"` status.

### 5.4 WebSocket Close Codes

| Code | Name | Meaning | Scanner Retry? |
|---|---|---|---|
| `1000` | `NORMAL_CLOSURE` | Clean shutdown or `"replaced_by_new_connection"` | No (if replaced) |
| `4000` | `REGISTRATION_TIMEOUT` | No `register` frame received within `10 s` | Yes |
| `4001` | `INVALID_PAIRING_TOKEN` | Missing/invalid/rotated `pairing_token` | No (re-pair QR) |
| `4002` | `SCANNER_REJECTED` | Operator rejected pending Scanner | No |
| `4003` | `SCANNER_KICKED` | Operator kicked Trusted Scanner | No |
| `4004` | `CAPACITY_FULL` | Station already has `4` approved Trusted Scanners | No (manual retry) |
| `4005` | `PROTOCOL_ERROR` | Malformed JSON, unknown type, or out-of-order frame | No |

---

## 6. HTTP Binary Page Upload (`POST /api/v1/pages`)

Canonical v1 format: raw binary image body with HTTP headers (zero multipart overhead).  
Max request body size: **25 MiB** (`26,214,400` bytes).

### 6.1 Request Headers

| Header | Required | Values / Format |
|---|---|---|
| `Content-Type` | Yes | `image/jpeg` or `image/png` |
| `X-Scanner-Id` | Yes | Lowercase UUIDv4 of the Scanner |
| `X-Pairing-Token` | Yes | Current Station `pairing_token` |
| `X-Page-Id` | Yes | UUIDv4 generated once by Scanner before first upload (**idempotency key**) |
| `X-Rotation` | No | `0`, `90`, `180`, or `270` (default `0`) |
| `X-Session-Mode` | No | `"individual"` or `"shared"` (hint only; **Station is source of truth**) |
| `X-Transport` | No | `"wifi"` or `"usb"` (telemetry hint only) |

### 6.2 Success & Idempotency Response (`200 OK`)

Schema: [`schemas/page-upload-ack.schema.json`](schemas/page-upload-ack.schema.json).

```json
{
  "ack": true,
  "page_id": "550e8400-e29b-41d4-a716-446655440000",
  "session_id": "scanner:7c9e6679-7425-40de-944b-e07fc1f90ae7",
  "duplicate": false,
  "sequence": 1,
  "received_at": "2026-12-21T16:06:50Z"
}
```

#### Canonical `session_id` Format
- Individual mode: `"scanner:<scanner_id>"`
- Shared mode: `"shared"`

#### Idempotency Contract (Guaranteed Zero Lost / Zero Duplicate Pages)
1. Scanner generates a persistent UUIDv4 `page_id` and persists the Page bytes + manifest locally **before** the first upload attempt.
2. Station persists an ACK ledger keyed by `page_id` (surviving Station restarts).
3. On receipt of `POST /api/v1/pages`, **after auth passes**:
   - If `page_id` already exists in the ACK ledger for the **same** `scanner_id`: do **not** write image bytes again, do **not** duplicate or reorder the Page in any Scan Session, and return `200 OK` with `"duplicate": true` and the original `session_id`, `sequence`, and `received_at`.
   - If `page_id` already exists for a **different** `scanner_id`: return `409 Conflict` (`PAGE_ID_CONFLICT`).
   - If new: atomically write image bytes to staging (`<temp>` -> rename), append the Page to the Station's active `Scan Session` (according to the Station's current `session_mode`), persist the ACK record, emit Tauri event `scan_session:page_received`, and return `200 OK` with `"duplicate": false`.
4. Scanner deletes its local staged Page copy **only** after receiving `200 OK` with `"ack": true` and matching `page_id`.
5. If a Wi-Fi upload drops after the Station committed the Page but before the Scanner saw the ACK, retrying over Wi-Fi or USB with the same `page_id` returns `200 OK` with `"duplicate": true`, allowing the Scanner to safely dequeue and clean up.

### 6.3 Error Responses (All non-2xx)

```json
{
  "ack": false,
  "code": "SCANNER_KICKED",
  "error": "Scanner access has been revoked by the Station."
}
```

Validation order and HTTP status codes:

| Order | Condition | HTTP Status | `code` |
|---|---|---|---|
| 1 | Missing/invalid `X-Scanner-Id`, `X-Page-Id`, or `X-Rotation` | `400` | `INVALID_HEADER` |
| 2 | Missing/invalid/rotated `X-Pairing-Token` | `401` | `INVALID_PAIRING_TOKEN` |
| 3 | Scanner unknown or `"pending"` | `403` | `SCANNER_NOT_APPROVED` |
| 4 | Scanner `"rejected"` | `403` | `SCANNER_REJECTED` |
| 5 | Scanner `"kicked"` | `403` | `SCANNER_KICKED` |
| 6 | Unsupported `Content-Type` | `415` | `UNSUPPORTED_MEDIA_TYPE` |
| 7 | Body exceeds `25 MiB` | `413` | `PAYLOAD_TOO_LARGE` |
| 8 | Empty body or magic-byte mismatch (`FF D8 FF` JPEG / `89 50 4E 47` PNG) | `400` | `INVALID_IMAGE_DATA` |
| 9 | `page_id` already claimed by another `scanner_id` | `409` | `PAGE_ID_CONFLICT` |
| 10 | Internal disk/storage error | `500` | `STORAGE_ERROR` |

---

## 7. Portable Archive Layout & Filename Sanitization (ADR-0006, ADR-0007)

Inside `<ArchiveRoot>`:
- `<ArchiveRoot>/archive-it.db` — SQLite index storing **relative forward-slash paths only** (never absolute paths). For backward compatibility, Stations should also recognize a legacy `<ArchiveRoot>/arshfa.db` if `archive-it.db` does not yet exist.
- `<ArchiveRoot>/<YYYY-MM>/<Direction>/<RefNumber> - <Subject> - <Date>.pdf`
  - Example: `2026-12/وارد/2026-418 - طلب اعتماد ميزانية - 2026-12-21.pdf`
- Optional image export (when enabled): `<ArchiveRoot>/<YYYY-MM>/<Direction>/<Stem> - p01.jpg` (zero-padded page index, min 2 digits).

### Deterministic Windows Filename Sanitization

Applied independently to `<RefNumber>` and `<Subject>` before assembling the stem:
1. Replace forbidden Windows characters `/ \ : * ? " < > |` and ASCII control characters (`U+0000..=U+001F`, `U+007F`) with a single ASCII space `" "`.
2. Replace every `..` occurrence with a single ASCII space `" "`.
3. Collapse consecutive whitespace to a single ASCII space `" "`.
4. Trim leading and trailing spaces and dots (`.`).
5. If empty after trimming, substitute `"no-ref"` (for `ref_number`) or `"untitled"` (for `subject`).
6. If the uppercase component before the first `.` matches a Windows reserved device name (`CON`, `PRN`, `AUX`, `NUL`, `COM1`–`COM9`, `LPT1`–`LPT9`), prefix with `_` (e.g. `CON` -> `_CON`, `nul.txt` -> `_nul.txt`).
7. Truncate `<RefNumber>` (max `40` UTF-16 code units) and `<Subject>` (max `100` UTF-16 code units) cleanly on Unicode scalar/grapheme boundaries (never split a multi-byte UTF-8 sequence) and re-trim trailing spaces/dots.
8. Verify final resolved path is strictly inside `<ArchiveRoot>` (reject any traversal).
9. If the target `.pdf` already exists on disk, append ` (2)`, ` (3)`, … before `.pdf` until unique.

Reference test cases: [`fixtures/filename-sanitization.cases.json`](fixtures/filename-sanitization.cases.json).

---

## 8. CSV Ledger Export Format

- Encoding: **UTF-8 with BOM** (`0xEF 0xBB 0xBF`) so Microsoft Excel opens Arabic text cleanly.
- Standard: RFC 4180 (fields containing `,`, `"`, `\r`, or `\n` wrapped in `"..."`; internal `"` doubled as `""`).
- Line endings: CRLF (`\r\n`).
- Column order:
  1. `ref_number` (`الرقم الإشاري`)
  2. `subject` (`الموضوع`)
  3. `document_date` (`التاريخ`)
  4. `direction` (`الاتجاه`)
  5. `sender_entity` (`الجهة المرسلة`)
  6. `recipient_entity` (`الجهة المستلمة`)
  7. `tags` (`الوسوم` — comma-joined)
  8. `page_count` (`عدد الصفحات`)
  9. `archived_by_scanner_name` (`الماسح المؤرشف`)
  10. `archived_by_scanner_id` (`معرّف الماسح`)
  11. `notes` (`ملاحظات`)
  12. `relative_path` (`المسار النسبي`)
  13. `created_at` (`تاريخ الأرشفة`)

---

## 9. Security & Privacy Baseline

- No internet telemetry, no remote fonts, no cloud APIs.
- `Admin PIN` is hashed at rest (Argon2id or salted SHA-256 with constant-time compare) and verified exclusively on the Rust Station side before every archived Document mutation (metadata edit, page append/delete/reorder, Document delete).
- Raw `pairing_token` is rotated on demand; rotating immediately invalidates prior QR tokens for new uploads/registrations.
