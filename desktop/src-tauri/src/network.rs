use crate::error::http_page_error;
use crate::pdf::normalize_rotation;
use crate::state::{RegisterOutcome, StationState, WsOutbound};
use axum::body::Body;
use axum::extract::ws::{CloseFrame, Message, WebSocket, WebSocketUpgrade};
use axum::extract::{DefaultBodyLimit, State};
use axum::http::{header, HeaderMap, StatusCode};
use axum::response::{IntoResponse, Response};
use axum::routing::{get, post};
use axum::{Json, Router};
use futures_util::{SinkExt, StreamExt};
use serde::Deserialize;
use std::net::SocketAddr;
use std::sync::Arc;
use std::time::Duration;
use tokio::net::TcpListener;
use tokio::sync::{mpsc, watch};
use tower_http::cors::CorsLayer;
use tracing::{info, warn};
use uuid::Uuid;

/// Maximum binary Page upload body size per `protocol/spec.md` §6 (25 MiB).
pub const MAX_PAGE_UPLOAD_BYTES: usize = 26_214_400;

/// Build the Axum Router for the Archive it Station local HTTP + WebSocket server.
pub fn build_router(state: Arc<StationState>) -> Router {
    Router::new()
        .route("/api/v1/health", get(health_handler))
        .route("/ws", get(ws_handler))
        .route("/api/v1/pages", post(upload_page_handler))
        .layer(DefaultBodyLimit::disable())
        .layer(CorsLayer::permissive())
        .with_state(state)
}

/// Bind `0.0.0.0:<port>` (pass `port = 0` for ephemeral test port) and return the bound address + server future.
pub async fn bind_server(
    state: Arc<StationState>,
    port: u16,
) -> std::io::Result<(SocketAddr, TcpListener)> {
    let addr = SocketAddr::from(([0, 0, 0, 0], port));
    let listener = TcpListener::bind(addr).await?;
    let local_addr = listener.local_addr()?;
    state.set_server_running(true, local_addr.port());
    info!(port = local_addr.port(), "Archive it Station HTTP/WS server bound");
    Ok((local_addr, listener))
}

/// Run the bound Axum server until `shutdown` signals `true`.
pub async fn serve_until_shutdown(
    state: Arc<StationState>,
    listener: TcpListener,
    mut shutdown: watch::Receiver<bool>,
) {
    let app = build_router(state.clone());
    let server = axum::serve(listener, app).with_graceful_shutdown(async move {
        while !*shutdown.borrow() {
            if shutdown.changed().await.is_err() {
                break;
            }
        }
    });
    if let Err(e) = server.await {
        warn!(error = %e, "Archive it Station server stopped with error");
    }
    state.set_server_running(false, state.port());
}

/// Unauthenticated `GET /api/v1/health` matching `protocol/spec.md` §4 (plus `version`).
async fn health_handler(State(state): State<Arc<StationState>>) -> Json<serde_json::Value> {
    Json(serde_json::json!({
        "ok": true,
        "protocol_version": 1,
        "version": env!("CARGO_PKG_VERSION"),
        "station_name": state.station_name(),
        "port": state.port(),
        "session_mode": state.session_mode(),
        "approved_scanners": state.approved_count(),
        "max_scanners": crate::state::MAX_APPROVED_SCANNERS
    }))
}

#[derive(Debug, Deserialize)]
#[serde(tag = "type", rename_all = "snake_case")]
enum ScannerWsMessage {
    Register {
        scanner_id: String,
        scanner_name: String,
        pairing_token: String,
        transport: String,
    },
    Heartbeat {
        ts: i64,
    },
    RemoteCaptureAck {
        request_id: String,
        status: String,
        #[serde(default)]
        reason: Option<String>,
    },
}

async fn ws_handler(
    ws: WebSocketUpgrade,
    State(state): State<Arc<StationState>>,
) -> impl IntoResponse {
    ws.on_upgrade(move |socket| handle_ws_connection(socket, state))
}

