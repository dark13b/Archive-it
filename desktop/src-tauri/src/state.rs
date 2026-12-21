use crate::adb::AdbStatusDto;
use crate::archive::{
    ArchiveDb, ArchiveInfoDto, ArchivedDocumentDto, DocumentSearchQuery, DocumentSearchResultDto,
    EntityDto, MissingFileReportDto, NewDocumentInput, TagDto, UpdateDocumentInput,
};
use crate::csv_export::write_documents_csv;
use crate::error::{AppError, AppResult};
use crate::os_actions::{print_document, reveal_in_explorer};
use crate::pdf::{
    append_images_to_pdf, append_pdf_to_pdf, build_pdf_to_file, delete_pdf_pages,
    export_page_image, normalize_rotation, pdf_page_count, reorder_pdf_pages, CompressionPreset,
    PageInput,
};
use crate::pin::{hash_pin, hex_encode, verify_pin, AdminPinStatusDto, PinUnlockManager};
use crate::sanitizer::{normalize_direction, resolve_safe_relative_path, build_relative_stem};
use base64::engine::general_purpose::STANDARD as BASE64_STD;
use base64::Engine;
use chrono::Utc;
use password_hash::rand_core::{OsRng, RngCore};
use rusqlite::{params, Connection, OptionalExtension};
use serde::{Deserialize, Serialize};
use std::collections::{HashMap, HashSet};
use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex, RwLock};
use subtle::ConstantTimeEq;
use tokio::sync::mpsc;
use uuid::Uuid;

pub const DEFAULT_PORT: u16 = 47821;
pub const MAX_APPROVED_SCANNERS: usize = 4;
pub const SHARED_SESSION_ID: &str = "shared";
const STATION_DB_FILENAME: &str = "station.db";

/// Abstract event sink so `archive_it_lib` works identically under Tauri v2 and headless `archive-it-server`.
pub trait EventSink: Send + Sync + 'static {
    fn emit(&self, event: &str, payload: serde_json::Value);
}

pub struct NoopEventSink;
impl EventSink for NoopEventSink {
    fn emit(&self, _event: &str, _payload: serde_json::Value) {}
}

#[derive(Debug, Clone)]
pub enum WsOutbound {
    Text(String),
    Close { code: u16, reason: String },
}

