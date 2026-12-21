# Archive it Tauri v2 IPC Contract

Shared contract between `desktop/src-tauri` (`rust-core`) and `desktop/src` (`desktop-ui`).  
Follow [`CONTEXT.md`](../CONTEXT.md) strictly for domain naming and [`spec.md`](spec.md) for wire semantics.

## 1. Conventions

- **Top-level command argument keys:** Tauri v2 automatically maps JavaScript `camelCase` keys to Rust `snake_case` parameters (e.g. `invoke("approve_scanner", { scannerId })` -> `fn approve_scanner(scanner_id: String)`).
- **Struct / payload fields:** Exact `snake_case` everywhere in Rust (`serde`), TypeScript, and event payloads.
- **Error envelope:** Every command returns `Result<T, IpcError>` serialized as:
  ```ts
  export interface IpcError {
    code:
      | "INVALID_INPUT"
      | "NOT_FOUND"
      | "CAPACITY_FULL"
      | "SCANNER_OFFLINE"
      | "ARCHIVE_NOT_SET"
      | "FILE_EXISTS"
      | "FILE_MISSING"
      | "PATH_TRAVERSAL"
      | "PIN_NOT_CONFIGURED"
      | "PIN_LOCKED"
      | "PIN_INVALID"
      | "PDF_ERROR"
      | "IO_ERROR"
      | "DB_ERROR"
      | "ADB_ERROR";
    message: string;
  }
  ```
- **Binary payloads:** Returned as `{ mime_type, data_base64, byte_size, ... }` JSON structs for simple, strict typing and zero custom protocol setup (also trivial to mock in Vitest).

---

## 2. Shared Data Types

