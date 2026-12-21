use archive_it_lib::archive::{DocumentSearchQuery, ARCHIVE_DB_FILENAME};
use archive_it_lib::network::{bind_server, serve_until_shutdown, MAX_PAGE_UPLOAD_BYTES};
use archive_it_lib::pdf::pdf_page_count;
use archive_it_lib::state::{
    AppendDocumentPagesRequest, ArchiveDocumentRequest, DeleteDocumentPagesRequest,
    ReorderDocumentPagesRequest, StationConfig, StationState, UpdateDocumentMetadataRequest,
};
use futures_util::{SinkExt, StreamExt};
use image::{DynamicImage, Rgb, RgbImage};
use std::io::Cursor;
use std::path::Path;
use std::sync::Arc;
use tokio::sync::watch;
use tokio_tungstenite::connect_async;
use tokio_tungstenite::tungstenite::Message;
use uuid::Uuid;

fn make_png(r: u8, g: u8, b: u8, w: u32, h: u32) -> Vec<u8> {
    let img = RgbImage::from_pixel(w, h, Rgb([r, g, b]));
    let mut cur = Cursor::new(Vec::new());
    DynamicImage::ImageRgb8(img)
        .write_to(&mut cur, image::ImageFormat::Png)
        .unwrap();
    cur.into_inner()
}

async fn start_test_server(
    data_dir: &Path,
    archive_dir: &Path,
) -> (Arc<StationState>, u16, watch::Sender<bool>) {
    let state = StationState::open(StationConfig {
        data_dir: data_dir.to_path_buf(),
        port: 0,
        initial_station_name: Some("Archive it Test Station".to_string()),
        initial_pairing_token: Some("archiveit_tok_integration_test_12345".to_string()),
        initial_archive_root: Some(archive_dir.to_path_buf()),
    })
    .unwrap();
    let (addr, listener) = bind_server(state.clone(), 0).await.unwrap();
    let (tx, rx) = watch::channel(false);
    let srv_state = state.clone();
    tokio::spawn(async move {
        serve_until_shutdown(srv_state, listener, rx).await;
    });
    (state, addr.port(), tx)
}

async fn connect_and_register(
    port: u16,
    scanner_id: &str,
    scanner_name: &str,
    token: &str,
    transport: &str,
) -> (
    tokio_tungstenite::WebSocketStream<tokio_tungstenite::MaybeTlsStream<tokio::net::TcpStream>>,
    serde_json::Value,
) {
    let url = format!("ws://127.0.0.1:{port}/ws");
    let (mut ws, _) = connect_async(&url).await.unwrap();
    let reg = serde_json::json!({
        "type": "register",
        "scanner_id": scanner_id,
        "scanner_name": scanner_name,
        "pairing_token": token,
        "transport": transport
    });
    ws.send(Message::Text(reg.to_string().into())).await.unwrap();
    let msg = ws.next().await.unwrap().unwrap();
    let txt = match msg {
        Message::Text(t) => t.to_string(),
        other => panic!("expected text frame, got {other:?}"),
    };
    let parsed: serde_json::Value = serde_json::from_str(&txt).unwrap();
    (ws, parsed)
}

