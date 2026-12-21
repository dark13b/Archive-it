use crate::adb::{sync_adb_reverse, AdbStatusDto};
use crate::archive::{
    ArchiveInfoDto, ArchivedDocumentDto, DocumentSearchQuery, DocumentSearchResultDto, EntityDto,
    MissingFileReportDto, TagDto,
};
use crate::error::AppResult;
use crate::pin::AdminPinStatusDto;
use crate::state::{
    AppendDocumentPagesRequest, ArchiveDocumentRequest, BinaryPayloadDto, CsvExportResultDto,
    DeleteDocumentPagesRequest, QrPairingPayload, RemoteCaptureResultDto,
    ReorderDocumentPagesRequest, ScanSessionDto, StationState, StationStateDto,
    TrustedScannerDto, UpdateDocumentMetadataRequest,
};
use std::sync::Arc;
use tauri::State;

type SharedState<'a> = State<'a, Arc<StationState>>;

// 3.1 Station & Pairing
#[tauri::command]
pub fn get_station_state(state: SharedState<'_>) -> AppResult<StationStateDto> {
    state.get_station_state()
}

#[tauri::command]
pub fn get_qr_pairing_payload(state: SharedState<'_>) -> AppResult<QrPairingPayload> {
    state.get_qr_pairing_payload()
}

#[tauri::command]
pub fn regenerate_pairing_token(state: SharedState<'_>) -> AppResult<QrPairingPayload> {
    state.regenerate_pairing_token()
}

#[tauri::command]
pub fn set_station_name(state: SharedState<'_>, name: String) -> AppResult<StationStateDto> {
    state.set_station_name(&name)
}

#[tauri::command]
pub fn set_session_mode(state: SharedState<'_>, mode: String) -> AppResult<StationStateDto> {
    state.set_session_mode(&mode)
}

#[tauri::command]
pub async fn trigger_adb_reverse(state: SharedState<'_>) -> AppResult<AdbStatusDto> {
    let port = state.port();
    let status = tokio::task::spawn_blocking(move || sync_adb_reverse(port))
        .await
        .map_err(|e| crate::error::AppError::Adb(e.to_string()))?;
    state.set_adb_status(status.clone());
    Ok(status)
}

// 3.2 Trusted Scanners
#[tauri::command]
pub fn list_scanners(state: SharedState<'_>) -> AppResult<Vec<TrustedScannerDto>> {
    state.list_scanners()
}

#[tauri::command]
pub fn approve_scanner(state: SharedState<'_>, scanner_id: String) -> AppResult<TrustedScannerDto> {
    state.approve_scanner(&scanner_id)
}

#[tauri::command]
pub fn kick_scanner(state: SharedState<'_>, scanner_id: String) -> AppResult<TrustedScannerDto> {
    state.kick_scanner(&scanner_id)
}

#[tauri::command]
pub fn remove_scanner(state: SharedState<'_>, scanner_id: String) -> AppResult<()> {
    state.remove_scanner(&scanner_id)
}

#[tauri::command]
pub fn rename_scanner(
    state: SharedState<'_>,
    scanner_id: String,
    name: String,
) -> AppResult<TrustedScannerDto> {
    state.rename_scanner(&scanner_id, &name)
}

#[tauri::command]
pub fn trigger_remote_capture(
    state: SharedState<'_>,
    scanner_id: String,
    session_id: Option<String>,
) -> AppResult<RemoteCaptureResultDto> {
    state.trigger_remote_capture(&scanner_id, session_id.as_deref())
}

// 3.3 Scan Sessions & Staged Pages
#[tauri::command]
pub fn list_scan_sessions(state: SharedState<'_>) -> AppResult<Vec<ScanSessionDto>> {
    state.list_scan_sessions()
}

#[tauri::command]
pub fn get_scan_session(state: SharedState<'_>, session_id: String) -> AppResult<ScanSessionDto> {
    state.get_scan_session(&session_id)
}

#[tauri::command]
pub fn get_staged_page_data(state: SharedState<'_>, page_id: String) -> AppResult<BinaryPayloadDto> {
    state.get_staged_page_data(&page_id)
}

#[tauri::command]
pub fn rotate_session_page(
    state: SharedState<'_>,
    session_id: String,
    page_id: String,
    rotation_delta: i32,
) -> AppResult<ScanSessionDto> {
    state.rotate_session_page(&session_id, &page_id, rotation_delta)
}

#[tauri::command]
pub fn delete_session_page(
    state: SharedState<'_>,
    session_id: String,
    page_id: String,
) -> AppResult<ScanSessionDto> {
    state.delete_session_page(&session_id, &page_id)
}

#[tauri::command]
pub fn reorder_session_pages(
    state: SharedState<'_>,
    session_id: String,
    ordered_page_ids: Vec<String>,
) -> AppResult<ScanSessionDto> {
    state.reorder_session_pages(&session_id, &ordered_page_ids)
}

#[tauri::command]
pub fn clear_scan_session(state: SharedState<'_>, session_id: String) -> AppResult<ScanSessionDto> {
    state.clear_scan_session(&session_id)
}

// 3.4 Archive Setup & Finalization
#[tauri::command]
pub fn get_archive_info(state: SharedState<'_>) -> AppResult<ArchiveInfoDto> {
    state.get_archive_info()
}

