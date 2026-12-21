//! Live E2E Test Harness Driver for Archive it Station (`archive_it_lib`).
//! Boots the REAL `archive_it_lib` Axum HTTP + WebSocket server on an ephemeral TCP port,
//! alongside a local test-control endpoint (`/ipc/{cmd}` and `/inspect_pdf`) so the Node.js
//! E2E test runner exercises 100% real Rust networking, SQLite, staging, PIN guard, and `lopdf`.

use archive_it_lib::archive::DocumentSearchQuery;
use archive_it_lib::error::AppError;
use archive_it_lib::network::{bind_server, serve_until_shutdown};
use archive_it_lib::state::{
    AppendDocumentPagesRequest, ArchiveDocumentRequest, DeleteDocumentPagesRequest,
    ReorderDocumentPagesRequest, StationConfig, StationState, UpdateDocumentMetadataRequest,
};
use axum::extract::{Path as AxumPath, State};
use axum::routing::post;
use axum::{Json, Router};
use lopdf::{Document, Object};
use serde_json::{json, Value};
use std::net::SocketAddr;
use std::path::PathBuf;
use std::sync::Arc;
use tokio::net::TcpListener;
use tokio::sync::watch;

fn parse_arg(args: &[String], flag: &str) -> Option<String> {
    args.windows(2).find(|w| w[0] == flag).map(|w| w[1].clone())
}

fn ok_json<T: serde::Serialize>(val: T) -> Value {
    json!({
        "ok": true,
        "data": serde_json::to_value(val).unwrap_or(Value::Null)
    })
}

fn err_json(err: AppError) -> Value {
    json!({
        "ok": false,
        "error": {
            "code": err.code(),
            "message": err.to_string()
        }
    })
}

fn str_field(body: &Value, key: &str) -> Result<String, AppError> {
    body.get(key)
        .and_then(Value::as_str)
        .map(ToString::to_string)
        .ok_or_else(|| AppError::InvalidInput(format!("Missing string arg '{key}'")))
}

fn i64_field(body: &Value, key: &str) -> Result<i64, AppError> {
    body.get(key)
        .and_then(Value::as_i64)
        .ok_or_else(|| AppError::InvalidInput(format!("Missing integer arg '{key}'")))
}