```ts
export type Direction = "وارد" | "صادر" | "داخلي";
export type SessionMode = "individual" | "shared";
export type Transport = "wifi" | "usb";
export type ScannerStatus = "pending" | "approved" | "rejected" | "kicked";
export type CompressionPreset = "high" | "balanced" | "small";
export type Rotation = 0 | 90 | 180 | 270;
export type Locale = "ar" | "en";

export interface QrPairingPayload {
  v: 1;
  host: string;
  port: number;
  pairing_token: string;
  station_name: string;
}

export interface AdbStatusDto {
  available: boolean;
  connected_devices: string[];
  reverse_active: boolean;
  last_error: string | null;
}

export interface StationStateDto {
  station_name: string;
  lan_ip: string;
  port: number;
  server_running: boolean;
  session_mode: SessionMode;
  approved_count: number;
  max_scanners: number; // always 4
  archive_root: string | null;
  adb: AdbStatusDto;
  admin_pin_configured: boolean;
  admin_pin_unlocked: boolean;
}

export interface TrustedScannerDto {
  scanner_id: string;
  scanner_name: string;
  status: ScannerStatus;
  online: boolean;
  transport: Transport | null;
  last_seen_at: string | null; // RFC 3339 UTC
  approved_at: string | null;  // RFC 3339 UTC
  page_count_in_session: number;
}

export interface RemoteCaptureResultDto {
  request_id: string;
  scanner_id: string;
  session_id: string;
  dispatched: boolean;
}

export interface SessionPageDto {
  page_id: string;
  scanner_id: string;
  scanner_name: string;
  session_id: string;
  sequence: number;
  rotation: Rotation;
  mime_type: "image/jpeg" | "image/png";
  byte_size: number;
  received_at: string; // RFC 3339 UTC
}

export interface ScanSessionDto {
  session_id: string; // "shared" or "scanner:<scanner_id>"
  mode: SessionMode;
  scanner_id: string | null;
  scanner_name: string | null;
  pages: SessionPageDto[];
  updated_at: string;
}

export interface ArchiveInfoDto {
  archive_root: string | null;
  db_exists: boolean;
  document_count: number;
  missing_file_count: number;
}

export interface ArchivedDocumentDto {
  id: number;
  ref_number: string;
  subject: string;
  document_date: string; // YYYY-MM-DD
  direction: Direction;
  sender_entity: string;
  recipient_entity: string;
  tags: string[];
  notes: string;
  relative_path: string; // forward slashes, relative to archive_root
  file_exists: boolean;
  page_count: number;
  archived_by_scanner_id: string;
  archived_by_scanner_name: string;
  created_at: string; // RFC 3339 UTC
  updated_at: string; // RFC 3339 UTC
}

export interface DocumentSearchQuery {
  text?: string | null;            // matches ref_number, subject, sender, recipient, notes
  ref_number?: string | null;
  subject?: string | null;
  date_from?: string | null;       // YYYY-MM-DD
  date_to?: string | null;         // YYYY-MM-DD
  direction?: Direction | null;
  entity?: string | null;          // matches sender_entity or recipient_entity
  tags?: string[] | null;          // document must include all listed tags
  scanner_id?: string | null;
  missing_only?: boolean | null;
  limit?: number | null;           // default 100, max 500
  offset?: number | null;          // default 0
}

export interface DocumentSearchResultDto {
  documents: ArchivedDocumentDto[];
  total: number;
}

export interface EntityDto {
  id: number;
  name: string;
  usage_count: number;
}

export interface TagDto {
  id: number;
  name: string;
  usage_count: number;
}

export interface MissingFileReportDto {
  scanned_count: number;
  missing_documents: ArchivedDocumentDto[];
}

export interface AdminPinStatusDto {
  is_configured: boolean;
  is_unlocked: boolean;
  unlock_token: string | null;   // returned by unlock_admin_pin / setup_admin_pin
  unlocked_until: string | null; // RFC 3339 UTC (default 15-minute session)
}

export interface ArchiveDocumentRequest {
  session_id: string;
  ordered_page_ids?: string[] | null; // defaults to current session order
  ref_number: string;
  subject: string;
  document_date: string; // YYYY-MM-DD
  direction: Direction;
  sender_entity: string;
  recipient_entity: string;
  tags: string[];
  notes: string;
  compression_preset: CompressionPreset;
  export_images: boolean;
  archived_by_scanner_id?: string | null; // inferred from session/pages when omitted
}

export interface UpdateDocumentMetadataRequest {
  document_id: number;
  unlock_token: string;
  ref_number: string;
  subject: string;
  document_date: string;
  direction: Direction;
  sender_entity: string;
  recipient_entity: string;
  tags: string[];
  notes: string;
  move_file_if_renamed?: boolean | null; // default true
}

export interface AppendDocumentPagesRequest {
  document_id: number;
  unlock_token: string;
  source_session_page_ids?: string[] | null; // staged Pages from a Scan Session
  source_file_paths?: string[] | null;       // local JPG/PNG/PDF paths chosen via dialog
  compression_preset?: CompressionPreset | null;
}

export interface DeleteDocumentPagesRequest {
  document_id: number;
  unlock_token: string;
  page_indices: number[]; // 0-based indices to delete (must leave >= 1 page)
}

export interface ReorderDocumentPagesRequest {
  document_id: number;
  unlock_token: string;
  ordered_page_indices: number[]; // exact permutation of 0..page_count-1
}

export interface CsvExportResultDto {
  output_path: string;
  row_count: number;
  byte_size: number;
}

export interface BinaryPayloadDto {
  mime_type: string;
  data_base64: string;
  byte_size: number;
}
```

---

## 3. Commands

### 3.1 Station & Pairing

| Command | JS Arguments | Return | Notes |
|---|---|---|---|
| `get_station_state` | `{}` | `StationStateDto` | Snapshot of network, ADB, Archive, mode, PIN state. |
| `get_qr_pairing_payload` | `{}` | `QrPairingPayload` | Current QR payload JSON object. |
| `regenerate_pairing_token` | `{}` | `QrPairingPayload` | Rotates `pairing_token`; old tokens immediately rejected. |
| `set_station_name` | `{ name: string }` | `StationStateDto` | Updates Station display name (`1..=80` chars). |
| `set_session_mode` | `{ mode: SessionMode }` | `StationStateDto` | Switches `"individual"`/`"shared"` and pushes `status_update` to connected Scanners. |
| `trigger_adb_reverse` | `{}` | `AdbStatusDto` | Runs bundled `adb.exe reverse tcp:<port> tcp:<port>` immediately. |

### 3.2 Trusted Scanners

