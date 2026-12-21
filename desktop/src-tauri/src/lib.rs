pub mod adb;
pub mod archive;
pub mod commands;
pub mod csv_export;
pub mod error;
pub mod network;
pub mod os_actions;
pub mod pdf;
pub mod pin;
pub mod sanitizer;
pub mod state;

use crate::adb::spawn_adb_reverse_loop;
use crate::network::{bind_server, serve_until_shutdown};
use crate::state::{EventSink, StationConfig, StationState, DEFAULT_PORT};
use std::path::PathBuf;
use std::sync::Arc;
use tauri::{AppHandle, Emitter, Manager};
use tokio::sync::watch;

struct TauriEventSink(AppHandle);
impl EventSink for TauriEventSink {
    fn emit(&self, event: &str, payload: serde_json::Value) {
        let _ = self.0.emit(event, payload);
    }
}

fn default_station_data_dir(app: &AppHandle) -> PathBuf {
    app.path()
        .app_local_data_dir()
        .unwrap_or_else(|_| std::env::temp_dir().join("Archive it"))
}

struct ServerShutdown(watch::Sender<bool>);
impl Drop for ServerShutdown {
    fn drop(&mut self) {
        let _ = self.0.send(true);
    }
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    let _ = tracing_subscriber::fmt()
        .with_env_filter(
            tracing_subscriber::EnvFilter::try_from_default_env()
                .unwrap_or_else(|_| "archive_it_lib=info,info".into()),
        )
        .try_init();

    tauri::Builder::default()
        .plugin(tauri_plugin_dialog::init())
        .setup(|app| {
            let data_dir = default_station_data_dir(app.handle());
            let station_state = StationState::open(StationConfig {
                data_dir,
                port: DEFAULT_PORT,
                initial_station_name: Some("Archive it Station".to_string()),
                initial_pairing_token: None,
                initial_archive_root: None,
            })
            .map_err(|e| std::io::Error::other(e.to_string()))?;

            station_state.set_event_sink(Arc::new(TauriEventSink(app.handle().clone())));

            let (shutdown_tx, shutdown_rx) = watch::channel(false);
            app.manage(ServerShutdown(shutdown_tx));

            // Launch local Axum HTTP/WS server + USB ADB reverse manager on Tauri's async runtime.
            let srv_state = station_state.clone();
            let srv_rx = shutdown_rx.clone();
            tauri::async_runtime::spawn(async move {
                match bind_server(srv_state.clone(), DEFAULT_PORT).await {
                    Ok((addr, listener)) => {
                        let adb_state = srv_state.clone();
                        let _adb_handle = spawn_adb_reverse_loop(
                            addr.port(),
                            move |status| adb_state.set_adb_status(status),
                            srv_rx.clone(),
                        );
                        serve_until_shutdown(srv_state, listener, srv_rx).await;
                    }
                    Err(e) => {
                        tracing::error!(error = %e, port = DEFAULT_PORT, "Failed to bind Station server");
                    }
                }
            });

            app.manage(station_state);
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            // 3.1 Station & Pairing
            commands::get_station_state,
            commands::get_qr_pairing_payload,
            commands::regenerate_pairing_token,
            commands::set_station_name,
            commands::set_session_mode,
            commands::trigger_adb_reverse,
            // 3.2 Trusted Scanners
            commands::list_scanners,
            commands::approve_scanner,
            commands::kick_scanner,
            commands::remove_scanner,
            commands::rename_scanner,
            commands::trigger_remote_capture,
            // 3.3 Scan Sessions
            commands::list_scan_sessions,
            commands::get_scan_session,
            commands::get_staged_page_data,
            commands::rotate_session_page,
            commands::delete_session_page,
            commands::reorder_session_pages,
            commands::clear_scan_session,
            // 3.4 Archive Setup & Finalization
            commands::get_archive_info,
            commands::set_archive_root,
            commands::archive_scan_session,
            // 3.5 Archive Search, Autocomplete & Inspection
            commands::search_documents,
            commands::list_entities,
            commands::list_tags,
            commands::get_document,
            commands::get_document_pdf_bytes,
            commands::scan_missing_files,
            commands::relink_document_file,
            commands::remove_missing_document,
            commands::reveal_in_explorer,
            commands::reveal_archive_folder,
            commands::print_document,
            commands::export_archive_csv,
            // 3.6 Admin PIN & Guarded Document Mutations
            commands::get_admin_pin_status,
            commands::setup_admin_pin,
            commands::unlock_admin_pin,
            commands::lock_admin_pin,
            commands::change_admin_pin,
            commands::update_document_metadata,
            commands::edit_document_pages_append,
            commands::edit_document_pages_delete,
            commands::edit_document_pages_reorder,
            commands::delete_document,
        ])
        .run(tauri::generate_context!())
        .expect("error while running Archive it Station");
}