async fn handle_ws_connection(socket: WebSocket, state: Arc<StationState>) {
    let (mut ws_tx, mut ws_rx) = socket.split();
    let (out_tx, mut out_rx) = mpsc::unbounded_channel::<WsOutbound>();

    // Pump outbound channel -> WebSocket sink.
    let writer = tokio::spawn(async move {
        while let Some(item) = out_rx.recv().await {
            match item {
                WsOutbound::Text(txt) => {
                    if ws_tx.send(Message::Text(txt.into())).await.is_err() {
                        break;
                    }
                }
                WsOutbound::Close { code, reason } => {
                    let _ = ws_tx
                        .send(Message::Close(Some(CloseFrame {
                            code,
                            reason: reason.into(),
                        })))
                        .await;
                    break;
                }
            }
        }
    });

    // Step 1: Must receive `register` within 10 seconds.
    let first_msg = tokio::time::timeout(Duration::from_secs(10), ws_rx.next()).await;
    let first_text = match first_msg {
        Ok(Some(Ok(Message::Text(t)))) => t.to_string(),
        Err(_) => {
            let _ = out_tx.send(WsOutbound::Close {
                code: 4000,
                reason: "registration_timeout".to_string(),
            });
            let _ = writer.await;
            return;
        }
        _ => {
            let _ = out_tx.send(WsOutbound::Close {
                code: 4005,
                reason: "protocol_error".to_string(),
            });
            let _ = writer.await;
            return;
        }
    };

    let (scanner_id, scanner_name, pairing_token, transport) =
        match serde_json::from_str::<ScannerWsMessage>(&first_text) {
            Ok(ScannerWsMessage::Register {
                scanner_id,
                scanner_name,
                pairing_token,
                transport,
            }) => (scanner_id, scanner_name, pairing_token, transport),
            _ => {
                let err = serde_json::json!({
                    "type": "error",
                    "code": "PROTOCOL_ERROR",
                    "message": "Expected register as first message."
                });
                let _ = out_tx.send(WsOutbound::Text(err.to_string()));
                let _ = out_tx.send(WsOutbound::Close {
                    code: 4005,
                    reason: "protocol_error".to_string(),
                });
                let _ = writer.await;
                return;
            }
        };

    let scanner_id = scanner_id.trim().to_ascii_lowercase();
    let parsed_scanner_uuid = Uuid::parse_str(&scanner_id).ok();
    if parsed_scanner_uuid.map(|u| u.get_version_num()) != Some(4) {
        let err = serde_json::json!({
            "type": "error",
            "code": "PROTOCOL_ERROR",
            "message": "scanner_id must be a valid UUIDv4."
        });
        let _ = out_tx.send(WsOutbound::Text(err.to_string()));
        let _ = out_tx.send(WsOutbound::Close {
            code: 4005,
            reason: "invalid_scanner_id".to_string(),
        });
        let _ = writer.await;
        return;
    }

    let trimmed_name = scanner_name.trim();
    let name_len = trimmed_name.chars().count();
    if name_len == 0 || name_len > 64 {
        let err = serde_json::json!({
            "type": "error",
            "code": "PROTOCOL_ERROR",
            "message": "scanner_name must be 1 to 64 characters."
        });
        let _ = out_tx.send(WsOutbound::Text(err.to_string()));
        let _ = out_tx.send(WsOutbound::Close {
            code: 4005,
            reason: "invalid_scanner_name".to_string(),
        });
        let _ = writer.await;
        return;
    }

    if transport != "wifi" && transport != "usb" {
        let err = serde_json::json!({
            "type": "error",
            "code": "PROTOCOL_ERROR",
            "message": "transport must be 'wifi' or 'usb'."
        });
        let _ = out_tx.send(WsOutbound::Text(err.to_string()));
        let _ = out_tx.send(WsOutbound::Close {
            code: 4005,
            reason: "invalid_transport".to_string(),
        });
        let _ = writer.await;
        return;
    }

    let conn_id = Uuid::new_v4();
    let outcome = match state.register_scanner_ws(
        &scanner_id,
        &scanner_name,
        &pairing_token,
        &transport,
        conn_id,
        out_tx.clone(),
    ) {
        Ok(o) => o,
        Err(e) => {
            warn!(error = %e, "register_scanner_ws failed");
            let _ = out_tx.send(WsOutbound::Close {
                code: 4005,
                reason: "internal_error".to_string(),
            });
            let _ = writer.await;
            return;
        }
    };

    match outcome {
        RegisterOutcome::Approved {
            session_mode,
            station_name,
            superseded,
        } => {
            let reply = serde_json::json!({
                "type": "registration_result",
                "status": "approved",
                "scanner_id": scanner_id,
                "session_mode": session_mode,
                "station_name": station_name,
                "reason": serde_json::Value::Null
            });
            let _ = out_tx.send(WsOutbound::Text(reply.to_string()));
            if let Some(old_tx) = superseded {
                let _ = old_tx.send(WsOutbound::Close {
                    code: 1000,
                    reason: "replaced_by_new_connection".to_string(),
                });
            }
        }
        RegisterOutcome::Pending {
            session_mode,
            station_name,
        } => {
            let reply = serde_json::json!({
                "type": "registration_result",
                "status": "pending",
                "scanner_id": scanner_id,
                "session_mode": session_mode,
                "station_name": station_name,
                "reason": serde_json::Value::Null
            });
            let _ = out_tx.send(WsOutbound::Text(reply.to_string()));
        }
        RegisterOutcome::Rejected {
            session_mode,
            station_name,
            reason,
        } => {
            let reply = serde_json::json!({
                "type": "registration_result",
                "status": "rejected",
                "scanner_id": scanner_id,
                "session_mode": session_mode,
                "station_name": station_name,
                "reason": reason
            });
            let _ = out_tx.send(WsOutbound::Text(reply.to_string()));
            let code = if reason == "invalid_pairing_token" {
                4001
            } else {
                4002
            };
            let _ = out_tx.send(WsOutbound::Close {
                code,
                reason: reason.to_string(),
            });
            let _ = writer.await;
            return;
        }
        RegisterOutcome::Kicked {
            session_mode,
            station_name,
            reason,
        } => {
            let reply = serde_json::json!({
                "type": "registration_result",
                "status": "kicked",
                "scanner_id": scanner_id,
                "session_mode": session_mode,
                "station_name": station_name,
                "reason": reason
            });
            let _ = out_tx.send(WsOutbound::Text(reply.to_string()));
            let _ = out_tx.send(WsOutbound::Close {
                code: 4003,
                reason: reason.to_string(),
            });
            let _ = writer.await;
            return;
        }
        RegisterOutcome::CapacityFull {
            session_mode,
            station_name,
            reason,
        } => {
            let reply = serde_json::json!({
                "type": "registration_result",
                "status": "capacity_full",
                "scanner_id": scanner_id,
                "session_mode": session_mode,
                "station_name": station_name,
                "reason": reason
            });
            let _ = out_tx.send(WsOutbound::Text(reply.to_string()));
            let _ = out_tx.send(WsOutbound::Close {
                code: 4004,
                reason: reason.to_string(),
            });
            let _ = writer.await;
            return;
        }
    }

    // Step 2: Message loop with 30 s heartbeat timeout.
    loop {
        match tokio::time::timeout(Duration::from_secs(30), ws_rx.next()).await {
            Ok(Some(Ok(Message::Text(text)))) => {
                match serde_json::from_str::<ScannerWsMessage>(text.as_str()) {
                    Ok(ScannerWsMessage::Heartbeat { ts }) => {
                        if ts < 0 {
                            let err = serde_json::json!({
                                "type": "error",
                                "code": "PROTOCOL_ERROR",
                                "message": "heartbeat ts must be >= 0."
                            });
                            let _ = out_tx.send(WsOutbound::Text(err.to_string()));
                            continue;
                        }
                        state.touch_scanner_heartbeat(&scanner_id);
                        let ack = serde_json::json!({
                            "type": "heartbeat_ack",
                            "ts": ts
                        });
                        if out_tx.send(WsOutbound::Text(ack.to_string())).is_err() {
                            break;
                        }
                    }
                    Ok(ScannerWsMessage::RemoteCaptureAck {
                        request_id,
                        status,
                        reason,
                    }) => {
                        let valid_req = Uuid::parse_str(request_id.trim())
                            .ok()
                            .map(|u| u.get_version_num())
                            == Some(4);
                        let valid_status =
                            matches!(status.as_str(), "accepted" | "busy" | "declined" | "error");
                        if !valid_req || !valid_status {
                            let err = serde_json::json!({
                                "type": "error",
                                "code": "PROTOCOL_ERROR",
                                "message": "Invalid remote_capture_ack request_id or status."
                            });
                            let _ = out_tx.send(WsOutbound::Text(err.to_string()));
                            continue;
                        }
                        state.touch_scanner_heartbeat(&scanner_id);
                        state.emit_event(
                            "remote_capture:ack",
                            &serde_json::json!({
                                "request_id": request_id,
                                "scanner_id": scanner_id,
                                "status": status,
                                "reason": reason
                            }),
                        );
                    }
                    Ok(ScannerWsMessage::Register { .. }) => {
                        let err = serde_json::json!({
                            "type": "error",
                            "code": "PROTOCOL_ERROR",
                            "message": "Duplicate register frame."
                        });
                        let _ = out_tx.send(WsOutbound::Text(err.to_string()));
                    }
                    Err(_) => {
                        let err = serde_json::json!({
                            "type": "error",
                            "code": "PROTOCOL_ERROR",
                            "message": "Malformed WebSocket message."
                        });
                        let _ = out_tx.send(WsOutbound::Text(err.to_string()));
                    }
                }
            }
            Ok(Some(Ok(Message::Ping(_)))) | Ok(Some(Ok(Message::Pong(_)))) => {
                state.touch_scanner_heartbeat(&scanner_id);
            }
            Ok(Some(Ok(Message::Close(_)))) | Ok(None) | Ok(Some(Err(_))) => break,
            Ok(Some(Ok(Message::Binary(_)))) => {
                let err = serde_json::json!({
                    "type": "error",
                    "code": "PROTOCOL_ERROR",
                    "message": "Text JSON frames only on /ws."
                });
                let _ = out_tx.send(WsOutbound::Text(err.to_string()));
            }
            Err(_) => {
                // 30 s heartbeat timeout.
                let _ = out_tx.send(WsOutbound::Close {
                    code: 1000,
                    reason: "heartbeat_timeout".to_string(),
                });
                break;
            }
        }
    }

    state.disconnect_scanner_ws(&scanner_id, conn_id);
    drop(out_tx);
    let _ = writer.await;
}