fn dispatch_ipc(state: &Arc<StationState>, cmd: &str, body: Value) -> Result<Value, AppError> {
    match cmd {
        "get_station_state" => Ok(ok_json(state.get_station_state()?)),
        "get_qr_pairing_payload" => Ok(ok_json(state.get_qr_pairing_payload()?)),
        "regenerate_pairing_token" => Ok(ok_json(state.regenerate_pairing_token()?)),
        "set_station_name" => Ok(ok_json(state.set_station_name(&str_field(&body, "name")?)?)),
        "set_session_mode" => Ok(ok_json(state.set_session_mode(&str_field(&body, "mode")?)?)),
        "list_scanners" => Ok(ok_json(state.list_scanners()?)),
        "approve_scanner" => Ok(ok_json(
            state.approve_scanner(&str_field(&body, "scannerId")?)?,
        )),
        "kick_scanner" => Ok(ok_json(
            state.kick_scanner(&str_field(&body, "scannerId")?)?,
        )),
        "remove_scanner" => {
            state.remove_scanner(&str_field(&body, "scannerId")?)?;
            Ok(ok_json(Value::Null))
        }
        "rename_scanner" => Ok(ok_json(state.rename_scanner(
            &str_field(&body, "scannerId")?,
            &str_field(&body, "name")?,
        )?)),
        "trigger_remote_capture" => {
            let sid = str_field(&body, "scannerId")?;
            let sess = body.get("sessionId").and_then(Value::as_str);
            Ok(ok_json(state.trigger_remote_capture(&sid, sess)?))
        }
        "list_scan_sessions" => Ok(ok_json(state.list_scan_sessions()?)),
        "get_scan_session" => Ok(ok_json(
            state.get_scan_session(&str_field(&body, "sessionId")?)?,
        )),
        "get_staged_page_data" => Ok(ok_json(
            state.get_staged_page_data(&str_field(&body, "pageId")?)?,
        )),
        "rotate_session_page" => Ok(ok_json(state.rotate_session_page(
            &str_field(&body, "sessionId")?,
            &str_field(&body, "pageId")?,
            i64_field(&body, "rotationDelta")? as i32,
        )?)),
        "delete_session_page" => Ok(ok_json(state.delete_session_page(
            &str_field(&body, "sessionId")?,
            &str_field(&body, "pageId")?,
        )?)),
        "reorder_session_pages" => {
            let ordered: Vec<String> = serde_json::from_value(
                body.get("orderedPageIds").cloned().unwrap_or(Value::Null),
            )
            .map_err(|e| AppError::InvalidInput(e.to_string()))?;
            Ok(ok_json(state.reorder_session_pages(
                &str_field(&body, "sessionId")?,
                &ordered,
            )?))
        }
        "clear_scan_session" => Ok(ok_json(
            state.clear_scan_session(&str_field(&body, "sessionId")?)?,
        )),
        "get_archive_info" => Ok(ok_json(state.get_archive_info()?)),
        "set_archive_root" => Ok(ok_json(
            state.set_archive_root(&str_field(&body, "path")?)?,
        )),
        "archive_scan_session" => {
            let req: ArchiveDocumentRequest =
                serde_json::from_value(body.get("request").cloned().unwrap_or(Value::Null))
                    .map_err(|e| AppError::InvalidInput(e.to_string()))?;
            Ok(ok_json(state.archive_scan_session(&req)?))
        }
        "search_documents" => {
            let q: DocumentSearchQuery =
                serde_json::from_value(body.get("query").cloned().unwrap_or_else(|| json!({})))
                    .map_err(|e| AppError::InvalidInput(e.to_string()))?;
            Ok(ok_json(state.search_documents(&q)?))
        }
        "list_entities" => {
            let q = body.get("query").and_then(Value::as_str);
            let lim = body.get("limit").and_then(Value::as_u64).map(|v| v as usize);
            Ok(ok_json(state.list_entities(q, lim)?))
        }
        "list_tags" => Ok(ok_json(state.list_tags()?)),
        "get_document" => Ok(ok_json(
            state.get_document(i64_field(&body, "documentId")?)?,
        )),
        "get_document_pdf_bytes" => Ok(ok_json(
            state.get_document_pdf_bytes(i64_field(&body, "documentId")?)?,
        )),
        "scan_missing_files" => Ok(ok_json(state.scan_missing_files()?)),
        "relink_document_file" => Ok(ok_json(state.relink_document_file(
            i64_field(&body, "documentId")?,
            &str_field(&body, "newPath")?,
        )?)),
        "remove_missing_document" => {
            state.remove_missing_document(i64_field(&body, "documentId")?)?;
            Ok(ok_json(Value::Null))
        }
        "export_archive_csv" => {
            let q: DocumentSearchQuery =
                serde_json::from_value(body.get("query").cloned().unwrap_or_else(|| json!({})))
                    .map_err(|e| AppError::InvalidInput(e.to_string()))?;
            let out = str_field(&body, "outputPath")?;
            Ok(ok_json(state.export_archive_csv(&q, &out)?))
        }
        "get_admin_pin_status" => Ok(ok_json(state.get_admin_pin_status()?)),
        "setup_admin_pin" => Ok(ok_json(
            state.setup_admin_pin(&str_field(&body, "pin")?)?,
        )),
        "unlock_admin_pin" => Ok(ok_json(
            state.unlock_admin_pin(&str_field(&body, "pin")?)?,
        )),
        "lock_admin_pin" => Ok(ok_json(state.lock_admin_pin()?)),
        "change_admin_pin" => Ok(ok_json(state.change_admin_pin(
            &str_field(&body, "currentPin")?,
            &str_field(&body, "newPin")?,
        )?)),
        "update_document_metadata" => {
            let req: UpdateDocumentMetadataRequest =
                serde_json::from_value(body.get("request").cloned().unwrap_or(Value::Null))
                    .map_err(|e| AppError::InvalidInput(e.to_string()))?;
            Ok(ok_json(state.update_document_metadata(&req)?))
        }
        "edit_document_pages_append" => {
            let req: AppendDocumentPagesRequest =
                serde_json::from_value(body.get("request").cloned().unwrap_or(Value::Null))
                    .map_err(|e| AppError::InvalidInput(e.to_string()))?;
            Ok(ok_json(state.edit_document_pages_append(&req)?))
        }
        "edit_document_pages_delete" => {
            let req: DeleteDocumentPagesRequest =
                serde_json::from_value(body.get("request").cloned().unwrap_or(Value::Null))
                    .map_err(|e| AppError::InvalidInput(e.to_string()))?;
            Ok(ok_json(state.edit_document_pages_delete(&req)?))
        }
        "edit_document_pages_reorder" => {
            let req: ReorderDocumentPagesRequest =
                serde_json::from_value(body.get("request").cloned().unwrap_or(Value::Null))
                    .map_err(|e| AppError::InvalidInput(e.to_string()))?;
            Ok(ok_json(state.edit_document_pages_reorder(&req)?))
        }
        "delete_document" => {
            let doc_id = i64_field(&body, "documentId")?;
            let tok = str_field(&body, "unlockToken")?;
            let del = body.get("deleteFile").and_then(Value::as_bool).unwrap_or(true);
            state.delete_document(doc_id, &tok, del)?;
            Ok(ok_json(Value::Null))
        }
        other => Err(AppError::InvalidInput(format!("Unknown IPC command: {other}"))),
    }
}

async fn ipc_handler(
    State(state): State<Arc<StationState>>,
    AxumPath(cmd): AxumPath<String>,
    Json(body): Json<Value>,
) -> Json<Value> {
    let res = tokio::task::spawn_blocking(move || match dispatch_ipc(&state, &cmd, body) {
        Ok(v) => v,
        Err(e) => err_json(e),
    })
    .await
    .unwrap_or_else(|e| json!({ "ok": false, "error": { "code": "INTERNAL", "message": e.to_string() } }));
    Json(res)
}

