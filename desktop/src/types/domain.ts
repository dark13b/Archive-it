export type Locale = 'ar' | 'en' | 'tr' | 'hi' | 'zh' | 'de' | 'es' | 'fr';

export type Direction = 'وارد' | 'صادر' | 'داخلي';

export type SessionMode = 'individual' | 'shared';

export type Transport = 'wifi' | 'usb';

export type ScannerStatus = 'pending' | 'approved' | 'rejected' | 'kicked';

export type CompressionPreset = 'high' | 'balanced' | 'small';

export type Rotation = 0 | 90 | 180 | 270;

export type AppScreen = 'scan-session' | 'archive' | 'document-viewer';

export type IpcErrorCode =
  | 'INVALID_INPUT'
  | 'NOT_FOUND'
  | 'CAPACITY_FULL'
  | 'SCANNER_OFFLINE'
  | 'ARCHIVE_NOT_SET'
  | 'FILE_EXISTS'
  | 'FILE_MISSING'
  | 'PATH_TRAVERSAL'
  | 'PIN_NOT_CONFIGURED'
  | 'PIN_LOCKED'
  | 'PIN_INVALID'
  | 'PDF_ERROR'
  | 'IO_ERROR'
  | 'DB_ERROR'
  | 'ADB_ERROR';

export interface IpcError {
  code: IpcErrorCode;
  message: string;
}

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
  max_scanners: number;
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
  last_seen_at: string | null;
  approved_at: string | null;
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
  mime_type: 'image/jpeg' | 'image/png';
  byte_size: number;
  received_at: string;
}

export interface ScanSessionDto {
  session_id: string;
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
  document_date: string;
  direction: Direction;
  sender_entity: string;
  recipient_entity: string;
  tags: string[];
  notes: string;
  relative_path: string;
  file_exists: boolean;
  page_count: number;
  archived_by_scanner_id: string;
  archived_by_scanner_name: string;
  created_at: string;
  updated_at: string;
}

export interface DocumentSearchQuery {
  text?: string | null;
  ref_number?: string | null;
  subject?: string | null;
  date_from?: string | null;
  date_to?: string | null;
  direction?: Direction | null;
  entity?: string | null;
  tags?: string[] | null;
  scanner_id?: string | null;
  missing_only?: boolean | null;
  limit?: number | null;
  offset?: number | null;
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
  unlock_token: string | null;
  unlocked_until: string | null;
}

export interface ArchiveDocumentRequest {
  session_id: string;
  ordered_page_ids?: string[] | null;
  ref_number: string;
  subject: string;
  document_date: string;
  direction: Direction;
  sender_entity: string;
  recipient_entity: string;
  tags: string[];
  notes: string;
  compression_preset: CompressionPreset;
  export_images: boolean;
  archived_by_scanner_id?: string | null;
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
  move_file_if_renamed?: boolean | null;
}

export interface AppendDocumentPagesRequest {
  document_id: number;
  unlock_token: string;
  source_session_page_ids?: string[] | null;
  source_file_paths?: string[] | null;
  compression_preset?: CompressionPreset | null;
}

export interface DeleteDocumentPagesRequest {
  document_id: number;
  unlock_token: string;
  page_indices: number[];
}

export interface ReorderDocumentPagesRequest {
  document_id: number;
  unlock_token: string;
  ordered_page_indices: number[];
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

export interface PageReceivedEvent {
  session_id: string;
  page: SessionPageDto;
  duplicate: boolean;
}

export interface RemoteCaptureAckEvent {
  request_id: string;
  scanner_id: string;
  status: 'accepted' | 'busy' | 'declined' | 'error';
  reason: string | null;
}

export interface ArchiveUpdatedEvent {
  document_id: number;
  action: 'created' | 'updated' | 'deleted' | 'relinked' | 'removed';
}

export interface ToastMessage {
  id: string;
  tone: 'info' | 'success' | 'warning' | 'danger';
  text: string;
}