/// Raw binary `POST /api/v1/pages` strictly matching `protocol/spec.md` §6 validation order.
async fn upload_page_handler(
    State(state): State<Arc<StationState>>,
    headers: HeaderMap,
    raw_body: Body,
) -> Response {
    // 1. Required headers: X-Scanner-Id, X-Page-Id, optional X-Rotation.
    let scanner_id = match header_str(&headers, "x-scanner-id") {
        Some(v) => v.to_ascii_lowercase(),
        None => return http_page_error(StatusCode::BAD_REQUEST, "INVALID_HEADER", "Missing X-Scanner-Id"),
    };
    if Uuid::parse_str(&scanner_id).is_err() {
        return http_page_error(StatusCode::BAD_REQUEST, "INVALID_HEADER", "Invalid X-Scanner-Id UUID");
    }

    let page_id = match header_str(&headers, "x-page-id") {
        Some(v) => v.to_ascii_lowercase(),
        None => return http_page_error(StatusCode::BAD_REQUEST, "INVALID_HEADER", "Missing X-Page-Id"),
    };
    if Uuid::parse_str(&page_id).is_err() {
        return http_page_error(StatusCode::BAD_REQUEST, "INVALID_HEADER", "Invalid X-Page-Id UUID");
    }

    let rotation: u16 = match header_str(&headers, "x-rotation") {
        Some(v) => match v.parse::<i32>().ok().and_then(|r| normalize_rotation(r).ok()) {
            Some(r) => r,
            None => {
                return http_page_error(
                    StatusCode::BAD_REQUEST,
                    "INVALID_HEADER",
                    "X-Rotation must be 0, 90, 180, or 270",
                );
            }
        },
        None => 0,
    };

    // 2. X-Pairing-Token check -> 401.
    let pairing_token = header_str(&headers, "x-pairing-token").unwrap_or_default();
    if !state.verify_pairing_token(&pairing_token) {
        return http_page_error(
            StatusCode::UNAUTHORIZED,
            "INVALID_PAIRING_TOKEN",
            "Missing or invalid X-Pairing-Token.",
        );
    }

    // 3..5. Scanner approval status check -> 403.
    match state.get_scanner_status_raw(&scanner_id) {
        Ok(Some(ref st)) if st == "approved" => {}
        Ok(Some(ref st)) if st == "kicked" => {
            return http_page_error(
                StatusCode::FORBIDDEN,
                "SCANNER_KICKED",
                "Scanner access has been revoked by the Station.",
            );
        }
        Ok(Some(ref st)) if st == "rejected" => {
            return http_page_error(
                StatusCode::FORBIDDEN,
                "SCANNER_REJECTED",
                "Scanner pairing request was rejected.",
            );
        }
        Ok(_) => {
            return http_page_error(
                StatusCode::FORBIDDEN,
                "SCANNER_NOT_APPROVED",
                "Scanner is not approved by the Station.",
            );
        }
        Err(e) => {
            return http_page_error(
                StatusCode::INTERNAL_SERVER_ERROR,
                "STORAGE_ERROR",
                e.to_string(),
            );
        }
    }

    // 6. Content-Type -> 415.
    let content_type = header_str(&headers, "content-type")
        .unwrap_or_default()
        .split(';')
        .next()
        .unwrap_or("")
        .trim()
        .to_ascii_lowercase();
    if content_type != "image/jpeg" && content_type != "image/png" {
        return http_page_error(
            StatusCode::UNSUPPORTED_MEDIA_TYPE,
            "UNSUPPORTED_MEDIA_TYPE",
            "Content-Type must be image/jpeg or image/png.",
        );
    }

    // 7. Size check -> 413 (check Content-Length first, then enforce hard streaming cap).
    if let Some(len) = headers
        .get(header::CONTENT_LENGTH)
        .and_then(|v| v.to_str().ok())
        .and_then(|s| s.trim().parse::<usize>().ok())
    {
        if len > MAX_PAGE_UPLOAD_BYTES {
            return http_page_error(
                StatusCode::PAYLOAD_TOO_LARGE,
                "PAYLOAD_TOO_LARGE",
                "Page upload exceeds 25 MiB limit.",
            );
        }
    }

    let body = match axum::body::to_bytes(raw_body, MAX_PAGE_UPLOAD_BYTES).await {
        Ok(b) => b,
        Err(_) => {
            return http_page_error(
                StatusCode::PAYLOAD_TOO_LARGE,
                "PAYLOAD_TOO_LARGE",
                "Page upload exceeds 25 MiB limit.",
            );
        }
    };

    // 8. Empty body or magic-byte check -> 400.
    if body.is_empty() || !matches_image_magic(&content_type, &body) {
        return http_page_error(
            StatusCode::BAD_REQUEST,
            "INVALID_IMAGE_DATA",
            "Image body is empty or does not match declared Content-Type magic bytes.",
        );
    }

    // 9..10. Commit page with persisted idempotency.
    match state.ingest_page(&scanner_id, &page_id, rotation, &content_type, &body) {
        Ok(ack) => (StatusCode::OK, Json(ack)).into_response(),
        Err(crate::error::AppError::FileExists(msg)) => {
            http_page_error(StatusCode::CONFLICT, "PAGE_ID_CONFLICT", msg)
        }
        Err(e) => http_page_error(StatusCode::INTERNAL_SERVER_ERROR, "STORAGE_ERROR", e.to_string()),
    }
}

fn header_str(headers: &HeaderMap, name: &str) -> Option<String> {
    headers
        .get(name)
        .and_then(|v| v.to_str().ok())
        .map(|s| s.trim().to_string())
        .filter(|s| !s.is_empty())
}

fn matches_image_magic(mime: &str, bytes: &[u8]) -> bool {
    if mime == "image/jpeg" {
        bytes.len() >= 3 && bytes[0] == 0xFF && bytes[1] == 0xD8 && bytes[2] == 0xFF
    } else if mime == "image/png" {
        bytes.len() >= 4 && bytes[0] == 0x89 && bytes[1] == 0x50 && bytes[2] == 0x4E && bytes[3] == 0x47
    } else {
        false
    }
}