#[derive(Debug, Clone)]
pub struct ActiveConnection {
    pub conn_id: Uuid,
    pub transport: String,
    pub sender: mpsc::UnboundedSender<WsOutbound>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct QrPairingPayload {
    pub v: u32,
    pub host: String,
    pub port: u16,
    pub pairing_token: String,
    pub station_name: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct StationStateDto {
    pub station_name: String,
    pub lan_ip: String,
    pub port: u16,
    pub server_running: bool,
    pub session_mode: String,
    pub approved_count: usize,
    pub max_scanners: usize,
    pub archive_root: Option<String>,
    pub adb: AdbStatusDto,
    pub admin_pin_configured: bool,
    pub admin_pin_unlocked: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct TrustedScannerDto {
    pub scanner_id: String,
    pub scanner_name: String,
    pub status: String,
    pub online: bool,
    pub transport: Option<String>,
    pub last_seen_at: Option<String>,
    pub approved_at: Option<String>,
    pub page_count_in_session: usize,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct RemoteCaptureResultDto {
    pub request_id: String,
    pub scanner_id: String,
    pub session_id: String,
    pub dispatched: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct SessionPageDto {
    pub page_id: String,
    pub scanner_id: String,
    pub scanner_name: String,
    pub session_id: String,
    pub sequence: i64,
    pub rotation: u16,
    pub mime_type: String,
    pub byte_size: usize,
    pub received_at: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ScanSessionDto {
    pub session_id: String,
    pub mode: String,
    pub scanner_id: Option<String>,
    pub scanner_name: Option<String>,
    pub pages: Vec<SessionPageDto>,
    pub updated_at: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct BinaryPayloadDto {
    pub mime_type: String,
    pub data_base64: String,
    pub byte_size: usize,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct CsvExportResultDto {
    pub output_path: String,
    pub row_count: usize,
    pub byte_size: usize,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ArchiveDocumentRequest {
    pub session_id: String,
    pub ordered_page_ids: Option<Vec<String>>,
    pub ref_number: String,
    pub subject: String,
    pub document_date: String,
    pub direction: String,
    pub sender_entity: String,
    pub recipient_entity: String,
    pub tags: Vec<String>,
    pub notes: String,
    pub compression_preset: String,
    pub export_images: bool,
    pub archived_by_scanner_id: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct UpdateDocumentMetadataRequest {
    pub document_id: i64,
    pub unlock_token: String,
    pub ref_number: String,
    pub subject: String,
    pub document_date: String,
    pub direction: String,
    pub sender_entity: String,
    pub recipient_entity: String,
    pub tags: Vec<String>,
    pub notes: String,
    pub move_file_if_renamed: Option<bool>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct AppendDocumentPagesRequest {
    pub document_id: i64,
    pub unlock_token: String,
    pub source_session_page_ids: Option<Vec<String>>,
    pub source_file_paths: Option<Vec<String>>,
    pub compression_preset: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct DeleteDocumentPagesRequest {
    pub document_id: i64,
    pub unlock_token: String,
    pub page_indices: Vec<usize>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ReorderDocumentPagesRequest {
    pub document_id: i64,
    pub unlock_token: String,
    pub ordered_page_indices: Vec<usize>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct PageUploadAckDto {
    pub ack: bool,
    pub page_id: String,
    pub session_id: String,
    pub duplicate: bool,
    pub sequence: i64,
    pub received_at: String,
}

#[derive(Debug, Clone)]
pub enum RegisterOutcome {
    Approved {
        session_mode: String,
        station_name: String,
        superseded: Option<mpsc::UnboundedSender<WsOutbound>>,
    },
    Pending {
        session_mode: String,
        station_name: String,
    },
    Rejected {
        session_mode: String,
        station_name: String,
        reason: &'static str,
    },
    Kicked {
        session_mode: String,
        station_name: String,
        reason: &'static str,
    },
    CapacityFull {
        session_mode: String,
        station_name: String,
        reason: &'static str,
    },
}

pub struct StationConfig {
    pub data_dir: PathBuf,
    pub port: u16,
    pub initial_station_name: Option<String>,
    pub initial_pairing_token: Option<String>,
    pub initial_archive_root: Option<PathBuf>,
}

pub struct StationState {
    data_dir: PathBuf,
    staging_dir: PathBuf,
    station_db: Mutex<Connection>,
    archive_db: Mutex<Option<ArchiveDb>>,
    active_conns: Mutex<HashMap<String, ActiveConnection>>,
    adb_status: RwLock<AdbStatusDto>,
    server_running: RwLock<bool>,
    port: RwLock<u16>,
    lan_ip: RwLock<String>,
    pin_manager: PinUnlockManager,
    event_sink: RwLock<Arc<dyn EventSink>>,
}

impl StationState {
    pub fn open(config: StationConfig) -> AppResult<Arc<Self>> {
        std::fs::create_dir_all(&config.data_dir)?;
        let staging_dir = config.data_dir.join("staging");
        std::fs::create_dir_all(&staging_dir)?;

        let db_path = config.data_dir.join(STATION_DB_FILENAME);
        let conn = Connection::open(&db_path)?;
        conn.pragma_update(None, "journal_mode", "WAL")?;
        conn.pragma_update(None, "foreign_keys", "ON")?;
        conn.pragma_update(None, "busy_timeout", 5000)?;
        init_station_schema(&conn)?;

        let default_station_name = config
            .initial_station_name
            .unwrap_or_else(|| "Archive it Station".to_string());
        if get_kv(&conn, "station_name")?.is_none() {
            set_kv(&conn, "station_name", &default_station_name)?;
        }
        if let Some(tok) = config.initial_pairing_token {
            set_kv(&conn, "pairing_token", &tok)?;
        } else if get_kv(&conn, "pairing_token")?.is_none() {
            set_kv(&conn, "pairing_token", &generate_pairing_token())?;
        }
        if get_kv(&conn, "session_mode")?.is_none() {
            set_kv(&conn, "session_mode", "individual")?;
        }
        set_kv(&conn, "port", &config.port.to_string())?;

        let archive_root_str = if let Some(ref root) = config.initial_archive_root {
            let s = root.to_string_lossy().to_string();
            set_kv(&conn, "archive_root", &s)?;
            Some(s)
        } else {
            get_kv(&conn, "archive_root")?
        };

        let archive_db = match archive_root_str {
            Some(ref s) if !s.trim().is_empty() => Some(ArchiveDb::open(Path::new(s))?),
            _ => None,
        };

        let lan_ip = detect_lan_ip();

        let state = Arc::new(Self {
            data_dir: config.data_dir,
            staging_dir,
            station_db: Mutex::new(conn),
            archive_db: Mutex::new(archive_db),
            active_conns: Mutex::new(HashMap::new()),
            adb_status: RwLock::new(AdbStatusDto::default()),
            server_running: RwLock::new(false),
            port: RwLock::new(config.port),
            lan_ip: RwLock::new(lan_ip),
            pin_manager: PinUnlockManager::default(),
            event_sink: RwLock::new(Arc::new(NoopEventSink)),
        });

        Ok(state)
    }

    pub fn data_dir(&self) -> &Path {
        &self.data_dir
    }

    pub fn set_event_sink(&self, sink: Arc<dyn EventSink>) {
        *self.event_sink.write().unwrap_or_else(|e| e.into_inner()) = sink;
    }

    pub fn emit_event<T: Serialize>(&self, event: &str, payload: &T) {
        if let Ok(val) = serde_json::to_value(payload) {
            let sink = self.event_sink.read().unwrap_or_else(|e| e.into_inner()).clone();
            sink.emit(event, val);
        }
    }

    pub fn set_server_running(&self, running: bool, actual_port: u16) {
        *self.server_running.write().unwrap_or_else(|e| e.into_inner()) = running;
        *self.port.write().unwrap_or_else(|e| e.into_inner()) = actual_port;
        if let Ok(conn) = self.station_db.lock() {
            let _ = set_kv(&conn, "port", &actual_port.to_string());
        }
        self.emit_station_status();
    }

    pub fn set_adb_status(&self, status: AdbStatusDto) {
        *self.adb_status.write().unwrap_or_else(|e| e.into_inner()) = status;
        self.emit_station_status();
    }

    pub fn port(&self) -> u16 {
        *self.port.read().unwrap_or_else(|e| e.into_inner())
    }

    pub fn lan_ip(&self) -> String {
        self.lan_ip.read().unwrap_or_else(|e| e.into_inner()).clone()
    }

    pub fn station_name(&self) -> String {
        self.station_db
            .lock()
            .ok()
            .and_then(|c| get_kv(&c, "station_name").ok().flatten())
            .unwrap_or_else(|| "Archive it Station".to_string())
    }

    pub fn session_mode(&self) -> String {
        self.station_db
            .lock()
            .ok()
            .and_then(|c| get_kv(&c, "session_mode").ok().flatten())
            .unwrap_or_else(|| "individual".to_string())
    }

    pub fn pairing_token(&self) -> String {
        self.station_db
            .lock()
            .ok()
            .and_then(|c| get_kv(&c, "pairing_token").ok().flatten())
            .unwrap_or_default()
    }

    pub fn verify_pairing_token(&self, candidate: &str) -> bool {
        let current = self.pairing_token();
        if current.is_empty() || candidate.is_empty() {
            return false;
        }
        current.as_bytes().ct_eq(candidate.as_bytes()).into()
    }

    pub fn approved_count(&self) -> usize {
        self.station_db
            .lock()
            .ok()
            .and_then(|c| {
                c.query_row(
                    "SELECT COUNT(*) FROM scanners WHERE status = 'approved'",
                    [],
                    |r| r.get::<_, i64>(0),
                )
                .ok()
            })
            .unwrap_or(0)
            .max(0) as usize
    }

    fn emit_station_status(&self) {
        if let Ok(state) = self.get_station_state() {
            self.emit_event("station:status_changed", &state);
        }
    }

    pub fn get_station_state(&self) -> AppResult<StationStateDto> {
        let conn = self.station_db.lock().unwrap_or_else(|e| e.into_inner());
        let station_name = get_kv(&conn, "station_name")?.unwrap_or_else(|| "Archive it Station".to_string());
        let session_mode = get_kv(&conn, "session_mode")?.unwrap_or_else(|| "individual".to_string());
        let archive_root = get_kv(&conn, "archive_root")?;
        let pin_configured = get_kv(&conn, "admin_pin_hash")?.is_some();
        let approved_count: i64 = conn.query_row(
            "SELECT COUNT(*) FROM scanners WHERE status = 'approved'",
            [],
            |r| r.get(0),
        )?;
        drop(conn);

        Ok(StationStateDto {
            station_name,
            lan_ip: self.lan_ip(),
            port: self.port(),
            server_running: *self.server_running.read().unwrap_or_else(|e| e.into_inner()),
            session_mode,
            approved_count: approved_count.max(0) as usize,
            max_scanners: MAX_APPROVED_SCANNERS,
            archive_root,
            adb: self.adb_status.read().unwrap_or_else(|e| e.into_inner()).clone(),
            admin_pin_configured: pin_configured,
            admin_pin_unlocked: self.pin_manager.latest_unlock_expiry().is_some(),
        })
    }

    pub fn get_qr_pairing_payload(&self) -> AppResult<QrPairingPayload> {
        Ok(QrPairingPayload {
            v: 1,
            host: self.lan_ip(),
            port: self.port(),
            pairing_token: self.pairing_token(),
            station_name: self.station_name(),
        })
    }

    pub fn regenerate_pairing_token(&self) -> AppResult<QrPairingPayload> {
        let new_token = generate_pairing_token();
        {
            let conn = self.station_db.lock().unwrap_or_else(|e| e.into_inner());
            set_kv(&conn, "pairing_token", &new_token)?;
        }
        self.emit_station_status();
        self.get_qr_pairing_payload()
    }

    pub fn set_station_name(&self, name: &str) -> AppResult<StationStateDto> {
        let trimmed = name.trim();
        let len = trimmed.chars().count();
        if len == 0 || len > 80 {
            return Err(AppError::InvalidInput(
                "station_name must be 1 to 80 characters".to_string(),
            ));
        }
        {
            let conn = self.station_db.lock().unwrap_or_else(|e| e.into_inner());
            set_kv(&conn, "station_name", trimmed)?;
        }
        let state = self.get_station_state()?;
        self.emit_event("station:status_changed", &state);
        Ok(state)
    }

    pub fn set_session_mode(&self, mode: &str) -> AppResult<StationStateDto> {
        let normalized = match mode.trim() {
            "individual" => "individual",
            "shared" => "shared",
            other => {
                return Err(AppError::InvalidInput(format!(
                    "Invalid session_mode '{other}'. Expected 'individual' or 'shared'"
                )));
            }
        };
        {
            let conn = self.station_db.lock().unwrap_or_else(|e| e.into_inner());
            set_kv(&conn, "session_mode", normalized)?;
        }
        // Push status_update to all connected Scanners.
        let statuses: HashMap<String, String> = self
            .list_scanners()?
            .into_iter()
            .map(|s| (s.scanner_id, s.status))
            .collect();
        let conns = self.active_conns.lock().unwrap_or_else(|e| e.into_inner());
        for (scanner_id, active) in conns.iter() {
            if let Some(status) = statuses.get(scanner_id) {
                let msg = serde_json::json!({
                    "type": "status_update",
                    "status": status,
                    "session_mode": normalized,
                    "reason": serde_json::Value::Null
                });
                let _ = active.sender.send(WsOutbound::Text(msg.to_string()));
            }
        }
        drop(conns);

        let state = self.get_station_state()?;
        self.emit_event("station:status_changed", &state);
        Ok(state)
    }

    // -------------------------------------------------------------------------
    // Trusted Scanners & WS lifecycle
    // -------------------------------------------------------------------------

    pub fn register_scanner_ws(
        &self,
        scanner_id: &str,
        scanner_name: &str,
        pairing_token: &str,
        transport: &str,
        conn_id: Uuid,
        sender: mpsc::UnboundedSender<WsOutbound>,
    ) -> AppResult<RegisterOutcome> {
        let session_mode = self.session_mode();
        let station_name = self.station_name();

        if !self.verify_pairing_token(pairing_token) {
            return Ok(RegisterOutcome::Rejected {
                session_mode,
                station_name,
                reason: "invalid_pairing_token",
            });
        }

        let now = Utc::now().to_rfc3339();
        let clean_name = scanner_name.trim();
        let name_len = clean_name.chars().count();
        if name_len == 0 || name_len > 64 {
            return Err(AppError::InvalidInput(
                "scanner_name must be 1 to 64 characters".to_string(),
            ));
        }
        let clean_transport = match transport.trim() {
            "wifi" => "wifi",
            "usb" => "usb",
            other => {
                return Err(AppError::InvalidInput(format!(
                    "Invalid transport '{other}'. Expected 'wifi' or 'usb'"
                )));
            }
        };

        let outcome = {
            let conn = self.station_db.lock().unwrap_or_else(|e| e.into_inner());
            let existing_status: Option<String> = conn
                .query_row(
                    "SELECT status FROM scanners WHERE scanner_id = ?1",
                    params![scanner_id],
                    |r| r.get(0),
                )
                .optional()?;

            match existing_status.as_deref() {
                Some("kicked") => {
                    conn.execute(
                        "UPDATE scanners SET scanner_name = ?1, last_seen_at = ?2 WHERE scanner_id = ?3",
                        params![clean_name, now, scanner_id],
                    )?;
                    return Ok(RegisterOutcome::Kicked {
                        session_mode,
                        station_name,
                        reason: "scanner_kicked",
                    });
                }
                Some("rejected") => {
                    conn.execute(
                        "UPDATE scanners SET scanner_name = ?1, last_seen_at = ?2 WHERE scanner_id = ?3",
                        params![clean_name, now, scanner_id],
                    )?;
                    return Ok(RegisterOutcome::Rejected {
                        session_mode,
                        station_name,
                        reason: "scanner_rejected",
                    });
                }
                Some("approved") => {
                    conn.execute(
                        "UPDATE scanners SET scanner_name = ?1, last_seen_at = ?2 WHERE scanner_id = ?3",
                        params![clean_name, now, scanner_id],
                    )?;
                    "approved"
                }
                Some("pending") => {
                    conn.execute(
                        "UPDATE scanners SET scanner_name = ?1, last_seen_at = ?2 WHERE scanner_id = ?3",
                        params![clean_name, now, scanner_id],
                    )?;
                    "pending"
                }
                _ => {
                    let approved: i64 = conn.query_row(
                        "SELECT COUNT(*) FROM scanners WHERE status = 'approved'",
                        [],
                        |r| r.get(0),
                    )?;
                    if approved as usize >= MAX_APPROVED_SCANNERS {
                        return Ok(RegisterOutcome::CapacityFull {
                            session_mode,
                            station_name,
                            reason: "max_approved_scanners_reached",
                        });
                    }
                    conn.execute(
                        "INSERT INTO scanners (scanner_id, scanner_name, status, last_seen_at, approved_at) VALUES (?1, ?2, 'pending', ?3, NULL)",
                        params![scanner_id, clean_name, now],
                    )?;
                    "pending"
                }
            }
        };

        let superseded = {
            let mut conns = self.active_conns.lock().unwrap_or_else(|e| e.into_inner());
            let prev = conns.insert(
                scanner_id.to_string(),
                ActiveConnection {
                    conn_id,
                    transport: clean_transport.to_string(),
                    sender,
                },
            );
            prev.map(|p| p.sender)
        };

        if let Ok(Some(dto)) = self.get_scanner(scanner_id) {
            self.emit_event("scanner:updated", &dto);
        }

        if outcome == "approved" {
            Ok(RegisterOutcome::Approved {
                session_mode,
                station_name,
                superseded,
            })
        } else {
            if let Some(old) = superseded {
                let _ = old.send(WsOutbound::Close {
                    code: 1000,
                    reason: "replaced_by_new_connection".to_string(),
                });
            }
            Ok(RegisterOutcome::Pending {
                session_mode,
                station_name,
            })
        }
    }

    pub fn touch_scanner_heartbeat(&self, scanner_id: &str) {
        let now = Utc::now().to_rfc3339();
        if let Ok(conn) = self.station_db.lock() {
            let _ = conn.execute(
                "UPDATE scanners SET last_seen_at = ?1 WHERE scanner_id = ?2",
                params![now, scanner_id],
            );
        }
    }

    pub fn disconnect_scanner_ws(&self, scanner_id: &str, conn_id: Uuid) {
        let removed = {
            let mut conns = self.active_conns.lock().unwrap_or_else(|e| e.into_inner());
            if conns.get(scanner_id).map(|c| c.conn_id) == Some(conn_id) {
                conns.remove(scanner_id);
                true
            } else {
                false
            }
        };
        if removed {
            if let Ok(Some(dto)) = self.get_scanner(scanner_id) {
                self.emit_event("scanner:updated", &dto);
            }
        }
    }

    pub fn get_scanner_status_raw(&self, scanner_id: &str) -> AppResult<Option<String>> {
        let conn = self.station_db.lock().unwrap_or_else(|e| e.into_inner());
        let st = conn
            .query_row(
                "SELECT status FROM scanners WHERE scanner_id = ?1",
                params![scanner_id],
                |r| r.get::<_, String>(0),
            )
            .optional()?;
        Ok(st)
    }

    pub fn get_scanner(&self, scanner_id: &str) -> AppResult<Option<TrustedScannerDto>> {
        let list = self.list_scanners()?;
        Ok(list.into_iter().find(|s| s.scanner_id == scanner_id))
    }

    pub fn list_scanners(&self) -> AppResult<Vec<TrustedScannerDto>> {
        let conns = self.active_conns.lock().unwrap_or_else(|e| e.into_inner());
        let conn_info: HashMap<String, String> = conns
            .iter()
            .map(|(k, v)| (k.clone(), v.transport.clone()))
            .collect();
        drop(conns);

        let conn = self.station_db.lock().unwrap_or_else(|e| e.into_inner());
        let mut page_counts: HashMap<String, usize> = HashMap::new();
        {
            let mut pc_stmt = conn.prepare(
                "SELECT scanner_id, COUNT(*) FROM session_pages GROUP BY scanner_id",
            )?;
            let rows = pc_stmt.query_map([], |r| Ok((r.get::<_, String>(0)?, r.get::<_, i64>(1)?)))?;
            for row in rows {
                let (sid, c) = row?;
                page_counts.insert(sid, c.max(0) as usize);
            }
        }

        let mut stmt = conn.prepare(
            "SELECT scanner_id, scanner_name, status, last_seen_at, approved_at FROM scanners ORDER BY COALESCE(approved_at, last_seen_at, '') DESC, scanner_name ASC",
        )?;
        let rows = stmt
            .query_map([], |r| {
                let scanner_id: String = r.get(0)?;
                let transport = conn_info.get(&scanner_id).cloned();
                let online = transport.is_some();
                let page_count_in_session = page_counts.get(&scanner_id).copied().unwrap_or(0);
                Ok(TrustedScannerDto {
                    scanner_id,
                    scanner_name: r.get(1)?,
                    status: r.get(2)?,
                    online,
                    transport,
                    last_seen_at: r.get(3)?,
                    approved_at: r.get(4)?,
                    page_count_in_session,
                })
            })?
            .collect::<Result<Vec<_>, _>>()?;
        Ok(rows)
    }

    pub fn approve_scanner(&self, scanner_id: &str) -> AppResult<TrustedScannerDto> {
        let now = Utc::now().to_rfc3339();
        let session_mode = self.session_mode();
        {
            let conn = self.station_db.lock().unwrap_or_else(|e| e.into_inner());
            let current: Option<String> = conn
                .query_row(
                    "SELECT status FROM scanners WHERE scanner_id = ?1",
                    params![scanner_id],
                    |r| r.get(0),
                )
                .optional()?;
            let current = current.ok_or_else(|| {
                AppError::NotFound(format!("Scanner '{scanner_id}' not found"))
            })?;
            if current != "approved" {
                let approved_count: i64 = conn.query_row(
                    "SELECT COUNT(*) FROM scanners WHERE status = 'approved'",
                    [],
                    |r| r.get(0),
                )?;
                if approved_count as usize >= MAX_APPROVED_SCANNERS {
                    return Err(AppError::CapacityFull);
                }
            }
            conn.execute(
                "UPDATE scanners SET status = 'approved', approved_at = ?1 WHERE scanner_id = ?2",
                params![now, scanner_id],
            )?;
        }

        // Notify live WS if connected.
        if let Some(active) = self
            .active_conns
            .lock()
            .unwrap_or_else(|e| e.into_inner())
            .get(scanner_id)
        {
            let msg = serde_json::json!({
                "type": "status_update",
                "status": "approved",
                "session_mode": session_mode,
                "reason": serde_json::Value::Null
            });
            let _ = active.sender.send(WsOutbound::Text(msg.to_string()));
        }

        let dto = self
            .get_scanner(scanner_id)?
            .ok_or_else(|| AppError::NotFound(format!("Scanner '{scanner_id}' not found")))?;
        self.emit_event("scanner:updated", &dto);
        self.emit_station_status();
        Ok(dto)
    }

    pub fn kick_scanner(&self, scanner_id: &str) -> AppResult<TrustedScannerDto> {
        let session_mode = self.session_mode();
        {
            let conn = self.station_db.lock().unwrap_or_else(|e| e.into_inner());
            let affected = conn.execute(
                "UPDATE scanners SET status = 'kicked' WHERE scanner_id = ?1",
                params![scanner_id],
            )?;
            if affected == 0 {
                return Err(AppError::NotFound(format!("Scanner '{scanner_id}' not found")));
            }
        }

        if let Some(active) = self
            .active_conns
            .lock()
            .unwrap_or_else(|e| e.into_inner())
            .remove(scanner_id)
        {
            let msg = serde_json::json!({
                "type": "status_update",
                "status": "kicked",
                "session_mode": session_mode,
                "reason": "kicked_by_operator"
            });
            let _ = active.sender.send(WsOutbound::Text(msg.to_string()));
            let _ = active.sender.send(WsOutbound::Close {
                code: 4003,
                reason: "kicked_by_operator".to_string(),
            });
        }

        let dto = self
            .get_scanner(scanner_id)?
            .ok_or_else(|| AppError::NotFound(format!("Scanner '{scanner_id}' not found")))?;
        self.emit_event("scanner:updated", &dto);
        self.emit_station_status();
        Ok(dto)
    }

    pub fn remove_scanner(&self, scanner_id: &str) -> AppResult<()> {
        if let Some(active) = self
            .active_conns
            .lock()
            .unwrap_or_else(|e| e.into_inner())
            .remove(scanner_id)
        {
            let _ = active.sender.send(WsOutbound::Close {
                code: 4002,
                reason: "scanner_removed".to_string(),
            });
        }
        let conn = self.station_db.lock().unwrap_or_else(|e| e.into_inner());
        let affected = conn.execute(
            "DELETE FROM scanners WHERE scanner_id = ?1",
            params![scanner_id],
        )?;
        drop(conn);
        if affected == 0 {
            return Err(AppError::NotFound(format!("Scanner '{scanner_id}' not found")));
        }
        self.emit_event("scanner:removed", &serde_json::json!({ "scanner_id": scanner_id }));
        self.emit_station_status();
        Ok(())
    }

    pub fn rename_scanner(&self, scanner_id: &str, name: &str) -> AppResult<TrustedScannerDto> {
        let trimmed = name.trim();
        let len = trimmed.chars().count();
        if len == 0 || len > 64 {
            return Err(AppError::InvalidInput(
                "Scanner name must be 1 to 64 characters".to_string(),
            ));
        }
        {
            let conn = self.station_db.lock().unwrap_or_else(|e| e.into_inner());
            let affected = conn.execute(
                "UPDATE scanners SET scanner_name = ?1 WHERE scanner_id = ?2",
                params![trimmed, scanner_id],
            )?;
            if affected == 0 {
                return Err(AppError::NotFound(format!("Scanner '{scanner_id}' not found")));
            }
            let _ = conn.execute(
                "UPDATE session_pages SET scanner_name = ?1 WHERE scanner_id = ?2",
                params![trimmed, scanner_id],
            );
        }
        let dto = self
            .get_scanner(scanner_id)?
            .ok_or_else(|| AppError::NotFound(format!("Scanner '{scanner_id}' not found")))?;
        self.emit_event("scanner:updated", &dto);
        Ok(dto)
    }

    pub fn trigger_remote_capture(
        &self,
        scanner_id: &str,
        session_id: Option<&str>,
    ) -> AppResult<RemoteCaptureResultDto> {
        let resolved_session = match session_id {
            Some(s) if !s.trim().is_empty() => s.trim().to_string(),
            _ => {
                if self.session_mode() == "shared" {
                    SHARED_SESSION_ID.to_string()
                } else {
                    format!("scanner:{scanner_id}")
                }
            }
        };
        let request_id = Uuid::new_v4().to_string();
        let conns = self.active_conns.lock().unwrap_or_else(|e| e.into_inner());
        let active = conns.get(scanner_id).ok_or_else(|| {
            AppError::ScannerOffline(format!("Scanner '{scanner_id}' is not connected"))
        })?;
        let msg = serde_json::json!({
            "type": "remote_capture",
            "request_id": request_id,
            "session_id": resolved_session,
        });
        active
            .sender
            .send(WsOutbound::Text(msg.to_string()))
            .map_err(|_| AppError::ScannerOffline("Scanner socket closed".to_string()))?;

        Ok(RemoteCaptureResultDto {
            request_id,
            scanner_id: scanner_id.to_string(),
            session_id: resolved_session,
            dispatched: true,
        })
    }

    // -------------------------------------------------------------------------
    // HTTP Page Upload & Crash-Safe Idempotent Staging
    // -------------------------------------------------------------------------

    /// Commit an incoming Page with persisted `page_id` idempotency.
    /// Returns `Err(AppError::FileExists(_))` when `page_id` was already claimed by a different `scanner_id`.
    pub fn ingest_page(
        &self,
        scanner_id: &str,
        page_id: &str,
        rotation: u16,
        mime_type: &str,
        bytes: &[u8],
    ) -> AppResult<PageUploadAckDto> {
        let rot = normalize_rotation(i32::from(rotation))?;
        let now = Utc::now().to_rfc3339();
        let mode = self.session_mode();

        // Determine canonical session_id (Station is source of truth!).
        let session_id = if mode == "shared" {
            SHARED_SESSION_ID.to_string()
        } else {
            format!("scanner:{scanner_id}")
        };

        let ext = if mime_type == "image/png" { "png" } else { "jpg" };
        let file_path = self.staging_dir.join(format!("{page_id}.{ext}"));

        // Hold station_db mutex across idempotency check, atomic file placement, and DB commit
        // so concurrent 409 conflicts or duplicate retries never overwrite or leak staging files.
        let (sequence, page_dto) = {
            let mut conn = self.station_db.lock().unwrap_or_else(|e| e.into_inner());
            let tx = conn.transaction()?;

            let existing: Option<(String, String, i64, String)> = tx
                .query_row(
                    "SELECT scanner_id, session_id, sequence, received_at FROM page_acks WHERE page_id = ?1",
                    params![page_id],
                    |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?, r.get(3)?)),
                )
                .optional()?;
            if let Some((owner_scanner_id, existing_session_id, seq, rx_at)) = existing {
                if owner_scanner_id != scanner_id {
                    return Err(AppError::FileExists(format!(
                        "page_id '{page_id}' already claimed by another Scanner"
                    )));
                }
                return Ok(PageUploadAckDto {
                    ack: true,
                    page_id: page_id.to_string(),
                    session_id: existing_session_id,
                    duplicate: true,
                    sequence: seq,
                    received_at: rx_at,
                });
            }

            let tmp_path = self
                .staging_dir
                .join(format!(".{page_id}.{}.tmp", Uuid::new_v4().simple()));
            let write_res = (|| -> std::io::Result<()> {
                use std::io::Write;
                let mut f = std::fs::File::create(&tmp_path)?;
                f.write_all(bytes)?;
                f.sync_all()?;
                Ok(())
            })();
            if let Err(e) = write_res {
                let _ = std::fs::remove_file(&tmp_path);
                return Err(AppError::Io(e));
            }
            if let Err(e) = std::fs::rename(&tmp_path, &file_path) {
                let _ = std::fs::remove_file(&tmp_path);
                return Err(AppError::Io(e));
            }

            let scanner_name: String = tx
                .query_row(
                    "SELECT scanner_name FROM scanners WHERE scanner_id = ?1",
                    params![scanner_id],
                    |r| r.get(0),
                )
                .unwrap_or_else(|_| "Scanner".to_string());

            let db_res = (|| -> AppResult<i64> {
                let next_seq: i64 = tx.query_row(
                    "SELECT COALESCE(MAX(sequence), 0) + 1 FROM session_pages WHERE session_id = ?1",
                    params![session_id],
                    |r| r.get(0),
                )?;

                tx.execute(
                    r#"INSERT INTO session_pages (
                        page_id, session_id, scanner_id, scanner_name, sequence,
                        rotation, mime_type, byte_size, file_path, received_at
                    ) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10)"#,
                    params![
                        page_id,
                        session_id,
                        scanner_id,
                        scanner_name,
                        next_seq,
                        i64::from(rot),
                        mime_type,
                        bytes.len() as i64,
                        file_path.to_string_lossy().to_string(),
                        now
                    ],
                )?;

                tx.execute(
                    "INSERT INTO page_acks (page_id, scanner_id, session_id, sequence, received_at) VALUES (?1, ?2, ?3, ?4, ?5)",
                    params![page_id, scanner_id, session_id, next_seq, now],
                )?;

                tx.execute(
                    "UPDATE scanners SET last_seen_at = ?1 WHERE scanner_id = ?2",
                    params![now, scanner_id],
                )?;

                tx.commit()?;
                Ok(next_seq)
            })();

            let next_seq = match db_res {
                Ok(seq) => seq,
                Err(e) => {
                    let _ = std::fs::remove_file(&file_path);
                    return Err(e);
                }
            };

            let dto = SessionPageDto {
                page_id: page_id.to_string(),
                scanner_id: scanner_id.to_string(),
                scanner_name,
                session_id: session_id.clone(),
                sequence: next_seq,
                rotation: rot,
                mime_type: mime_type.to_string(),
                byte_size: bytes.len(),
                received_at: now.clone(),
            };
            (next_seq, dto)
        };

        self.emit_event(
            "scan_session:page_received",
            &serde_json::json!({
                "session_id": session_id,
                "page": page_dto,
                "duplicate": false
            }),
        );
        if let Ok(session) = self.get_scan_session(&session_id) {
            self.emit_event("scan_session:updated", &session);
        }

        Ok(PageUploadAckDto {
            ack: true,
            page_id: page_id.to_string(),
            session_id,
            duplicate: false,
            sequence,
            received_at: now,
        })
    }

    // -------------------------------------------------------------------------
    // Scan Sessions & Staged Page Editing
    // -------------------------------------------------------------------------

    pub fn list_scan_sessions(&self) -> AppResult<Vec<ScanSessionDto>> {
        let mode = self.session_mode();
        let mut session_ids: Vec<String> = vec![SHARED_SESSION_ID.to_string()];
        {
            let conn = self.station_db.lock().unwrap_or_else(|e| e.into_inner());
            let mut stmt = conn.prepare("SELECT DISTINCT session_id FROM session_pages ORDER BY session_id ASC")?;
            let rows = stmt
                .query_map([], |r| r.get::<_, String>(0))?
                .collect::<Result<Vec<_>, _>>()?;
            for sid in rows {
                if !session_ids.contains(&sid) {
                    session_ids.push(sid);
                }
            }
            let mut sc_stmt = conn.prepare("SELECT scanner_id FROM scanners WHERE status = 'approved'")?;
            let sc_rows = sc_stmt
                .query_map([], |r| r.get::<_, String>(0))?
                .collect::<Result<Vec<_>, _>>()?;
            for sc_id in sc_rows {
                let sid = format!("scanner:{sc_id}");
                if !session_ids.contains(&sid) {
                    session_ids.push(sid);
                }
            }
        }
        let mut out = Vec::new();
        for sid in session_ids {
            if mode == "shared" && sid != SHARED_SESSION_ID {
                let s = self.get_scan_session(&sid)?;
                if s.pages.is_empty() {
                    continue;
                }
                out.push(s);
            } else {
                out.push(self.get_scan_session(&sid)?);
            }
        }
        Ok(out)
    }

    pub fn get_scan_session(&self, session_id: &str) -> AppResult<ScanSessionDto> {
        let conn = self.station_db.lock().unwrap_or_else(|e| e.into_inner());
        let mut stmt = conn.prepare(
            r#"SELECT page_id, scanner_id, scanner_name, session_id, sequence,
                      rotation, mime_type, byte_size, received_at
               FROM session_pages
               WHERE session_id = ?1
               ORDER BY sequence ASC, received_at ASC"#,
        )?;
        let pages = stmt
            .query_map(params![session_id], |r| {
                Ok(SessionPageDto {
                    page_id: r.get(0)?,
                    scanner_id: r.get(1)?,
                    scanner_name: r.get(2)?,
                    session_id: r.get(3)?,
                    sequence: r.get(4)?,
                    rotation: r.get::<_, i64>(5)?.rem_euclid(360) as u16,
                    mime_type: r.get(6)?,
                    byte_size: r.get::<_, i64>(7)?.max(0) as usize,
                    received_at: r.get(8)?,
                })
            })?
            .collect::<Result<Vec<_>, _>>()?;

        let (mode, scanner_id, scanner_name) = if session_id == SHARED_SESSION_ID {
            ("shared".to_string(), None, None)
        } else if let Some(sc_id) = session_id.strip_prefix("scanner:") {
            let name: Option<String> = conn
                .query_row(
                    "SELECT scanner_name FROM scanners WHERE scanner_id = ?1",
                    params![sc_id],
                    |r| r.get(0),
                )
                .optional()?;
            ("individual".to_string(), Some(sc_id.to_string()), name)
        } else {
            (self.session_mode(), None, None)
        };

        let updated_at = pages
            .last()
            .map(|p| p.received_at.clone())
            .unwrap_or_else(|| Utc::now().to_rfc3339());

        Ok(ScanSessionDto {
            session_id: session_id.to_string(),
            mode,
            scanner_id,
            scanner_name,
            pages,
            updated_at,
        })
    }

    pub fn get_staged_page_data(&self, page_id: &str) -> AppResult<BinaryPayloadDto> {
        let (mime_type, file_path): (String, String) = {
            let conn = self.station_db.lock().unwrap_or_else(|e| e.into_inner());
            conn.query_row(
                "SELECT mime_type, file_path FROM session_pages WHERE page_id = ?1",
                params![page_id],
                |r| Ok((r.get(0)?, r.get(1)?)),
            )
            .optional()?
            .ok_or_else(|| AppError::NotFound(format!("Staged Page '{page_id}' not found")))?
        };
        let bytes = std::fs::read(&file_path)?;
        let byte_size = bytes.len();
        Ok(BinaryPayloadDto {
            mime_type,
            data_base64: BASE64_STD.encode(&bytes),
            byte_size,
        })
    }

    pub fn rotate_session_page(
        &self,
        session_id: &str,
        page_id: &str,
        rotation_delta: i32,
    ) -> AppResult<ScanSessionDto> {
        {
            let conn = self.station_db.lock().unwrap_or_else(|e| e.into_inner());
            let current: i64 = conn
                .query_row(
                    "SELECT rotation FROM session_pages WHERE session_id = ?1 AND page_id = ?2",
                    params![session_id, page_id],
                    |r| r.get(0),
                )
                .optional()?
                .ok_or_else(|| AppError::NotFound(format!("Page '{page_id}' not found in session")))?;
            let new_rot = normalize_rotation(current as i32 + rotation_delta)?;
            conn.execute(
                "UPDATE session_pages SET rotation = ?1 WHERE session_id = ?2 AND page_id = ?3",
                params![i64::from(new_rot), session_id, page_id],
            )?;
        }
        let session = self.get_scan_session(session_id)?;
        self.emit_event("scan_session:updated", &session);
        Ok(session)
    }

    pub fn delete_session_page(
        &self,
        session_id: &str,
        page_id: &str,
    ) -> AppResult<ScanSessionDto> {
        let file_path: String = {
            let conn = self.station_db.lock().unwrap_or_else(|e| e.into_inner());
            let fp: String = conn
                .query_row(
                    "SELECT file_path FROM session_pages WHERE session_id = ?1 AND page_id = ?2",
                    params![session_id, page_id],
                    |r| r.get(0),
                )
                .optional()?
                .ok_or_else(|| AppError::NotFound(format!("Page '{page_id}' not found in session")))?;
            conn.execute(
                "DELETE FROM session_pages WHERE session_id = ?1 AND page_id = ?2",
                params![session_id, page_id],
            )?;
            fp
        };
        let _ = std::fs::remove_file(file_path);
        let session = self.get_scan_session(session_id)?;
        self.emit_event("scan_session:updated", &session);
        Ok(session)
    }

    pub fn reorder_session_pages(
        &self,
        session_id: &str,
        ordered_page_ids: &[String],
    ) -> AppResult<ScanSessionDto> {
        {
            let mut conn = self.station_db.lock().unwrap_or_else(|e| e.into_inner());
            let existing: HashSet<String> = {
                let mut stmt = conn.prepare(
                    "SELECT page_id FROM session_pages WHERE session_id = ?1",
                )?;
                let rows = stmt
                    .query_map(params![session_id], |r| r.get::<_, String>(0))?
                    .collect::<Result<Vec<_>, _>>()?;
                rows.into_iter().collect()
            };
            if ordered_page_ids.len() != existing.len() {
                return Err(AppError::InvalidInput(
                    "ordered_page_ids length does not match session page count".to_string(),
                ));
            }
            let mut seen = HashSet::with_capacity(existing.len());
            for pid in ordered_page_ids {
                if !existing.contains(pid) || !seen.insert(pid) {
                    return Err(AppError::InvalidInput(
                        "ordered_page_ids must be an exact permutation of current session pages".to_string(),
                    ));
                }
            }
            let tx = conn.transaction()?;
            for (idx, pid) in ordered_page_ids.iter().enumerate() {
                tx.execute(
                    "UPDATE session_pages SET sequence = ?1 WHERE session_id = ?2 AND page_id = ?3",
                    params![(idx + 1) as i64, session_id, pid],
                )?;
            }
            tx.commit()?;
        }
        let session = self.get_scan_session(session_id)?;
        self.emit_event("scan_session:updated", &session);
        Ok(session)
    }

    pub fn clear_scan_session(&self, session_id: &str) -> AppResult<ScanSessionDto> {
        let paths: Vec<String> = {
            let conn = self.station_db.lock().unwrap_or_else(|e| e.into_inner());
            let mut stmt = conn.prepare("SELECT file_path FROM session_pages WHERE session_id = ?1")?;
            let rows = stmt
                .query_map(params![session_id], |r| r.get::<_, String>(0))?
                .collect::<Result<Vec<_>, _>>()?;
            conn.execute(
                "DELETE FROM session_pages WHERE session_id = ?1",
                params![session_id],
            )?;
            rows
        };
        for p in paths {
            let _ = std::fs::remove_file(p);
        }
        let session = self.get_scan_session(session_id)?;
        self.emit_event("scan_session:updated", &session);
        Ok(session)
    }

    // -------------------------------------------------------------------------
    // Archive Setup, Finalization, Search & Inspection
    // -------------------------------------------------------------------------

    pub fn get_archive_info(&self) -> AppResult<ArchiveInfoDto> {
        let guard = self.archive_db.lock().unwrap_or_else(|e| e.into_inner());
        match guard.as_ref() {
            Some(db) => db.archive_info(),
            None => Ok(ArchiveInfoDto {
                archive_root: None,
                db_exists: false,
                document_count: 0,
                missing_file_count: 0,
            }),
        }
    }

    pub fn set_archive_root(&self, path: &str) -> AppResult<ArchiveInfoDto> {
        let trimmed = path.trim();
        if trimmed.is_empty() {
            return Err(AppError::InvalidInput("Archive root path must not be empty".to_string()));
        }
        let db = ArchiveDb::open(Path::new(trimmed))?;
        let info = db.archive_info()?;
        let missing_report = db.scan_missing_files()?;
        {
            let mut guard = self.archive_db.lock().unwrap_or_else(|e| e.into_inner());
            *guard = Some(db);
        }
        {
            let conn = self.station_db.lock().unwrap_or_else(|e| e.into_inner());
            set_kv(&conn, "archive_root", trimmed)?;
        }
        self.emit_station_status();
        if !missing_report.missing_documents.is_empty() {
            self.emit_event("archive:missing_files_detected", &missing_report);
        }
        Ok(info)
    }

    pub fn archive_scan_session(
        &self,
        req: &ArchiveDocumentRequest,
    ) -> AppResult<ArchivedDocumentDto> {
        let preset = CompressionPreset::from_str_lossy(&req.compression_preset)?;
        let direction = normalize_direction(&req.direction)?;
        if req.subject.trim().is_empty() {
            return Err(AppError::InvalidInput(
                "Document Subject is required".to_string(),
            ));
        }

        // Gather staged pages in requested order.
        let staged = self.load_session_pages_with_files(&req.session_id, req.ordered_page_ids.as_deref())?;
        if staged.is_empty() {
            return Err(AppError::InvalidInput(
                "Scan Session has no Pages to archive".to_string(),
            ));
        }

        let mut inputs = Vec::with_capacity(staged.len());
        for sp in &staged {
            let bytes = std::fs::read(&sp.file_path)?;
            inputs.push(PageInput {
                bytes,
                rotation: sp.rotation,
            });
        }

        // Determine originating Scanner attribution.
        let (scanner_id, scanner_name) = self.resolve_attribution(
            req.archived_by_scanner_id.as_deref(),
            &staged[0].scanner_id,
            &staged[0].scanner_name,
        );

        let doc = {
            let mut guard = self.archive_db.lock().unwrap_or_else(|e| e.into_inner());
            let db = guard.as_mut().ok_or(AppError::ArchiveNotSet)?;

            let rel_path = db.reserve_relative_path(
                &req.ref_number,
                &req.subject,
                &req.document_date,
                direction,
                "pdf",
            )?;
            let abs_pdf = resolve_safe_relative_path(db.root(), &rel_path)?;
            let page_count = build_pdf_to_file(&inputs, preset, &abs_pdf)?;

            if req.export_images {
                let (month_str, stem, _) = build_relative_stem(
                    &req.ref_number,
                    &req.subject,
                    &req.document_date,
                )?;
                for (idx, p) in inputs.iter().enumerate() {
                    let (img_bytes, ext) = export_page_image(&p.bytes, p.rotation, "jpg", preset)?;
                    let img_rel = format!("{month_str}/{direction}/{stem} - p{:02}.{ext}", idx + 1);
                    let img_abs = resolve_safe_relative_path(db.root(), &img_rel)?;
                    let _ = crate::pdf::atomic_write_file(&img_abs, &img_bytes);
                }
            }

            db.insert_document(
                &NewDocumentInput {
                    ref_number: req.ref_number.clone(),
                    subject: req.subject.clone(),
                    document_date: req.document_date.clone(),
                    direction: direction.to_string(),
                    sender_entity: req.sender_entity.clone(),
                    recipient_entity: req.recipient_entity.clone(),
                    tags: req.tags.clone(),
                    notes: req.notes.clone(),
                    archived_by_scanner_id: scanner_id,
                    archived_by_scanner_name: scanner_name,
                },
                &rel_path,
                page_count,
            )?
        };

        // Remove only the archived pages from staging (keeps any new page that arrived mid-archive!).
        {
            let conn = self.station_db.lock().unwrap_or_else(|e| e.into_inner());
            for sp in &staged {
                let _ = conn.execute(
                    "DELETE FROM session_pages WHERE page_id = ?1",
                    params![sp.page_id],
                );
            }
        }
        for sp in staged {
            let _ = std::fs::remove_file(sp.file_path);
        }

        if let Ok(session) = self.get_scan_session(&req.session_id) {
            self.emit_event("scan_session:updated", &session);
        }
        self.emit_event(
            "archive:updated",
            &serde_json::json!({ "document_id": doc.id, "action": "created" }),
        );
        Ok(doc)
    }

    pub fn search_documents(&self, query: &DocumentSearchQuery) -> AppResult<DocumentSearchResultDto> {
        let guard = self.archive_db.lock().unwrap_or_else(|e| e.into_inner());
        let db = guard.as_ref().ok_or(AppError::ArchiveNotSet)?;
        db.search_documents(query)
    }

    pub fn list_entities(&self, query: Option<&str>, limit: Option<usize>) -> AppResult<Vec<EntityDto>> {
        let guard = self.archive_db.lock().unwrap_or_else(|e| e.into_inner());
        let db = guard.as_ref().ok_or(AppError::ArchiveNotSet)?;
        db.list_entities(query, limit)
    }

    pub fn list_tags(&self) -> AppResult<Vec<TagDto>> {
        let guard = self.archive_db.lock().unwrap_or_else(|e| e.into_inner());
        let db = guard.as_ref().ok_or(AppError::ArchiveNotSet)?;
        db.list_tags()
    }

    pub fn get_document(&self, document_id: i64) -> AppResult<ArchivedDocumentDto> {
        let guard = self.archive_db.lock().unwrap_or_else(|e| e.into_inner());
        let db = guard.as_ref().ok_or(AppError::ArchiveNotSet)?;
        db.get_document(document_id)?
            .ok_or_else(|| AppError::NotFound(format!("Document {document_id} not found")))
    }

    pub fn get_document_pdf_bytes(&self, document_id: i64) -> AppResult<BinaryPayloadDto> {
        let abs = self.resolve_document_path(document_id)?;
        if !abs.is_file() {
            return Err(AppError::FileMissing(format!(
                "PDF file missing on disk: {}",
                abs.display()
            )));
        }
        let bytes = std::fs::read(&abs)?;
        let byte_size = bytes.len();
        Ok(BinaryPayloadDto {
            mime_type: "application/pdf".to_string(),
            data_base64: BASE64_STD.encode(&bytes),
            byte_size,
        })
    }

    pub fn scan_missing_files(&self) -> AppResult<MissingFileReportDto> {
        let report = {
            let guard = self.archive_db.lock().unwrap_or_else(|e| e.into_inner());
            let db = guard.as_ref().ok_or(AppError::ArchiveNotSet)?;
            db.scan_missing_files()?
        };
        if !report.missing_documents.is_empty() {
            self.emit_event("archive:missing_files_detected", &report);
        }
        Ok(report)
    }

    pub fn relink_document_file(&self, document_id: i64, new_path: &str) -> AppResult<ArchivedDocumentDto> {
        let doc = {
            let guard = self.archive_db.lock().unwrap_or_else(|e| e.into_inner());
            let db = guard.as_ref().ok_or(AppError::ArchiveNotSet)?;
            db.relink_document_file(document_id, new_path)?
        };
        self.emit_event(
            "archive:updated",
            &serde_json::json!({ "document_id": doc.id, "action": "relinked" }),
        );
        Ok(doc)
    }

    pub fn remove_missing_document(&self, document_id: i64) -> AppResult<()> {
        {
            let guard = self.archive_db.lock().unwrap_or_else(|e| e.into_inner());
            let db = guard.as_ref().ok_or(AppError::ArchiveNotSet)?;
            db.remove_missing_document(document_id)?;
        }
        self.emit_event(
            "archive:updated",
            &serde_json::json!({ "document_id": document_id, "action": "removed" }),
        );
        Ok(())
    }

    pub fn reveal_in_explorer(&self, document_id: i64) -> AppResult<()> {
        let abs = self.resolve_document_path(document_id)?;
        reveal_in_explorer(&abs)
    }

    pub fn reveal_archive_folder(&self) -> AppResult<()> {
        let root = {
            let guard = self.archive_db.lock().unwrap_or_else(|e| e.into_inner());
            let db = guard.as_ref().ok_or(AppError::ArchiveNotSet)?;
            db.root().to_path_buf()
        };
        reveal_in_explorer(&root)
    }

    pub fn print_document(&self, document_id: i64) -> AppResult<()> {
        let abs = self.resolve_document_path(document_id)?;
        print_document(&abs)
    }

    pub fn export_archive_csv(
        &self,
        query: &DocumentSearchQuery,
        output_path: &str,
    ) -> AppResult<CsvExportResultDto> {
        let docs = {
            let guard = self.archive_db.lock().unwrap_or_else(|e| e.into_inner());
            let db = guard.as_ref().ok_or(AppError::ArchiveNotSet)?;
            db.search_all_for_export(query)?
        };
        let (row_count, byte_size) = write_documents_csv(&docs, Path::new(output_path))?;
        Ok(CsvExportResultDto {
            output_path: output_path.to_string(),
            row_count,
            byte_size,
        })
    }

    // -------------------------------------------------------------------------
    // Admin PIN & Guarded Document Mutations
    // -------------------------------------------------------------------------

    fn get_admin_pin_hash(&self) -> AppResult<Option<String>> {
        let conn = self.station_db.lock().unwrap_or_else(|e| e.into_inner());
        get_kv(&conn, "admin_pin_hash")
    }

    fn require_unlocked(&self, unlock_token: &str) -> AppResult<()> {
        let hash = self.get_admin_pin_hash()?;
        self.pin_manager
            .require_unlock_token(hash.as_deref(), unlock_token)
    }

    pub fn get_admin_pin_status(&self) -> AppResult<AdminPinStatusDto> {
        let is_configured = self.get_admin_pin_hash()?.is_some();
        let expiry = self.pin_manager.latest_unlock_expiry();
        Ok(AdminPinStatusDto {
            is_configured,
            is_unlocked: expiry.is_some(),
            unlock_token: None,
            unlocked_until: expiry.map(|d| d.to_rfc3339()),
        })
    }

    pub fn setup_admin_pin(&self, pin: &str) -> AppResult<AdminPinStatusDto> {
        if self.get_admin_pin_hash()?.is_some() {
            return Err(AppError::InvalidInput(
                "Admin PIN is already configured. Use change_admin_pin instead.".to_string(),
            ));
        }
        let hash = hash_pin(pin)?;
        {
            let conn = self.station_db.lock().unwrap_or_else(|e| e.into_inner());
            set_kv(&conn, "admin_pin_hash", &hash)?;
        }
        let (token, expires_at) = self.pin_manager.issue_token();
        let broadcast = AdminPinStatusDto {
            is_configured: true,
            is_unlocked: true,
            unlock_token: None,
            unlocked_until: Some(expires_at.to_rfc3339()),
        };
        self.emit_event("admin_pin:status_changed", &broadcast);
        self.emit_station_status();
        Ok(AdminPinStatusDto {
            is_configured: true,
            is_unlocked: true,
            unlock_token: Some(token),
            unlocked_until: Some(expires_at.to_rfc3339()),
        })
    }

    pub fn unlock_admin_pin(&self, pin: &str) -> AppResult<AdminPinStatusDto> {
        let hash = self
            .get_admin_pin_hash()?
            .ok_or(AppError::PinNotConfigured)?;
        if !verify_pin(pin, &hash) {
            return Err(AppError::PinInvalid);
        }
        let (token, expires_at) = self.pin_manager.issue_token();
        let broadcast = AdminPinStatusDto {
            is_configured: true,
            is_unlocked: true,
            unlock_token: None,
            unlocked_until: Some(expires_at.to_rfc3339()),
        };
        self.emit_event("admin_pin:status_changed", &broadcast);
        self.emit_station_status();
        Ok(AdminPinStatusDto {
            is_configured: true,
            is_unlocked: true,
            unlock_token: Some(token),
            unlocked_until: Some(expires_at.to_rfc3339()),
        })
    }

    pub fn lock_admin_pin(&self) -> AppResult<AdminPinStatusDto> {
        self.pin_manager.revoke_all();
        let is_configured = self.get_admin_pin_hash()?.is_some();
        let dto = AdminPinStatusDto {
            is_configured,
            is_unlocked: false,
            unlock_token: None,
            unlocked_until: None,
        };
        self.emit_event("admin_pin:status_changed", &dto);
        self.emit_station_status();
        Ok(dto)
    }

    pub fn change_admin_pin(&self, current_pin: &str, new_pin: &str) -> AppResult<AdminPinStatusDto> {
        let hash = self
            .get_admin_pin_hash()?
            .ok_or(AppError::PinNotConfigured)?;
        if !verify_pin(current_pin, &hash) {
            return Err(AppError::PinInvalid);
        }
        let new_hash = hash_pin(new_pin)?;
        {
            let conn = self.station_db.lock().unwrap_or_else(|e| e.into_inner());
            set_kv(&conn, "admin_pin_hash", &new_hash)?;
        }
        self.pin_manager.revoke_all();
        let (token, expires_at) = self.pin_manager.issue_token();
        let broadcast = AdminPinStatusDto {
            is_configured: true,
            is_unlocked: true,
            unlock_token: None,
            unlocked_until: Some(expires_at.to_rfc3339()),
        };
        self.emit_event("admin_pin:status_changed", &broadcast);
        self.emit_station_status();
        Ok(AdminPinStatusDto {
            is_configured: true,
            is_unlocked: true,
            unlock_token: Some(token),
            unlocked_until: Some(expires_at.to_rfc3339()),
        })
    }

    pub fn update_document_metadata(
        &self,
        req: &UpdateDocumentMetadataRequest,
    ) -> AppResult<ArchivedDocumentDto> {
        self.require_unlocked(&req.unlock_token)?;
        let doc = {
            let mut guard = self.archive_db.lock().unwrap_or_else(|e| e.into_inner());
            let db = guard.as_mut().ok_or(AppError::ArchiveNotSet)?;
            db.update_document_metadata(
                req.document_id,
                &UpdateDocumentInput {
                    ref_number: req.ref_number.clone(),
                    subject: req.subject.clone(),
                    document_date: req.document_date.clone(),
                    direction: req.direction.clone(),
                    sender_entity: req.sender_entity.clone(),
                    recipient_entity: req.recipient_entity.clone(),
                    tags: req.tags.clone(),
                    notes: req.notes.clone(),
                    move_file_if_renamed: req.move_file_if_renamed.unwrap_or(true),
                },
            )?
        };
        self.emit_event(
            "archive:updated",
            &serde_json::json!({ "document_id": doc.id, "action": "updated" }),
        );
        Ok(doc)
    }

    pub fn edit_document_pages_append(
        &self,
        req: &AppendDocumentPagesRequest,
    ) -> AppResult<ArchivedDocumentDto> {
        self.require_unlocked(&req.unlock_token)?;
        let preset = CompressionPreset::from_str_lossy(
            req.compression_preset.as_deref().unwrap_or("balanced"),
        )?;

        let abs_pdf = self.resolve_document_path(req.document_id)?;
        if !abs_pdf.is_file() {
            return Err(AppError::FileMissing("Document PDF missing on disk".to_string()));
        }

        let mut image_pages: Vec<PageInput> = Vec::new();
        let mut session_page_ids_used: Vec<(String, String)> = Vec::new();

        if let Some(ref page_ids) = req.source_session_page_ids {
            for pid in page_ids {
                let (fp, rot): (String, i64) = {
                    let conn = self.station_db.lock().unwrap_or_else(|e| e.into_inner());
                    conn.query_row(
                        "SELECT file_path, rotation FROM session_pages WHERE page_id = ?1",
                        params![pid],
                        |r| Ok((r.get(0)?, r.get(1)?)),
                    )
                    .optional()?
                    .ok_or_else(|| AppError::NotFound(format!("Staged Page '{pid}' not found")))?
                };
                let bytes = std::fs::read(&fp)?;
                image_pages.push(PageInput {
                    bytes,
                    rotation: normalize_rotation(rot as i32)?,
                });
                session_page_ids_used.push((pid.clone(), fp));
            }
        }

        let mut pdf_files: Vec<PathBuf> = Vec::new();
        if let Some(ref paths) = req.source_file_paths {
            for p_str in paths {
                let p = PathBuf::from(p_str.trim());
                if !p.is_file() {
                    return Err(AppError::FileMissing(format!(
                        "Source file '{}' not found",
                        p.display()
                    )));
                }
                let ext = p
                    .extension()
                    .and_then(|e| e.to_str())
                    .unwrap_or("")
                    .to_ascii_lowercase();
                if ext == "pdf" {
                    pdf_files.push(p);
                } else {
                    let bytes = std::fs::read(&p)?;
                    image_pages.push(PageInput { bytes, rotation: 0 });
                }
            }
        }

        if image_pages.is_empty() && pdf_files.is_empty() {
            return Err(AppError::InvalidInput(
                "No source Pages or files provided to append".to_string(),
            ));
        }

        if !image_pages.is_empty() {
            append_images_to_pdf(&abs_pdf, &image_pages, preset)?;
        }
        for src_pdf in &pdf_files {
            append_pdf_to_pdf(&abs_pdf, src_pdf)?;
        }

        let new_count = pdf_page_count(&abs_pdf)?;

        // Clean up appended staged pages from Station staging DB.
        if !session_page_ids_used.is_empty() {
            let conn = self.station_db.lock().unwrap_or_else(|e| e.into_inner());
            for (pid, _) in &session_page_ids_used {
                let _ = conn.execute("DELETE FROM session_pages WHERE page_id = ?1", params![pid]);
            }
            drop(conn);
            for (_, fp) in session_page_ids_used {
                let _ = std::fs::remove_file(fp);
            }
        }

        let doc = {
            let guard = self.archive_db.lock().unwrap_or_else(|e| e.into_inner());
            let db = guard.as_ref().ok_or(AppError::ArchiveNotSet)?;
            db.update_document_page_count(req.document_id, new_count)?
        };
        self.emit_event(
            "archive:updated",
            &serde_json::json!({ "document_id": doc.id, "action": "updated" }),
        );
        Ok(doc)
    }

    pub fn edit_document_pages_delete(
        &self,
        req: &DeleteDocumentPagesRequest,
    ) -> AppResult<ArchivedDocumentDto> {
        self.require_unlocked(&req.unlock_token)?;
        let abs_pdf = self.resolve_document_path(req.document_id)?;
        if !abs_pdf.is_file() {
            return Err(AppError::FileMissing("Document PDF missing on disk".to_string()));
        }
        // Convert 0-based IPC indices to 1-based lopdf page numbers.
        let pages_1: Vec<u32> = req
            .page_indices
            .iter()
            .map(|&i| (i as u32).saturating_add(1))
            .collect();
        let new_count = delete_pdf_pages(&abs_pdf, &pages_1)?;
        let doc = {
            let guard = self.archive_db.lock().unwrap_or_else(|e| e.into_inner());
            let db = guard.as_ref().ok_or(AppError::ArchiveNotSet)?;
            db.update_document_page_count(req.document_id, new_count)?
        };
        self.emit_event(
            "archive:updated",
            &serde_json::json!({ "document_id": doc.id, "action": "updated" }),
        );
        Ok(doc)
    }

    pub fn edit_document_pages_reorder(
        &self,
        req: &ReorderDocumentPagesRequest,
    ) -> AppResult<ArchivedDocumentDto> {
        self.require_unlocked(&req.unlock_token)?;
        let abs_pdf = self.resolve_document_path(req.document_id)?;
        if !abs_pdf.is_file() {
            return Err(AppError::FileMissing("Document PDF missing on disk".to_string()));
        }
        let order_1: Vec<u32> = req
            .ordered_page_indices
            .iter()
            .map(|&i| (i as u32).saturating_add(1))
            .collect();
        let new_count = reorder_pdf_pages(&abs_pdf, &order_1)?;
        let doc = {
            let guard = self.archive_db.lock().unwrap_or_else(|e| e.into_inner());
            let db = guard.as_ref().ok_or(AppError::ArchiveNotSet)?;
            db.update_document_page_count(req.document_id, new_count)?
        };
        self.emit_event(
            "archive:updated",
            &serde_json::json!({ "document_id": doc.id, "action": "updated" }),
        );
        Ok(doc)
    }

    pub fn delete_document(
        &self,
        document_id: i64,
        unlock_token: &str,
        delete_file: bool,
    ) -> AppResult<()> {
        self.require_unlocked(unlock_token)?;
        {
            let guard = self.archive_db.lock().unwrap_or_else(|e| e.into_inner());
            let db = guard.as_ref().ok_or(AppError::ArchiveNotSet)?;
            db.delete_document(document_id, delete_file)?;
        }
        self.emit_event(
            "archive:updated",
            &serde_json::json!({ "document_id": document_id, "action": "deleted" }),
        );
        Ok(())
    }

    // -------------------------------------------------------------------------
    // Helpers
    // -------------------------------------------------------------------------

    fn resolve_document_path(&self, document_id: i64) -> AppResult<PathBuf> {
        let guard = self.archive_db.lock().unwrap_or_else(|e| e.into_inner());
        let db = guard.as_ref().ok_or(AppError::ArchiveNotSet)?;
        let doc = db
            .get_document(document_id)?
            .ok_or_else(|| AppError::NotFound(format!("Document {document_id} not found")))?;
        db.resolve_document_abs_path(&doc)
    }

    fn resolve_attribution(
        &self,
        explicit_id: Option<&str>,
        fallback_id: &str,
        fallback_name: &str,
    ) -> (String, String) {
        let sid = explicit_id
            .map(str::trim)
            .filter(|s| !s.is_empty())
            .unwrap_or(fallback_id)
            .to_string();
        let name = self
            .station_db
            .lock()
            .ok()
            .and_then(|c| {
                c.query_row(
                    "SELECT scanner_name FROM scanners WHERE scanner_id = ?1",
                    params![sid],
                    |r| r.get::<_, String>(0),
                )
                .ok()
            })
            .unwrap_or_else(|| fallback_name.to_string());
        (sid, name)
    }

    fn load_session_pages_with_files(
        &self,
        session_id: &str,
        ordered_page_ids: Option<&[String]>,
    ) -> AppResult<Vec<StagedPageRow>> {
        let conn = self.station_db.lock().unwrap_or_else(|e| e.into_inner());
        let mut stmt = conn.prepare(
            r#"SELECT page_id, scanner_id, scanner_name, rotation, file_path
               FROM session_pages
               WHERE session_id = ?1
               ORDER BY sequence ASC, received_at ASC"#,
        )?;
        let mut rows: Vec<StagedPageRow> = stmt
            .query_map(params![session_id], |r| {
                Ok(StagedPageRow {
                    page_id: r.get(0)?,
                    scanner_id: r.get(1)?,
                    scanner_name: r.get(2)?,
                    rotation: r.get::<_, i64>(3)?.rem_euclid(360) as u16,
                    file_path: r.get(4)?,
                })
            })?
            .collect::<Result<Vec<_>, _>>()?;

        if let Some(order) = ordered_page_ids {
            if !order.is_empty() {
                let mut map: HashMap<String, StagedPageRow> =
                    rows.drain(..).map(|r| (r.page_id.clone(), r)).collect();
                let mut reordered = Vec::with_capacity(order.len());
                for pid in order {
                    let row = map.remove(pid).ok_or_else(|| {
                        AppError::NotFound(format!("Page '{pid}' not found in session '{session_id}'"))
                    })?;
                    reordered.push(row);
                }
                rows = reordered;
            }
        }
        Ok(rows)
    }
}

struct StagedPageRow {
    page_id: String,
    scanner_id: String,
    scanner_name: String,
    rotation: u16,
    file_path: String,
}

fn init_station_schema(conn: &Connection) -> AppResult<()> {
    conn.execute_batch(
        r#"
        CREATE TABLE IF NOT EXISTS config (
            key TEXT PRIMARY KEY,
            value TEXT NOT NULL
        );

        CREATE TABLE IF NOT EXISTS scanners (
            scanner_id TEXT PRIMARY KEY,
            scanner_name TEXT NOT NULL,
            status TEXT NOT NULL CHECK (status IN ('pending', 'approved', 'rejected', 'kicked')),
            last_seen_at TEXT,
            approved_at TEXT
        );

        CREATE TABLE IF NOT EXISTS session_pages (
            page_id TEXT PRIMARY KEY,
            session_id TEXT NOT NULL,
            scanner_id TEXT NOT NULL,
            scanner_name TEXT NOT NULL,
            sequence INTEGER NOT NULL,
            rotation INTEGER NOT NULL DEFAULT 0,
            mime_type TEXT NOT NULL,
            byte_size INTEGER NOT NULL,
            file_path TEXT NOT NULL,
            received_at TEXT NOT NULL
        );

        CREATE TABLE IF NOT EXISTS page_acks (
            page_id TEXT PRIMARY KEY,
            scanner_id TEXT NOT NULL,
            session_id TEXT NOT NULL,
            sequence INTEGER NOT NULL,
            received_at TEXT NOT NULL
        );

        CREATE INDEX IF NOT EXISTS idx_session_pages_session ON session_pages(session_id, sequence);
        "#,
    )?;
    Ok(())
}

fn get_kv(conn: &Connection, key: &str) -> AppResult<Option<String>> {
    Ok(conn
        .query_row("SELECT value FROM config WHERE key = ?1", params![key], |r| {
            r.get(0)
        })
        .optional()?)
}

fn set_kv(conn: &Connection, key: &str, value: &str) -> AppResult<()> {
    conn.execute(
        "INSERT INTO config (key, value) VALUES (?1, ?2) ON CONFLICT(key) DO UPDATE SET value = excluded.value",
        params![key, value],
    )?;
    Ok(())
}

pub fn generate_pairing_token() -> String {
    let mut raw = [0u8; 16];
    OsRng.fill_bytes(&mut raw);
    format!("archiveit_tok_{}", hex_encode(&raw))
}

pub fn detect_lan_ip() -> String {
    match local_ip_address::local_ip() {
        Ok(std::net::IpAddr::V4(ip)) if !ip.is_loopback() => ip.to_string(),
        _ => "127.0.0.1".to_string(),
    }
}