fn obj_as_f64(o: &Object) -> f64 {
    match o {
        Object::Integer(i) => *i as f64,
        Object::Real(f) => f64::from(*f),
        _ => 0.0,
    }
}

async fn inspect_pdf_handler(Json(body): Json<Value>) -> Json<Value> {
    let Some(pdf_path) = body.get("path").and_then(Value::as_str) else {
        return Json(json!({ "ok": false, "error": "Missing path" }));
    };

    let doc = match Document::load(pdf_path) {
        Ok(d) => d,
        Err(e) => return Json(json!({ "ok": false, "error": format!("lopdf load error: {e}") })),
    };

    let pages = doc.get_pages();
    let mut dims: Vec<(i64, i64)> = Vec::with_capacity(pages.len());

    for (_, page_id) in &pages {
        let Ok(page_dict) = doc.get_dictionary(*page_id) else {
            return Json(json!({ "ok": false, "error": "Invalid Page dictionary" }));
        };

        // Extract embedded XObject Image pixel dimensions if present; fall back to MediaBox points.
        let mut found_px: Option<(i64, i64)> = None;
        if let Ok(res_dict) = page_dict.get(b"Resources").and_then(|o| match o {
            Object::Reference(id) => doc.get_dictionary(*id),
            Object::Dictionary(d) => Ok(d),
            _ => Err(lopdf::Error::Type),
        }) {
            if let Ok(xobjs) = res_dict.get(b"XObject").and_then(|o| match o {
                Object::Reference(id) => doc.get_dictionary(*id),
                Object::Dictionary(d) => Ok(d),
                _ => Err(lopdf::Error::Type),
            }) {
                for (_, val) in xobjs.iter() {
                    let stream_opt = match val {
                        Object::Reference(id) => doc.get_object(*id).and_then(Object::as_stream).ok(),
                        Object::Stream(s) => Some(s),
                        _ => None,
                    };
                    if let Some(s) = stream_opt {
                        let w = s.dict.get(b"Width").and_then(Object::as_i64).unwrap_or(0);
                        let h = s.dict.get(b"Height").and_then(Object::as_i64).unwrap_or(0);
                        if w > 0 && h > 0 && !s.content.is_empty() {
                            found_px = Some((w, h));
                            break;
                        }
                    }
                }
            }
        }

        if let Some(px) = found_px {
            dims.push(px);
        } else if let Ok(mb) = page_dict.get(b"MediaBox").and_then(Object::as_array) {
            if mb.len() == 4 {
                let w = (obj_as_f64(&mb[2]) - obj_as_f64(&mb[0])).round() as i64;
                let h = (obj_as_f64(&mb[3]) - obj_as_f64(&mb[1])).round() as i64;
                dims.push((w, h));
            } else {
                dims.push((0, 0));
            }
        } else {
            dims.push((0, 0));
        }
    }

    Json(json!({
        "ok": true,
        "data": {
            "page_count": pages.len(),
            "page_dimensions": dims,
        }
    }))
}

#[tokio::main]
async fn main() {
    let args: Vec<String> = std::env::args().collect();
    let data_dir = parse_arg(&args, "--data-dir")
        .map(PathBuf::from)
        .unwrap_or_else(|| std::env::temp_dir().join("archive-it-e2e-driver"));

    let state = StationState::open(StationConfig {
        data_dir,
        port: 0,
        initial_station_name: Some("Archive it E2E".to_string()),
        initial_pairing_token: None,
        initial_archive_root: None,
    })
    .expect("Failed to open StationState");

    let (station_addr, station_listener) = bind_server(state.clone(), 0)
        .await
        .expect("Failed to bind Station server");

    let ipc_listener = TcpListener::bind(SocketAddr::from(([127, 0, 0, 1], 0)))
        .await
        .expect("Failed to bind IPC driver server");
    let ipc_addr = ipc_listener.local_addr().expect("ipc local_addr");

    let (shutdown_tx, shutdown_rx) = watch::channel(false);

    let srv_state = state.clone();
    tokio::spawn(async move {
        serve_until_shutdown(srv_state, station_listener, shutdown_rx).await;
    });

    let ipc_router = Router::new()
        .route("/ipc/{cmd}", post(ipc_handler))
        .route("/inspect_pdf", post(inspect_pdf_handler))
        .with_state(state);

    tokio::spawn(async move {
        let _ = axum::serve(ipc_listener, ipc_router).await;
    });

    println!(
        "{}",
        json!({
            "station_url": format!("http://127.0.0.1:{}", station_addr.port()),
            "ipc_url": format!("http://127.0.0.1:{}", ipc_addr.port()),
        })
    );

    let _ = tokio::signal::ctrl_c().await;
    let _ = shutdown_tx.send(true);
}