#[tauri::command]
pub fn set_archive_root(state: SharedState<'_>, path: String) -> AppResult<ArchiveInfoDto> {
    state.set_archive_root(&path)
}

#[tauri::command]
pub fn archive_scan_session(
    state: SharedState<'_>,
    request: ArchiveDocumentRequest,
) -> AppResult<ArchivedDocumentDto> {
    state.archive_scan_session(&request)
}

// 3.5 Archive Search, Autocomplete & Inspection
#[tauri::command]
pub fn search_documents(
    state: SharedState<'_>,
    query: DocumentSearchQuery,
) -> AppResult<DocumentSearchResultDto> {
    state.search_documents(&query)
}

#[tauri::command]
pub fn list_entities(
    state: SharedState<'_>,
    query: Option<String>,
    limit: Option<usize>,
) -> AppResult<Vec<EntityDto>> {
    state.list_entities(query.as_deref(), limit)
}

#[tauri::command]
pub fn list_tags(state: SharedState<'_>) -> AppResult<Vec<TagDto>> {
    state.list_tags()
}

#[tauri::command]
pub fn get_document(state: SharedState<'_>, document_id: i64) -> AppResult<ArchivedDocumentDto> {
    state.get_document(document_id)
}

#[tauri::command]
pub fn get_document_pdf_bytes(
    state: SharedState<'_>,
    document_id: i64,
) -> AppResult<BinaryPayloadDto> {
    state.get_document_pdf_bytes(document_id)
}

#[tauri::command]
pub fn scan_missing_files(state: SharedState<'_>) -> AppResult<MissingFileReportDto> {
    state.scan_missing_files()
}

#[tauri::command]
pub fn relink_document_file(
    state: SharedState<'_>,
    document_id: i64,
    new_path: String,
) -> AppResult<ArchivedDocumentDto> {
    state.relink_document_file(document_id, &new_path)
}

#[tauri::command]
pub fn remove_missing_document(state: SharedState<'_>, document_id: i64) -> AppResult<()> {
    state.remove_missing_document(document_id)
}

#[tauri::command]
pub fn reveal_in_explorer(state: SharedState<'_>, document_id: i64) -> AppResult<()> {
    state.reveal_in_explorer(document_id)
}

#[tauri::command]
pub fn reveal_archive_folder(state: SharedState<'_>) -> AppResult<()> {
    state.reveal_archive_folder()
}

#[tauri::command]
pub fn print_document(state: SharedState<'_>, document_id: i64) -> AppResult<()> {
    state.print_document(document_id)
}

#[tauri::command]
pub fn export_archive_csv(
    state: SharedState<'_>,
    query: DocumentSearchQuery,
    output_path: String,
    #[allow(unused_variables)] locale: String,
) -> AppResult<CsvExportResultDto> {
    state.export_archive_csv(&query, &output_path)
}

// 3.6 Admin PIN & Guarded Document Mutations
#[tauri::command]
pub fn get_admin_pin_status(state: SharedState<'_>) -> AppResult<AdminPinStatusDto> {
    state.get_admin_pin_status()
}

#[tauri::command]
pub fn setup_admin_pin(state: SharedState<'_>, pin: String) -> AppResult<AdminPinStatusDto> {
    state.setup_admin_pin(&pin)
}

#[tauri::command]
pub fn unlock_admin_pin(state: SharedState<'_>, pin: String) -> AppResult<AdminPinStatusDto> {
    state.unlock_admin_pin(&pin)
}

#[tauri::command]
pub fn lock_admin_pin(state: SharedState<'_>) -> AppResult<AdminPinStatusDto> {
    state.lock_admin_pin()
}

#[tauri::command]
pub fn change_admin_pin(
    state: SharedState<'_>,
    current_pin: String,
    new_pin: String,
) -> AppResult<AdminPinStatusDto> {
    state.change_admin_pin(&current_pin, &new_pin)
}

#[tauri::command]
pub fn update_document_metadata(
    state: SharedState<'_>,
    request: UpdateDocumentMetadataRequest,
) -> AppResult<ArchivedDocumentDto> {
    state.update_document_metadata(&request)
}

#[tauri::command]
pub fn edit_document_pages_append(
    state: SharedState<'_>,
    request: AppendDocumentPagesRequest,
) -> AppResult<ArchivedDocumentDto> {
    state.edit_document_pages_append(&request)
}

#[tauri::command]
pub fn edit_document_pages_delete(
    state: SharedState<'_>,
    request: DeleteDocumentPagesRequest,
) -> AppResult<ArchivedDocumentDto> {
    state.edit_document_pages_delete(&request)
}

#[tauri::command]
pub fn edit_document_pages_reorder(
    state: SharedState<'_>,
    request: ReorderDocumentPagesRequest,
) -> AppResult<ArchivedDocumentDto> {
    state.edit_document_pages_reorder(&request)
}

#[tauri::command]
pub fn delete_document(
    state: SharedState<'_>,
    document_id: i64,
    unlock_token: String,
    delete_file: Option<bool>,
) -> AppResult<()> {
    state.delete_document(document_id, &unlock_token, delete_file.unwrap_or(true))
}