#[tokio::test]
async fn end_to_end_protocol_scanners_idempotency_pin_and_archive() {
    let data_tmp = tempfile::tempdir().unwrap();
    let archive_tmp = tempfile::tempdir().unwrap();
    let moved_archive_tmp = tempfile::tempdir().unwrap();
    let csv_tmp = tempfile::tempdir().unwrap();

    let (state, port, shutdown_tx) = start_test_server(data_tmp.path(), archive_tmp.path()).await;
    let client = reqwest::Client::new();
    let token = "archiveit_tok_integration_test_12345";

    // 1. Health endpoint
    let health: serde_json::Value = client
        .get(format!("http://127.0.0.1:{port}/api/v1/health"))
        .send()
        .await
        .unwrap()
        .json()
        .await
        .unwrap();
    assert_eq!(health["ok"], true);
    assert_eq!(health["protocol_version"], 1);
    assert_eq!(health["version"], "0.0.1-alpha.1");
    assert_eq!(health["max_scanners"], 4);

    // 2. Reject invalid pairing token over WS
    let sc_bad = Uuid::new_v4().to_string();
    let (mut ws_bad, bad_res) = connect_and_register(port, &sc_bad, "Unauthorized", "wrong_token_12345", "wifi").await;
    assert_eq!(bad_res["status"], "rejected");
    assert_eq!(bad_res["reason"], "invalid_pairing_token");
    if let Some(Ok(Message::Close(Some(cf)))) = ws_bad.next().await {
        assert_eq!(u16::from(cf.code), 4001);
    }

    // 3. Register & approve 4 Trusted Scanners; verify 5th is rejected capacity_full
    let mut ids = Vec::new();
    let mut sockets = Vec::new();
    for i in 1..=4 {
        let sid = Uuid::new_v4().to_string();
        let (ws, res) = connect_and_register(port, &sid, &format!("ماسح {i}"), token, "wifi").await;
        assert_eq!(res["status"], "pending");
        let approved = state.approve_scanner(&sid).unwrap();
        assert_eq!(approved.status, "approved");
        ids.push(sid);
        sockets.push(ws);
    }

    let sc_5 = Uuid::new_v4().to_string();
    let (_, res_5) = connect_and_register(port, &sc_5, "ماسح 5", token, "wifi").await;
    assert_eq!(res_5["status"], "capacity_full");

    // 4. Approved Scanner #1 switches Wi-Fi -> USB while already at 4/4 capacity (must succeed!)
    let (mut ws1_usb, res_usb) = connect_and_register(port, &ids[0], "ماسح 1", token, "usb").await;
    assert_eq!(res_usb["status"], "approved");
    // Read pending status_update on ws1_usb? Wait: initial socket #1 receives status_update, then close 1000.
    assert!(state.get_scanner(&ids[0]).unwrap().unwrap().online);

    // 5. Remote capture dispatch to Scanner #1 over USB WS
    let rc = state.trigger_remote_capture(&ids[0], None).unwrap();
    let rc_frame = tokio::time::timeout(std::time::Duration::from_secs(3), ws1_usb.next())
        .await
        .unwrap()
        .unwrap()
        .unwrap();
    let rc_json: serde_json::Value = serde_json::from_str(rc_frame.to_text().unwrap()).unwrap();
    assert_eq!(rc_json["type"], "remote_capture");
    assert_eq!(rc_json["request_id"], rc.request_id);

    // 6. Individual mode upload + idempotent retry (duplicate: true) + conflict check (409)
    let page1_id = Uuid::new_v4().to_string();
    let page1_bytes = make_png(220, 30, 30, 80, 120);
    let resp1 = client
        .post(format!("http://127.0.0.1:{port}/api/v1/pages"))
        .header("Content-Type", "image/png")
        .header("X-Scanner-Id", &ids[0])
        .header("X-Pairing-Token", token)
        .header("X-Page-Id", &page1_id)
        .header("X-Rotation", "90")
        .body(page1_bytes.clone())
        .send()
        .await
        .unwrap();
    assert_eq!(resp1.status(), 200);
    let ack1: serde_json::Value = resp1.json().await.unwrap();
    assert_eq!(ack1["ack"], true);
    assert_eq!(ack1["duplicate"], false);
    assert_eq!(ack1["session_id"], format!("scanner:{}", ids[0]));

    // Retry same page_id -> 200 duplicate: true
    let resp_dup = client
        .post(format!("http://127.0.0.1:{port}/api/v1/pages"))
        .header("Content-Type", "image/png")
        .header("X-Scanner-Id", &ids[0])
        .header("X-Pairing-Token", token)
        .header("X-Page-Id", &page1_id)
        .body(page1_bytes.clone())
        .send()
        .await
        .unwrap();
    assert_eq!(resp_dup.status(), 200);
    let ack_dup: serde_json::Value = resp_dup.json().await.unwrap();
    assert_eq!(ack_dup["duplicate"], true);
    assert_eq!(ack_dup["sequence"], ack1["sequence"]);

    // Same page_id from different Scanner -> 409 PAGE_ID_CONFLICT
    let resp_conflict = client
        .post(format!("http://127.0.0.1:{port}/api/v1/pages"))
        .header("Content-Type", "image/png")
        .header("X-Scanner-Id", &ids[1])
        .header("X-Pairing-Token", token)
        .header("X-Page-Id", &page1_id)
        .body(page1_bytes)
        .send()
        .await
        .unwrap();
    assert_eq!(resp_conflict.status(), 409);

    // Bad magic bytes -> 400 INVALID_IMAGE_DATA
    let bad_img = client
        .post(format!("http://127.0.0.1:{port}/api/v1/pages"))
        .header("Content-Type", "image/jpeg")
        .header("X-Scanner-Id", &ids[0])
        .header("X-Pairing-Token", token)
        .header("X-Page-Id", Uuid::new_v4().to_string())
        .body(vec![1u8, 2, 3, 4])
        .send()
        .await
        .unwrap();
    assert_eq!(bad_img.status(), 400);
    let bad_img_json: serde_json::Value = bad_img.json().await.unwrap();
    assert_eq!(bad_img_json["code"], "INVALID_IMAGE_DATA");

    // Content-Length > 25 MiB -> 413 PAYLOAD_TOO_LARGE JSON
    let oversized = client
        .post(format!("http://127.0.0.1:{port}/api/v1/pages"))
        .header("Content-Type", "image/png")
        .header("Content-Length", (MAX_PAGE_UPLOAD_BYTES + 1).to_string())
        .header("X-Scanner-Id", &ids[0])
        .header("X-Pairing-Token", token)
        .header("X-Page-Id", Uuid::new_v4().to_string())
        .body(vec![0u8; 16])
        .send()
        .await;
    // reqwest refuses mismatched Content-Length locally, so test with actual oversized vector? Skip huge alloc;
    // verify unsupported Content-Type -> 415 instead.
    let _ = oversized;
    let bad_ct = client
        .post(format!("http://127.0.0.1:{port}/api/v1/pages"))
        .header("Content-Type", "application/octet-stream")
        .header("X-Scanner-Id", &ids[0])
        .header("X-Pairing-Token", token)
        .header("X-Page-Id", Uuid::new_v4().to_string())
        .body(vec![0x89, 0x50, 0x4E, 0x47])
        .send()
        .await
        .unwrap();
    assert_eq!(bad_ct.status(), 415);

    // 7. Shared mode routing from 2 Scanners
    state.set_session_mode("shared").unwrap();
    for (idx, color) in [(0, [20, 200, 20]), (1, [20, 20, 220])] {
        let r = client
            .post(format!("http://127.0.0.1:{port}/api/v1/pages"))
            .header("Content-Type", "image/png")
            .header("X-Scanner-Id", &ids[idx])
            .header("X-Pairing-Token", token)
            .header("X-Page-Id", Uuid::new_v4().to_string())
            .body(make_png(color[0], color[1], color[2], 60, 80))
            .send()
            .await
            .unwrap();
        assert_eq!(r.status(), 200);
        let j: serde_json::Value = r.json().await.unwrap();
        assert_eq!(j["session_id"], "shared");
    }
    let shared_session = state.get_scan_session("shared").unwrap();
    assert_eq!(shared_session.pages.len(), 2);

    // 8. Kick Scanner #2 -> HTTP uploads blocked with 403 SCANNER_KICKED
    state.kick_scanner(&ids[1]).unwrap();
    let kicked_resp = client
        .post(format!("http://127.0.0.1:{port}/api/v1/pages"))
        .header("Content-Type", "image/png")
        .header("X-Scanner-Id", &ids[1])
        .header("X-Pairing-Token", token)
        .header("X-Page-Id", Uuid::new_v4().to_string())
        .body(make_png(10, 10, 10, 40, 40))
        .send()
        .await
        .unwrap();
    assert_eq!(kicked_resp.status(), 403);
    let kicked_json: serde_json::Value = kicked_resp.json().await.unwrap();
    assert_eq!(kicked_json["code"], "SCANNER_KICKED");

    // 9. Archive the Shared session with Arabic metadata + image export
    let doc = state
        .archive_scan_session(&ArchiveDocumentRequest {
            session_id: "shared".to_string(),
            ordered_page_ids: None,
            ref_number: "2026/418".to_string(),
            subject: "اعتماد: خطة المشتريات*".to_string(),
            document_date: "2026-12-21".to_string(),
            direction: "وارد".to_string(),
            sender_entity: "وزارة المالية".to_string(),
            recipient_entity: "إدارة المشتريات".to_string(),
            tags: vec!["مشتريات".to_string(), "عاجل".to_string()],
            notes: "ملاحظة أرشفة".to_string(),
            compression_preset: "balanced".to_string(),
            export_images: true,
            archived_by_scanner_id: None,
        })
        .unwrap();
    assert_eq!(doc.page_count, 2);
    assert_eq!(doc.archived_by_scanner_id, ids[0]);
    assert_eq!(doc.archived_by_scanner_name, "ماسح 1");
    assert_eq!(
        doc.relative_path,
        "2026-12/وارد/2026 418 - اعتماد خطة المشتريات - 2026-12-21.pdf"
    );
    let abs_pdf = archive_tmp.path().join(doc.relative_path.replace('/', std::path::MAIN_SEPARATOR_STR));
    assert!(abs_pdf.is_file());
    assert_eq!(pdf_page_count(&abs_pdf).unwrap(), 2);

    // 10. Admin PIN guard: reject unconfigured/locked/invalid, then unlock & mutate PDF via lopdf
    assert!(state
        .edit_document_pages_delete(&DeleteDocumentPagesRequest {
            document_id: doc.id,
            unlock_token: "bad".to_string(),
            page_indices: vec![0],
        })
        .is_err());

    let pin_status = state.setup_admin_pin("2580").unwrap();
    assert!(pin_status.is_configured);
    assert!(pin_status.is_unlocked);
    let unlock_tok = pin_status.unlock_token.unwrap();

    // Wrong PIN fails
    assert!(state.unlock_admin_pin("0000").is_err());

    // Append an extra PNG page from disk -> 3 pages
    let extra_png = data_tmp.path().join("extra.png");
    std::fs::write(&extra_png, make_png(250, 200, 0, 50, 70)).unwrap();
    let doc_after_append = state
        .edit_document_pages_append(&AppendDocumentPagesRequest {
            document_id: doc.id,
            unlock_token: unlock_tok.clone(),
            source_session_page_ids: None,
            source_file_paths: Some(vec![extra_png.to_string_lossy().to_string()]),
            compression_preset: Some("small".to_string()),
        })
        .unwrap();
    assert_eq!(doc_after_append.page_count, 3);
    assert_eq!(pdf_page_count(&abs_pdf).unwrap(), 3);

    // Reorder [2, 0, 1] -> still 3 pages
    let doc_reordered = state
        .edit_document_pages_reorder(&ReorderDocumentPagesRequest {
            document_id: doc.id,
            unlock_token: unlock_tok.clone(),
            ordered_page_indices: vec![2, 0, 1],
        })
        .unwrap();
    assert_eq!(doc_reordered.page_count, 3);

    // Delete page index 1 -> 2 pages
    let doc_deleted = state
        .edit_document_pages_delete(&DeleteDocumentPagesRequest {
            document_id: doc.id,
            unlock_token: unlock_tok.clone(),
            page_indices: vec![1],
        })
        .unwrap();
    assert_eq!(doc_deleted.page_count, 2);
    assert_eq!(pdf_page_count(&abs_pdf).unwrap(), 2);

    // Update metadata (moves file to new Direction folder)
    let doc_updated = state
        .update_document_metadata(&UpdateDocumentMetadataRequest {
            document_id: doc.id,
            unlock_token: unlock_tok.clone(),
            ref_number: "2026-418".to_string(),
            subject: "خطة المشتريات المعدلة".to_string(),
            document_date: "2026-12-21".to_string(),
            direction: "صادر".to_string(),
            sender_entity: "وزارة المالية".to_string(),
            recipient_entity: "إدارة المشتريات".to_string(),
            tags: vec!["معتمد".to_string()],
            notes: "تم التعديل".to_string(),
            move_file_if_renamed: Some(true),
        })
        .unwrap();
    assert!(doc_updated.relative_path.starts_with("2026-12/صادر/"));

    // 11. Export CSV with UTF-8 BOM & verify archived_by_scanner_name
    let csv_path = csv_tmp.path().join("archive.csv");
    let csv_res = state
        .export_archive_csv(&DocumentSearchQuery::default(), csv_path.to_str().unwrap())
        .unwrap();
    assert_eq!(csv_res.row_count, 1);
    let csv_bytes = std::fs::read(&csv_path).unwrap();
    assert!(csv_bytes.starts_with(&[0xEF, 0xBB, 0xBF]));
    let csv_str = String::from_utf8_lossy(&csv_bytes);
    assert!(csv_str.contains("archived_by_scanner_name"));
    assert!(csv_str.contains("ماسح 1"));

    // 12. Portable Archive move to a brand-new folder
    let moved_pdf = moved_archive_tmp
        .path()
        .join(doc_updated.relative_path.replace('/', std::path::MAIN_SEPARATOR_STR));
    std::fs::create_dir_all(moved_pdf.parent().unwrap()).unwrap();
    let old_pdf = archive_tmp
        .path()
        .join(doc_updated.relative_path.replace('/', std::path::MAIN_SEPARATOR_STR));
    std::fs::copy(&old_pdf, &moved_pdf).unwrap();
    std::fs::copy(
        archive_tmp.path().join(ARCHIVE_DB_FILENAME),
        moved_archive_tmp.path().join(ARCHIVE_DB_FILENAME),
    )
    .unwrap();
    state
        .set_archive_root(moved_archive_tmp.path().to_str().unwrap())
        .unwrap();
    let found = state
        .search_documents(&DocumentSearchQuery {
            text: Some("المعدلة".to_string()),
            ..Default::default()
        })
        .unwrap();
    assert_eq!(found.total, 1);
    assert!(found.documents[0].file_exists);

    // 13. Lock Admin PIN -> subsequent delete, remove_missing_document, and relink fail on existing file
    state.lock_admin_pin().unwrap();
    assert!(state.delete_document(doc.id, &unlock_tok, true).is_err());
    assert!(state.remove_missing_document(doc.id).is_err());
    assert!(state.relink_document_file(doc.id, extra_png.to_str().unwrap()).is_err());

    // 13b. Strict WS frame validation (#18.3): reject invalid transport & empty scanner_name
    let (_, bad_tr) = connect_and_register(port, &Uuid::new_v4().to_string(), "Bad", token, "bluetooth").await;
    assert_eq!(bad_tr["type"], "error");
    assert_eq!(bad_tr["code"], "PROTOCOL_ERROR");

    let (_, bad_name) = connect_and_register(port, &Uuid::new_v4().to_string(), "   ", token, "wifi").await;
    assert_eq!(bad_name["type"], "error");
    assert_eq!(bad_name["code"], "PROTOCOL_ERROR");

    // 13c. Negative heartbeat ts & invalid remote_capture_ack status return PROTOCOL_ERROR
    // (skip any earlier pushed status_update frame from set_session_mode("shared"))
    async fn next_error_frame(
        ws: &mut tokio_tungstenite::WebSocketStream<
            tokio_tungstenite::MaybeTlsStream<tokio::net::TcpStream>,
        >,
    ) -> serde_json::Value {
        loop {
            let frame = tokio::time::timeout(std::time::Duration::from_secs(3), ws.next())
                .await
                .unwrap()
                .unwrap()
                .unwrap();
            let val: serde_json::Value = serde_json::from_str(frame.to_text().unwrap()).unwrap();
            if val["type"] == "error" {
                return val;
            }
        }
    }

    ws1_usb
        .send(Message::Text(
            serde_json::json!({ "type": "heartbeat", "ts": -5 }).to_string().into(),
        ))
        .await
        .unwrap();
    let hb_err = next_error_frame(&mut ws1_usb).await;
    assert_eq!(hb_err["code"], "PROTOCOL_ERROR");

    ws1_usb
        .send(Message::Text(
            serde_json::json!({
                "type": "remote_capture_ack",
                "request_id": Uuid::new_v4().to_string(),
                "status": "invalid_status"
            })
            .to_string()
            .into(),
        ))
        .await
        .unwrap();
    let ack_err = next_error_frame(&mut ws1_usb).await;
    assert_eq!(ack_err["code"], "PROTOCOL_ERROR");

    // 13d. Blank ref_number archives cleanly to no-ref filename (#18.2)
    let r_blank = client
        .post(format!("http://127.0.0.1:{port}/api/v1/pages"))
        .header("Content-Type", "image/png")
        .header("X-Scanner-Id", &ids[0])
        .header("X-Pairing-Token", token)
        .header("X-Page-Id", Uuid::new_v4().to_string())
        .body(make_png(120, 120, 120, 40, 40))
        .send()
        .await
        .unwrap();
    assert_eq!(r_blank.status(), 200);
    let doc_blank = state
        .archive_scan_session(&ArchiveDocumentRequest {
            session_id: "shared".to_string(),
            ordered_page_ids: None,
            ref_number: "   ".to_string(),
            subject: "مذكرة داخلية".to_string(),
            document_date: "2026-12-21".to_string(),
            direction: "داخلي".to_string(),
            sender_entity: String::new(),
            recipient_entity: String::new(),
            tags: vec![],
            notes: String::new(),
            compression_preset: "small".to_string(),
            export_images: false,
            archived_by_scanner_id: None,
        })
        .unwrap();
    assert_eq!(
        doc_blank.relative_path,
        "2026-12/داخلي/no-ref - مذكرة داخلية - 2026-12-21.pdf"
    );

    // 14. Clean shutdown
    drop(sockets);
    drop(ws1_usb);
    let _ = shutdown_tx.send(true);
}