| Command | JS Arguments | Return | Notes |
|---|---|---|---|
| `list_scanners` | `{}` | `TrustedScannerDto[]` | Returns pending, approved, rejected, and kicked Scanners. |
| `approve_scanner` | `{ scannerId: string }` | `TrustedScannerDto` | Fails with `CAPACITY_FULL` if `4` already approved. Sends WS `status_update`. |
| `kick_scanner` | `{ scannerId: string }` | `TrustedScannerDto` | Persists `"kicked"`, sends WS `status_update`, closes WS (`4003`), blocks HTTP uploads (`403`). |
| `remove_scanner` | `{ scannerId: string }` | `null` | Deletes non-approved or revoked Scanner record (disconnects if active). |
| `rename_scanner` | `{ scannerId: string, name: string }` | `TrustedScannerDto` | Updates human-readable operator/device name. |
| `trigger_remote_capture` | `{ scannerId: string, sessionId?: string \| null }` | `RemoteCaptureResultDto` | Sends WS `remote_capture`; fails with `SCANNER_OFFLINE` if disconnected. |

### 3.3 Scan Sessions & Staged Pages

| Command | JS Arguments | Return | Notes |
|---|---|---|---|
| `list_scan_sessions` | `{}` | `ScanSessionDto[]` | All active Scan Sessions (Shared + per-Scanner). |
| `get_scan_session` | `{ sessionId: string }` | `ScanSessionDto` | Single Scan Session by ID (`"shared"` or `"scanner:<uuid>"`). |
| `get_staged_page_data` | `{ pageId: string }` | `BinaryPayloadDto` | Base64 JPEG/PNG bytes for thumbnail/lightbox display. |
| `rotate_session_page` | `{ sessionId: string, pageId: string, rotationDelta: number }` | `ScanSessionDto` | `rotationDelta` ∈ `{90, -90, 180}`. Persisted to staging. |
| `delete_session_page` | `{ sessionId: string, pageId: string }` | `ScanSessionDto` | Removes Page from Scan Session and cleans staged image file. |
| `reorder_session_pages` | `{ sessionId: string, orderedPageIds: string[] }` | `ScanSessionDto` | Exact permutation of current session's `page_id`s. |
| `clear_scan_session` | `{ sessionId: string }` | `ScanSessionDto` | Clears all Pages in the session and deletes their staged image files. |

### 3.4 Archive Setup & Finalization

| Command | JS Arguments | Return | Notes |
|---|---|---|---|
| `get_archive_info` | `{}` | `ArchiveInfoDto` | Current Archive folder summary. |
| `set_archive_root` | `{ path: string }` | `ArchiveInfoDto` | Creates/opens `<path>/archive-it.db` (or reads legacy `<path>/arshfa.db` if present) and runs initial missing-file check. |
| `archive_scan_session` | `{ request: ArchiveDocumentRequest }` | `ArchivedDocumentDto` | Builds PDF (`compression_preset`, respecting rotations), optionally exports JPG/PNG pages, writes to `<YYYY-MM>/<Direction>/<Ref> - <Subject> - <Date>.pdf`, inserts into `archive-it.db` + entities + tags, clears archived Pages from staging. |

### 3.5 Archive Search, Autocomplete & Inspection

| Command | JS Arguments | Return | Notes |
|---|---|---|---|
| `search_documents` | `{ query: DocumentSearchQuery }` | `DocumentSearchResultDto` | Multi-criteria search across Archive index. |
| `list_entities` | `{ query?: string \| null, limit?: number \| null }` | `EntityDto[]` | Autocomplete list ordered by usage count / prefix match. |
| `list_tags` | `{}` | `TagDto[]` | All Tags ordered by usage count. |
| `get_document` | `{ documentId: number }` | `ArchivedDocumentDto` | Full metadata + live `file_exists` check. |
| `get_document_pdf_bytes` | `{ documentId: number }` | `BinaryPayloadDto` | Raw PDF bytes (`mime_type: "application/pdf"`) for local viewer (`pdfjs-dist`). |
| `scan_missing_files` | `{}` | `MissingFileReportDto` | Walks index checking disk existence relative to `archive_root`. |
| `relink_document_file` | `{ documentId: number, newPath: string }` | `ArchivedDocumentDto` | Copies or links file strictly under `archive_root`, updates `relative_path` and `page_count`. |
| `remove_missing_document` | `{ documentId: number }` | `null` | Deletes orphaned index entry from `archive-it.db`. |
| `reveal_in_explorer` | `{ documentId: number }` | `null` | Opens `explorer /select,<absolute_path>`. |
| `reveal_archive_folder` | `{}` | `null` | Opens the configured `archive_root` directory in Windows Explorer (`explorer "<archive_root>"`). |
| `print_document` | `{ documentId: number }` | `null` | Dispatches Windows print verb for the Document PDF. |
| `export_archive_csv` | `{ query: DocumentSearchQuery, outputPath: string, locale: Locale }` | `CsvExportResultDto` | Writes RFC 4180 CSV with UTF-8 BOM (`0xEF 0xBB 0xBF`). |

### 3.6 Admin PIN & Guarded Document Mutations

> **Security rule:** Every mutation on an already-archived Document MUST validate `unlock_token` inside `rust-core` (never rely on UI-only checks). Missing/expired/invalid tokens return `PIN_LOCKED` or `PIN_INVALID`.

| Command | JS Arguments | Return | Notes |
|---|---|---|---|
| `get_admin_pin_status` | `{}` | `AdminPinStatusDto` | Never returns `unlock_token` unless freshly unlocked. |
| `setup_admin_pin` | `{ pin: string }` | `AdminPinStatusDto` | Numeric `4..=12` digits. Fails if already configured; returns initial `unlock_token`. |
| `unlock_admin_pin` | `{ pin: string }` | `AdminPinStatusDto` | Constant-time verify against hash. Fails with `PIN_INVALID` on mismatch. |
| `lock_admin_pin` | `{}` | `AdminPinStatusDto` | Invalidates active `unlock_token` immediately. |
| `change_admin_pin` | `{ currentPin: string, newPin: string }` | `AdminPinStatusDto` | Verifies `currentPin`, re-hashes `newPin`, rotates `unlock_token`. |
| `update_document_metadata` | `{ request: UpdateDocumentMetadataRequest }` | `ArchivedDocumentDto` | Updates `archive-it.db`, entities, tags; moves/renames PDF safely when `move_file_if_renamed !== false`. |
| `edit_document_pages_append` | `{ request: AppendDocumentPagesRequest }` | `ArchivedDocumentDto` | Atomic in-place `lopdf` append (temp file + rename); updates `page_count` & `updated_at`. |
| `edit_document_pages_delete` | `{ request: DeleteDocumentPagesRequest }` | `ArchivedDocumentDto` | Atomic in-place `lopdf` delete; rejects deleting all pages (`INVALID_INPUT`). |
| `edit_document_pages_reorder` | `{ request: ReorderDocumentPagesRequest }` | `ArchivedDocumentDto` | Atomic in-place `lopdf` reorder; validates exact permutation. |
| `delete_document` | `{ documentId: number, unlockToken: string, deleteFile?: boolean \| null }` | `null` | Removes index record and (when `deleteFile !== false`) removes PDF on disk. |

---

## 4. Emitted Events (`app.emit`)

| Event Name | Payload Type | When Emitted |
|---|---|---|
| `station:status_changed` | `StationStateDto` | Server start/stop, mode change, ADB change, Archive root change, PIN state change. |
| `scanner:updated` | `TrustedScannerDto` | Scanner registers, connects/disconnects, switches Wi-Fi/USB, approved/kicked/renamed. |
| `scanner:removed` | `{ scanner_id: string }` | Scanner record deleted. |
| `scan_session:page_received` | `{ session_id: string, page: SessionPageDto, duplicate: boolean }` | New Page committed to staging (only when `duplicate: false`). |
| `scan_session:updated` | `ScanSessionDto` | Page rotated, deleted, reordered, session cleared, or Pages archived. |
| `remote_capture:ack` | `{ request_id: string, scanner_id: string, status: "accepted" \| "busy" \| "declined" \| "error", reason: string \| null }` | Scanner replies to `remote_capture`. |
| `archive:updated` | `{ document_id: number, action: "created" \| "updated" \| "deleted" \| "relinked" \| "removed" }` | Any Archive index/Document mutation. |
| `archive:missing_files_detected` | `MissingFileReportDto` | Missing-file scan finds missing PDFs. |
| `admin_pin:status_changed` | `AdminPinStatusDto` | PIN configured, unlocked, locked, expired, or changed. (Omit `unlock_token` in broadcast events.) |
