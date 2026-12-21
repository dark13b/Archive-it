use crate::error::{AppError, AppResult};
use crate::sanitizer::{
    normalize_db_relative_path, normalize_direction, resolve_safe_relative_path,
    to_archive_relative_path, unique_archive_relative_path, validate_date_and_month,
};
use chrono::Utc;
use rusqlite::{params, Connection, OptionalExtension};
use serde::{Deserialize, Serialize};
use std::collections::HashMap;
use std::path::{Path, PathBuf};

pub const ARCHIVE_DB_FILENAME: &str = "archive-it.db";
pub const LEGACY_ARCHIVE_DB_FILENAME: &str = "arshfa.db";

/// Exact DTO matching `protocol/tauri-ipc.md` §2.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ArchivedDocumentDto {
    pub id: i64,
    pub ref_number: String,
    pub subject: String,
    pub document_date: String,
    pub direction: String,
    pub sender_entity: String,
    pub recipient_entity: String,
    pub tags: Vec<String>,
    pub notes: String,
    pub relative_path: String,
    pub file_exists: bool,
    pub page_count: usize,
    pub archived_by_scanner_id: String,
    pub archived_by_scanner_name: String,
    pub created_at: String,
    pub updated_at: String,
}

#[derive(Debug, Clone, Default, Serialize, Deserialize)]
pub struct DocumentSearchQuery {
    pub text: Option<String>,
    pub ref_number: Option<String>,
    pub subject: Option<String>,
    pub date_from: Option<String>,
    pub date_to: Option<String>,
    pub direction: Option<String>,
    pub entity: Option<String>,
    pub tags: Option<Vec<String>>,
    pub scanner_id: Option<String>,
    pub missing_only: Option<bool>,
    pub limit: Option<usize>,
    pub offset: Option<usize>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct DocumentSearchResultDto {
    pub documents: Vec<ArchivedDocumentDto>,
    pub total: usize,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct EntityDto {
    pub id: i64,
    pub name: String,
    pub usage_count: i64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct TagDto {
    pub id: i64,
    pub name: String,
    pub usage_count: i64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct MissingFileReportDto {
    pub scanned_count: usize,
    pub missing_documents: Vec<ArchivedDocumentDto>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ArchiveInfoDto {
    pub archive_root: Option<String>,
    pub db_exists: bool,
    pub document_count: usize,
    pub missing_file_count: usize,
}

#[derive(Debug, Clone)]
pub struct NewDocumentInput {
    pub ref_number: String,
    pub subject: String,
    pub document_date: String,
    pub direction: String,
    pub sender_entity: String,
    pub recipient_entity: String,
    pub tags: Vec<String>,
    pub notes: String,
    pub archived_by_scanner_id: String,
    pub archived_by_scanner_name: String,
}

#[derive(Debug, Clone)]
pub struct UpdateDocumentInput {
    pub ref_number: String,
    pub subject: String,
    pub document_date: String,
    pub direction: String,
    pub sender_entity: String,
    pub recipient_entity: String,
    pub tags: Vec<String>,
    pub notes: String,
    pub move_file_if_renamed: bool,
}

/// Portable Archive database living directly at `<ArchiveRoot>/archive-it.db`.
/// Transparently opens legacy `<ArchiveRoot>/arshfa.db` if present and `archive-it.db` does not exist yet.
/// Stores ONLY forward-slash relative paths so moving/copying the Archive folder works everywhere.
pub struct ArchiveDb {
    root: PathBuf,
    db_path: PathBuf,
    conn: Connection,
}

impl ArchiveDb {
    pub fn open(archive_root: &Path) -> AppResult<Self> {
        std::fs::create_dir_all(archive_root)?;
        let primary_path = archive_root.join(ARCHIVE_DB_FILENAME);
        let legacy_path = archive_root.join(LEGACY_ARCHIVE_DB_FILENAME);
        let db_path = if !primary_path.is_file() && legacy_path.is_file() {
            legacy_path
        } else {
            primary_path
        };
        let conn = Connection::open(&db_path)?;
        // DELETE journal mode keeps 100% of committed data inside the single DB file
        // (no sidecar `-wal`/`-shm` files) so users can safely copy/paste the Archive folder anytime.
        conn.pragma_update(None, "journal_mode", "DELETE")?;
        conn.pragma_update(None, "synchronous", "FULL")?;
        conn.pragma_update(None, "foreign_keys", "ON")?;
        conn.pragma_update(None, "busy_timeout", 5000)?;
        let db = Self {
            root: archive_root.to_path_buf(),
            db_path,
            conn,
        };
        db.init_schema()?;
        Ok(db)
    }

    pub fn db_path(&self) -> &Path {
        &self.db_path
    }

    pub fn root(&self) -> &Path {
        &self.root
    }

    fn init_schema(&self) -> AppResult<()> {
        self.conn.execute_batch(
            r#"
            CREATE TABLE IF NOT EXISTS documents (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                ref_number TEXT NOT NULL,
                subject TEXT NOT NULL,
                document_date TEXT NOT NULL,
                direction TEXT NOT NULL CHECK (direction IN ('وارد', 'صادر', 'داخلي')),
                sender_entity TEXT NOT NULL DEFAULT '',
                recipient_entity TEXT NOT NULL DEFAULT '',
                notes TEXT NOT NULL DEFAULT '',
                relative_path TEXT NOT NULL UNIQUE,
                page_count INTEGER NOT NULL DEFAULT 1,
                archived_by_scanner_id TEXT NOT NULL DEFAULT '',
                archived_by_scanner_name TEXT NOT NULL DEFAULT '',
                created_at TEXT NOT NULL,
                updated_at TEXT NOT NULL
            );

            CREATE TABLE IF NOT EXISTS entities (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                name TEXT NOT NULL UNIQUE COLLATE NOCASE,
                usage_count INTEGER NOT NULL DEFAULT 1,
                last_used_at TEXT NOT NULL
            );

            CREATE TABLE IF NOT EXISTS tags (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                name TEXT NOT NULL UNIQUE COLLATE NOCASE
            );

            CREATE TABLE IF NOT EXISTS document_tags (
                document_id INTEGER NOT NULL,
                tag_id INTEGER NOT NULL,
                PRIMARY KEY (document_id, tag_id),
                FOREIGN KEY (document_id) REFERENCES documents(id) ON DELETE CASCADE,
                FOREIGN KEY (tag_id) REFERENCES tags(id) ON DELETE CASCADE
            );

            CREATE INDEX IF NOT EXISTS idx_documents_date ON documents(document_date);
            CREATE INDEX IF NOT EXISTS idx_documents_direction ON documents(direction);
            CREATE INDEX IF NOT EXISTS idx_documents_ref ON documents(ref_number);
            CREATE INDEX IF NOT EXISTS idx_documents_scanner ON documents(archived_by_scanner_id);
            "#,
        )?;
        Ok(())
    }

    pub fn reserve_relative_path(
        &self,
        ref_number: &str,
        subject: &str,
        document_date: &str,
        direction: &str,
        ext: &str,
    ) -> AppResult<String> {
        unique_archive_relative_path(
            &self.root,
            ref_number,
            subject,
            document_date,
            direction,
            ext,
            |rel| self.relative_path_exists(rel),
        )
    }

    fn relative_path_exists(&self, rel: &str) -> bool {
        let normalized = normalize_db_relative_path(rel);
        self.conn
            .query_row(
                "SELECT 1 FROM documents WHERE relative_path = ?1 LIMIT 1",
                params![normalized],
                |_| Ok(true),
            )
            .optional()
            .unwrap_or(None)
            .unwrap_or(false)
    }

    pub fn insert_document(
        &mut self,
        input: &NewDocumentInput,
        relative_path: &str,
        page_count: usize,
    ) -> AppResult<ArchivedDocumentDto> {
        let direction = normalize_direction(&input.direction)?;
        let (date_str, _) = validate_date_and_month(&input.document_date)?;
        let subject = input.subject.trim();
        let ref_number = input.ref_number.trim();
        if subject.is_empty() {
            return Err(AppError::InvalidInput("Document Subject must not be empty".to_string()));
        }
        let _ = resolve_safe_relative_path(&self.root, relative_path)?;
        let db_rel = normalize_db_relative_path(relative_path);
        let now = Utc::now().to_rfc3339();
        let sender = input.sender_entity.trim().to_string();
        let recipient = input.recipient_entity.trim().to_string();
        let notes = input.notes.trim().to_string();
        let scanner_id = input.archived_by_scanner_id.trim().to_string();
        let scanner_name = input.archived_by_scanner_name.trim().to_string();

        let tx = self.conn.transaction()?;
        tx.execute(
            r#"INSERT INTO documents (
                ref_number, subject, document_date, direction,
                sender_entity, recipient_entity, notes, relative_path,
                page_count, archived_by_scanner_id, archived_by_scanner_name,
                created_at, updated_at
            ) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13)"#,
            params![
                ref_number,
                subject,
                date_str,
                direction,
                sender,
                recipient,
                notes,
                db_rel,
                page_count as i64,
                scanner_id,
                scanner_name,
                now,
                now
            ],
        )?;
        let doc_id = tx.last_insert_rowid();

        if !sender.is_empty() {
            upsert_entity_tx(&tx, &sender, &now)?;
        }
        if !recipient.is_empty() {
            upsert_entity_tx(&tx, &recipient, &now)?;
        }
        set_document_tags_tx(&tx, doc_id, &input.tags)?;
        tx.commit()?;

        self.get_document(doc_id)?
            .ok_or_else(|| AppError::NotFound("Inserted document could not be loaded".to_string()))
    }

    pub fn get_document(&self, id: i64) -> AppResult<Option<ArchivedDocumentDto>> {
        let mut stmt = self.conn.prepare(
            r#"SELECT id, ref_number, subject, document_date, direction,
                      sender_entity, recipient_entity, notes, relative_path,
                      page_count, archived_by_scanner_id, archived_by_scanner_name,
                      created_at, updated_at
               FROM documents WHERE id = ?1"#,
        )?;
        let row_opt = stmt
            .query_row(params![id], |row| {
                Ok(DocumentRow {
                    id: row.get(0)?,
                    ref_number: row.get(1)?,
                    subject: row.get(2)?,
                    document_date: row.get(3)?,
                    direction: row.get(4)?,
                    sender_entity: row.get(5)?,
                    recipient_entity: row.get(6)?,
                    notes: row.get(7)?,
                    relative_path: row.get(8)?,
                    page_count: row.get::<_, i64>(9)?.max(0) as usize,
                    archived_by_scanner_id: row.get(10)?,
                    archived_by_scanner_name: row.get(11)?,
                    created_at: row.get(12)?,
                    updated_at: row.get(13)?,
                })
            })
            .optional()?;

        match row_opt {
            Some(r) => {
                let tags = self.get_tags_for_document(r.id)?;
                let exists = self.file_exists_on_disk(&r.relative_path);
                Ok(Some(r.into_dto(tags, exists)))
            }
            None => Ok(None),
        }
    }

    pub fn resolve_document_abs_path(&self, doc: &ArchivedDocumentDto) -> AppResult<PathBuf> {
        resolve_safe_relative_path(&self.root, &doc.relative_path)
    }

    fn file_exists_on_disk(&self, relative_path: &str) -> bool {
        match resolve_safe_relative_path(&self.root, relative_path) {
            Ok(abs) => abs.is_file(),
            Err(_) => false,
        }
    }

    fn get_tags_for_document(&self, doc_id: i64) -> AppResult<Vec<String>> {
        let mut stmt = self.conn.prepare(
            r#"SELECT t.name FROM tags t
               INNER JOIN document_tags dt ON dt.tag_id = t.id
               WHERE dt.document_id = ?1
               ORDER BY t.name ASC"#,
        )?;
        let iter = stmt.query_map(params![doc_id], |row| row.get::<_, String>(0))?;
        let mut tags = Vec::new();
        for t in iter {
            tags.push(t?);
        }
        Ok(tags)
    }

    pub fn search_documents(&self, filter: &DocumentSearchQuery) -> AppResult<DocumentSearchResultDto> {
        self.search_documents_internal(filter, true)
    }

    pub fn search_all_for_export(&self, filter: &DocumentSearchQuery) -> AppResult<Vec<ArchivedDocumentDto>> {
        Ok(self.search_documents_internal(filter, false)?.documents)
    }

    fn search_documents_internal(
        &self,
        filter: &DocumentSearchQuery,
        apply_limit: bool,
    ) -> AppResult<DocumentSearchResultDto> {
        let mut sql = String::from(
            r#"SELECT DISTINCT d.id, d.ref_number, d.subject, d.document_date, d.direction,
                      d.sender_entity, d.recipient_entity, d.notes, d.relative_path,
                      d.page_count, d.archived_by_scanner_id, d.archived_by_scanner_name,
                      d.created_at, d.updated_at
               FROM documents d
               LEFT JOIN document_tags dt ON dt.document_id = d.id
               LEFT JOIN tags t ON t.id = dt.tag_id
               WHERE 1=1"#,
        );
        let mut values: Vec<rusqlite::types::Value> = Vec::new();

        if let Some(q) = clean_opt(filter.text.as_deref()) {
            let pat = format!("%{}%", escape_like(&q));
            sql.push_str(
                " AND (d.subject LIKE ? ESCAPE '\\' OR d.ref_number LIKE ? ESCAPE '\\' OR d.sender_entity LIKE ? ESCAPE '\\' OR d.recipient_entity LIKE ? ESCAPE '\\' OR d.notes LIKE ? ESCAPE '\\' OR COALESCE(t.name,'') LIKE ? ESCAPE '\\' OR d.archived_by_scanner_name LIKE ? ESCAPE '\\')",
            );
            for _ in 0..7 {
                values.push(pat.clone().into());
            }
        }
        if let Some(r) = clean_opt(filter.ref_number.as_deref()) {
            sql.push_str(" AND d.ref_number LIKE ? ESCAPE '\\'");
            values.push(format!("%{}%", escape_like(&r)).into());
        }
        if let Some(s) = clean_opt(filter.subject.as_deref()) {
            sql.push_str(" AND d.subject LIKE ? ESCAPE '\\'");
            values.push(format!("%{}%", escape_like(&s)).into());
        }
        if let Some(df) = clean_opt(filter.date_from.as_deref()) {
            sql.push_str(" AND d.document_date >= ?");
            values.push(df.into());
        }
        if let Some(dt) = clean_opt(filter.date_to.as_deref()) {
            sql.push_str(" AND d.document_date <= ?");
            values.push(dt.into());
        }
        if let Some(dir) = clean_opt(filter.direction.as_deref()) {
            if let Ok(canon) = normalize_direction(&dir) {
                sql.push_str(" AND d.direction = ?");
                values.push(canon.to_string().into());
            } else {
                return Ok(DocumentSearchResultDto {
                    documents: Vec::new(),
                    total: 0,
                });
            }
        }
        if let Some(ent) = clean_opt(filter.entity.as_deref()) {
            let pat = format!("%{}%", escape_like(&ent));
            sql.push_str(" AND (d.sender_entity LIKE ? ESCAPE '\\' OR d.recipient_entity LIKE ? ESCAPE '\\')");
            values.push(pat.clone().into());
            values.push(pat.into());
        }
        if let Some(ref tags) = filter.tags {
            for raw_tag in tags {
                let tag = raw_tag.trim();
                if tag.is_empty() {
                    continue;
                }
                sql.push_str(
                    " AND EXISTS (SELECT 1 FROM document_tags dt2 INNER JOIN tags t2 ON t2.id = dt2.tag_id WHERE dt2.document_id = d.id AND t2.name = ? COLLATE NOCASE)",
                );
                values.push(tag.to_string().into());
            }
        }
        if let Some(sc) = clean_opt(filter.scanner_id.as_deref()) {
            sql.push_str(" AND d.archived_by_scanner_id = ?");
            values.push(sc.into());
        }

        sql.push_str(" ORDER BY d.document_date DESC, d.created_at DESC, d.id DESC");

        let mut stmt = self.conn.prepare(&sql)?;
        let rows = stmt
            .query_map(rusqlite::params_from_iter(values), |row| {
                Ok(DocumentRow {
                    id: row.get(0)?,
                    ref_number: row.get(1)?,
                    subject: row.get(2)?,
                    document_date: row.get(3)?,
                    direction: row.get(4)?,
                    sender_entity: row.get(5)?,
                    recipient_entity: row.get(6)?,
                    notes: row.get(7)?,
                    relative_path: row.get(8)?,
                    page_count: row.get::<_, i64>(9)?.max(0) as usize,
                    archived_by_scanner_id: row.get(10)?,
                    archived_by_scanner_name: row.get(11)?,
                    created_at: row.get(12)?,
                    updated_at: row.get(13)?,
                })
            })?
            .collect::<Result<Vec<_>, _>>()?;

        let tags_map = self.load_all_tags_map()?;
        let missing_only = filter.missing_only.unwrap_or(false);

        let mut all_matched = Vec::with_capacity(rows.len());
        for r in rows {
            let exists = self.file_exists_on_disk(&r.relative_path);
            if missing_only && exists {
                continue;
            }
            let tags = tags_map.get(&r.id).cloned().unwrap_or_default();
            all_matched.push(r.into_dto(tags, exists));
        }

        let total = all_matched.len();
        let documents = if apply_limit {
            let offset = filter.offset.unwrap_or(0);
            let limit = filter.limit.unwrap_or(100).clamp(1, 500);
            all_matched.into_iter().skip(offset).take(limit).collect()
        } else {
            all_matched
        };

        Ok(DocumentSearchResultDto { documents, total })
    }

    fn load_all_tags_map(&self) -> AppResult<HashMap<i64, Vec<String>>> {
        let mut stmt = self.conn.prepare(
            r#"SELECT dt.document_id, t.name FROM document_tags dt
               INNER JOIN tags t ON t.id = dt.tag_id
               ORDER BY t.name ASC"#,
        )?;
        let mut map: HashMap<i64, Vec<String>> = HashMap::new();
        let rows = stmt.query_map([], |row| Ok((row.get::<_, i64>(0)?, row.get::<_, String>(1)?)))?;
        for row in rows {
            let (doc_id, tag) = row?;
            map.entry(doc_id).or_default().push(tag);
        }
        Ok(map)
    }

    pub fn update_document_metadata(
        &mut self,
        id: i64,
        input: &UpdateDocumentInput,
    ) -> AppResult<ArchivedDocumentDto> {
        let existing = self
            .get_document(id)?
            .ok_or_else(|| AppError::NotFound(format!("Document {id} not found")))?;
        let direction = normalize_direction(&input.direction)?;
        let (date_str, _) = validate_date_and_month(&input.document_date)?;
        let subject = input.subject.trim();
        let ref_number = input.ref_number.trim();
        if subject.is_empty() {
            return Err(AppError::InvalidInput(
                "Document Subject must not be empty".to_string(),
            ));
        }

        let needs_move = input.move_file_if_renamed
            && (existing.subject != subject
                || existing.ref_number != ref_number
                || existing.document_date != date_str
                || existing.direction != direction);

        let new_rel_path = if needs_move {
            let ext = Path::new(&existing.relative_path)
                .extension()
                .and_then(|e| e.to_str())
                .unwrap_or("pdf");
            let candidate = unique_archive_relative_path(
                &self.root,
                ref_number,
                subject,
                &date_str,
                direction,
                ext,
                |rel| rel != existing.relative_path && self.relative_path_exists(rel),
            )?;
            let old_abs = resolve_safe_relative_path(&self.root, &existing.relative_path)?;
            let new_abs = resolve_safe_relative_path(&self.root, &candidate)?;
            if old_abs.is_file() && old_abs != new_abs {
                if let Some(parent) = new_abs.parent() {
                    std::fs::create_dir_all(parent)?;
                }
                std::fs::rename(&old_abs, &new_abs)?;
            }
            candidate
        } else {
            existing.relative_path.clone()
        };

        let now = Utc::now().to_rfc3339();
        let sender = input.sender_entity.trim().to_string();
        let recipient = input.recipient_entity.trim().to_string();
        let notes = input.notes.trim().to_string();

        let tx = self.conn.transaction()?;
        tx.execute(
            r#"UPDATE documents
               SET ref_number = ?1, subject = ?2, document_date = ?3, direction = ?4,
                   sender_entity = ?5, recipient_entity = ?6, notes = ?7,
                   relative_path = ?8, updated_at = ?9
               WHERE id = ?10"#,
            params![
                ref_number,
                subject,
                date_str,
                direction,
                sender,
                recipient,
                notes,
                normalize_db_relative_path(&new_rel_path),
                now,
                id
            ],
        )?;
        if !sender.is_empty() {
            upsert_entity_tx(&tx, &sender, &now)?;
        }
        if !recipient.is_empty() {
            upsert_entity_tx(&tx, &recipient, &now)?;
        }
        set_document_tags_tx(&tx, id, &input.tags)?;
        tx.commit()?;

        self.get_document(id)?
            .ok_or_else(|| AppError::NotFound(format!("Document {id} missing after update")))
    }

    pub fn update_document_page_count(
        &self,
        id: i64,
        page_count: usize,
    ) -> AppResult<ArchivedDocumentDto> {
        let now = Utc::now().to_rfc3339();
        let affected = self.conn.execute(
            "UPDATE documents SET page_count = ?1, updated_at = ?2 WHERE id = ?3",
            params![page_count as i64, now, id],
        )?;
        if affected == 0 {
            return Err(AppError::NotFound(format!("Document {id} not found")));
        }
        self.get_document(id)?
            .ok_or_else(|| AppError::NotFound(format!("Document {id} not found")))
    }

    pub fn delete_document(&self, id: i64, delete_file: bool) -> AppResult<ArchivedDocumentDto> {
        let doc = self
            .get_document(id)?
            .ok_or_else(|| AppError::NotFound(format!("Document {id} not found")))?;
        self.conn
            .execute("DELETE FROM documents WHERE id = ?1", params![id])?;
        if delete_file {
            if let Ok(abs) = resolve_safe_relative_path(&self.root, &doc.relative_path) {
                if abs.is_file() {
                    std::fs::remove_file(&abs)?;
                }
            }
        }
        Ok(doc)
    }

    pub fn scan_missing_files(&self) -> AppResult<MissingFileReportDto> {
        let mut stmt = self.conn.prepare("SELECT id, relative_path FROM documents")?;
        let rows = stmt
            .query_map([], |r| Ok((r.get::<_, i64>(0)?, r.get::<_, String>(1)?)))?
            .collect::<Result<Vec<_>, _>>()?;
        let scanned_count = rows.len();
        let mut missing_documents = Vec::new();
        for (id, rel) in rows {
            if !self.file_exists_on_disk(&rel) {
                if let Some(doc) = self.get_document(id)? {
                    missing_documents.push(doc);
                }
            }
        }
        Ok(MissingFileReportDto {
            scanned_count,
            missing_documents,
        })
    }

    pub fn remove_missing_document(&self, id: i64) -> AppResult<ArchivedDocumentDto> {
        let doc = self
            .get_document(id)?
            .ok_or_else(|| AppError::NotFound(format!("Document {id} not found")))?;
        if doc.file_exists {
            return Err(AppError::InvalidInput(
                "Document file exists on disk; unlock Admin PIN to edit or delete it".to_string(),
            ));
        }
        self.conn
            .execute("DELETE FROM documents WHERE id = ?1", params![id])?;
        Ok(doc)
    }

    pub fn relink_document_file(&self, id: i64, new_path_str: &str) -> AppResult<ArchivedDocumentDto> {
        let doc = self
            .get_document(id)?
            .ok_or_else(|| AppError::NotFound(format!("Document {id} not found")))?;
        if doc.file_exists {
            return Err(AppError::InvalidInput(
                "Document file exists on disk; unlock Admin PIN to edit or relink it".to_string(),
            ));
        }

        let candidate = Path::new(new_path_str.trim());
        let new_rel = if candidate.is_absolute() {
            if !candidate.is_file() {
                return Err(AppError::FileMissing(format!(
                    "Target file '{}' does not exist",
                    candidate.display()
                )));
            }
            match to_archive_relative_path(&self.root, candidate) {
                Ok(rel) => rel,
                Err(_) => {
                    let ext = candidate
                        .extension()
                        .and_then(|e| e.to_str())
                        .unwrap_or("pdf");
                    let rel = self.reserve_relative_path(
                        &doc.ref_number,
                        &doc.subject,
                        &doc.document_date,
                        &doc.direction,
                        ext,
                    )?;
                    let abs_dest = resolve_safe_relative_path(&self.root, &rel)?;
                    if let Some(parent) = abs_dest.parent() {
                        std::fs::create_dir_all(parent)?;
                    }
                    std::fs::copy(candidate, &abs_dest)?;
                    rel
                }
            }
        } else {
            let abs = resolve_safe_relative_path(&self.root, new_path_str)?;
            if !abs.is_file() {
                return Err(AppError::FileMissing(format!(
                    "Target file '{new_path_str}' does not exist inside Archive"
                )));
            }
            normalize_db_relative_path(new_path_str)
        };

        let abs = resolve_safe_relative_path(&self.root, &new_rel)?;
        let updated_count = crate::pdf::pdf_page_count(&abs).unwrap_or(doc.page_count);
        let now = Utc::now().to_rfc3339();
        self.conn.execute(
            "UPDATE documents SET relative_path = ?1, page_count = ?2, updated_at = ?3 WHERE id = ?4",
            params![new_rel, updated_count as i64, now, id],
        )?;

        self.get_document(id)?
            .ok_or_else(|| AppError::NotFound(format!("Document {id} not found")))
    }

    pub fn list_entities(&self, query: Option<&str>, limit: Option<usize>) -> AppResult<Vec<EntityDto>> {
        let q = query.unwrap_or("").trim();
        let lim = limit.unwrap_or(50).clamp(1, 200) as i64;
        if q.is_empty() {
            let mut stmt = self.conn.prepare(
                "SELECT id, name, usage_count FROM entities ORDER BY usage_count DESC, name ASC LIMIT ?1",
            )?;
            let rows = stmt
                .query_map(params![lim], |r| {
                    Ok(EntityDto {
                        id: r.get(0)?,
                        name: r.get(1)?,
                        usage_count: r.get(2)?,
                    })
                })?
                .collect::<Result<Vec<_>, _>>()?;
            Ok(rows)
        } else {
            let pat = format!("%{}%", escape_like(q));
            let mut stmt = self.conn.prepare(
                "SELECT id, name, usage_count FROM entities WHERE name LIKE ?1 ESCAPE '\\' ORDER BY usage_count DESC, name ASC LIMIT ?2",
            )?;
            let rows = stmt
                .query_map(params![pat, lim], |r| {
                    Ok(EntityDto {
                        id: r.get(0)?,
                        name: r.get(1)?,
                        usage_count: r.get(2)?,
                    })
                })?
                .collect::<Result<Vec<_>, _>>()?;
            Ok(rows)
        }
    }

    pub fn list_tags(&self) -> AppResult<Vec<TagDto>> {
        let mut stmt = self.conn.prepare(
            r#"SELECT t.id, t.name, COUNT(dt.document_id) AS usage_count
               FROM tags t
               LEFT JOIN document_tags dt ON dt.tag_id = t.id
               GROUP BY t.id, t.name
               ORDER BY usage_count DESC, t.name ASC"#,
        )?;
        let rows = stmt
            .query_map([], |r| {
                Ok(TagDto {
                    id: r.get(0)?,
                    name: r.get(1)?,
                    usage_count: r.get(2)?,
                })
            })?
            .collect::<Result<Vec<_>, _>>()?;
        Ok(rows)
    }

    pub fn archive_info(&self) -> AppResult<ArchiveInfoDto> {
        let report = self.scan_missing_files()?;
        Ok(ArchiveInfoDto {
            archive_root: Some(self.root.to_string_lossy().to_string()),
            db_exists: self.db_path.is_file(),
            document_count: report.scanned_count,
            missing_file_count: report.missing_documents.len(),
        })
    }
}

struct DocumentRow {
    id: i64,
    ref_number: String,
    subject: String,
    document_date: String,
    direction: String,
    sender_entity: String,
    recipient_entity: String,
    notes: String,
    relative_path: String,
    page_count: usize,
    archived_by_scanner_id: String,
    archived_by_scanner_name: String,
    created_at: String,
    updated_at: String,
}

impl DocumentRow {
    fn into_dto(self, tags: Vec<String>, file_exists: bool) -> ArchivedDocumentDto {
        ArchivedDocumentDto {
            id: self.id,
            ref_number: self.ref_number,
            subject: self.subject,
            document_date: self.document_date,
            direction: self.direction,
            sender_entity: self.sender_entity,
            recipient_entity: self.recipient_entity,
            tags,
            notes: self.notes,
            relative_path: self.relative_path,
            file_exists,
            page_count: self.page_count,
            archived_by_scanner_id: self.archived_by_scanner_id,
            archived_by_scanner_name: self.archived_by_scanner_name,
            created_at: self.created_at,
            updated_at: self.updated_at,
        }
    }
}

fn clean_opt(s: Option<&str>) -> Option<String> {
    s.map(str::trim)
        .filter(|v| !v.is_empty())
        .map(ToString::to_string)
}

/// Escape SQLite LIKE wildcards (`\`, `%`, `_`) so literal searches match accurately.
fn escape_like(input: &str) -> String {
    let mut out = String::with_capacity(input.len());
    for c in input.chars() {
        if matches!(c, '\\' | '%' | '_') {
            out.push('\\');
        }
        out.push(c);
    }
    out
}

fn upsert_entity_tx(tx: &rusqlite::Transaction<'_>, name: &str, now: &str) -> AppResult<()> {
    tx.execute(
        r#"INSERT INTO entities (name, usage_count, last_used_at)
           VALUES (?1, 1, ?2)
           ON CONFLICT(name) DO UPDATE SET
               usage_count = usage_count + 1,
               last_used_at = excluded.last_used_at"#,
        params![name, now],
    )?;
    Ok(())
}

fn set_document_tags_tx(
    tx: &rusqlite::Transaction<'_>,
    doc_id: i64,
    tags: &[String],
) -> AppResult<()> {
    tx.execute(
        "DELETE FROM document_tags WHERE document_id = ?1",
        params![doc_id],
    )?;
    for raw in tags {
        let tag = raw.trim();
        if tag.is_empty() {
            continue;
        }
        tx.execute("INSERT OR IGNORE INTO tags (name) VALUES (?1)", params![tag])?;
        let tag_id: i64 = tx.query_row(
            "SELECT id FROM tags WHERE name = ?1 COLLATE NOCASE",
            params![tag],
            |r| r.get(0),
        )?;
        tx.execute(
            "INSERT OR IGNORE INTO document_tags (document_id, tag_id) VALUES (?1, ?2)",
            params![doc_id, tag_id],
        )?;
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn portable_archive_move_and_missing_file_detection() {
        let dir_a = tempfile::tempdir().unwrap();
        let dir_b = tempfile::tempdir().unwrap();

        let mut db = ArchiveDb::open(dir_a.path()).unwrap();
        let rel = db
            .reserve_relative_path("101/2026", "خطاب تكليف", "2026-12-21", "صادر", "pdf")
            .unwrap();
        assert_eq!(rel, "2026-12/صادر/101 2026 - خطاب تكليف - 2026-12-21.pdf");

        let abs = resolve_safe_relative_path(dir_a.path(), &rel).unwrap();
        std::fs::create_dir_all(abs.parent().unwrap()).unwrap();
        std::fs::write(&abs, b"%PDF-1.5\n").unwrap();

        let doc = db
            .insert_document(
                &NewDocumentInput {
                    ref_number: "101/2026".to_string(),
                    subject: "خطاب تكليف".to_string(),
                    document_date: "2026-12-21".to_string(),
                    direction: "صادر".to_string(),
                    sender_entity: "إدارة الموارد البشرية".to_string(),
                    recipient_entity: "مكتب الرئيس".to_string(),
                    notes: "عاجل".to_string(),
                    tags: vec!["تكليف".to_string(), "موارد".to_string()],
                    archived_by_scanner_id: "sc-1".to_string(),
                    archived_by_scanner_name: "خالد".to_string(),
                },
                &rel,
                2,
            )
            .unwrap();
        assert!(doc.file_exists);
        assert_eq!(db.list_entities(Some("موارد"), None).unwrap()[0].name, "إدارة الموارد البشرية");
        drop(db);

        // Move entire Archive folder from dir_a to dir_b.
        let moved_pdf = dir_b.path().join(rel.replace('/', std::path::MAIN_SEPARATOR_STR));
        std::fs::create_dir_all(moved_pdf.parent().unwrap()).unwrap();
        std::fs::copy(&abs, &moved_pdf).unwrap();
        std::fs::copy(
            dir_a.path().join(ARCHIVE_DB_FILENAME),
            dir_b.path().join(ARCHIVE_DB_FILENAME),
        )
        .unwrap();

        let db_moved = ArchiveDb::open(dir_b.path()).unwrap();
        let results = db_moved
            .search_documents(&DocumentSearchQuery {
                text: Some("تكليف".to_string()),
                direction: Some("صادر".to_string()),
                tags: Some(vec!["موارد".to_string()]),
                scanner_id: Some("sc-1".to_string()),
                ..Default::default()
            })
            .unwrap();
        assert_eq!(results.total, 1);
        assert!(results.documents[0].file_exists);
        assert_eq!(results.documents[0].archived_by_scanner_name, "خالد");

        // Delete file externally -> missing detection flags it.
        std::fs::remove_file(&moved_pdf).unwrap();
        let missing = db_moved.scan_missing_files().unwrap();
        assert_eq!(missing.missing_documents.len(), 1);
        assert_eq!(missing.missing_documents[0].id, doc.id);

        // Relink external replacement -> copied safely inside Archive root.
        let replacement_dir = tempfile::tempdir().unwrap();
        let replacement = replacement_dir.path().join("restored.pdf");
        std::fs::write(&replacement, b"%PDF-1.5\n").unwrap();
        let relinked = db_moved
            .relink_document_file(doc.id, replacement.to_str().unwrap())
            .unwrap();
        assert!(relinked.file_exists);
        assert!(db_moved.scan_missing_files().unwrap().missing_documents.is_empty());

        // Security regression (#18.1): cannot remove_missing_document or relink while file exists on disk.
        assert!(db_moved.remove_missing_document(doc.id).is_err());
        assert!(db_moved.relink_document_file(doc.id, replacement.to_str().unwrap()).is_err());
    }

    #[test]
    fn escapes_sqlite_like_wildcards_and_allows_blank_ref() {
        let dir = tempfile::tempdir().unwrap();
        let mut db = ArchiveDb::open(dir.path()).unwrap();

        for (ref_num, subject) in [("_CON", "خصم 50%"), ("XCON", "خصم 500"), ("", "مذكرة داخلية بدون رقم")] {
            let rel = db
                .reserve_relative_path(ref_num, subject, "2026-12-21", "داخلي", "pdf")
                .unwrap();
            let abs = resolve_safe_relative_path(dir.path(), &rel).unwrap();
            std::fs::create_dir_all(abs.parent().unwrap()).unwrap();
            std::fs::write(&abs, b"%PDF-1.5\n").unwrap();
            db.insert_document(
                &NewDocumentInput {
                    ref_number: ref_num.to_string(),
                    subject: subject.to_string(),
                    document_date: "2026-12-21".to_string(),
                    direction: "داخلي".to_string(),
                    sender_entity: String::new(),
                    recipient_entity: String::new(),
                    tags: vec![],
                    notes: String::new(),
                    archived_by_scanner_id: "sc-1".to_string(),
                    archived_by_scanner_name: "Test".to_string(),
                },
                &rel,
                1,
            )
            .unwrap();
        }

        let r_con = db
            .search_documents(&DocumentSearchQuery {
                ref_number: Some("_CON".to_string()),
                ..Default::default()
            })
            .unwrap();
        assert_eq!(r_con.total, 1);
        assert_eq!(r_con.documents[0].ref_number, "_CON");

        let r_pct = db
            .search_documents(&DocumentSearchQuery {
                subject: Some("50%".to_string()),
                ..Default::default()
            })
            .unwrap();
        assert_eq!(r_pct.total, 1);
        assert_eq!(r_pct.documents[0].subject, "خصم 50%");

        let r_blank = db
            .search_documents(&DocumentSearchQuery {
                subject: Some("بدون رقم".to_string()),
                ..Default::default()
            })
            .unwrap();
        assert_eq!(r_blank.total, 1);
        assert!(r_blank.documents[0].relative_path.contains("/no-ref - "));
    }

    #[test]
    fn opens_legacy_arshfa_db_when_archive_it_db_absent() {
        let dir = tempfile::tempdir().unwrap();
        // Create a legacy arshfa.db inside the Archive folder.
        let legacy_path = dir.path().join(LEGACY_ARCHIVE_DB_FILENAME);
        let conn = Connection::open(&legacy_path).unwrap();
        conn.execute_batch(
            "CREATE TABLE documents (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                ref_number TEXT NOT NULL,
                subject TEXT NOT NULL,
                document_date TEXT NOT NULL,
                direction TEXT NOT NULL CHECK (direction IN ('وارد', 'صادر', 'داخلي')),
                sender_entity TEXT NOT NULL DEFAULT '',
                recipient_entity TEXT NOT NULL DEFAULT '',
                notes TEXT NOT NULL DEFAULT '',
                relative_path TEXT NOT NULL UNIQUE,
                page_count INTEGER NOT NULL DEFAULT 1,
                archived_by_scanner_id TEXT NOT NULL DEFAULT '',
                archived_by_scanner_name TEXT NOT NULL DEFAULT '',
                created_at TEXT NOT NULL,
                updated_at TEXT NOT NULL
            );",
        )
        .unwrap();
        conn.execute(
            "INSERT INTO documents (ref_number, subject, document_date, direction, relative_path, page_count, created_at, updated_at)
             VALUES ('L-1', 'Legacy Doc', '2026-12-21', 'وارد', '2026-12/وارد/L-1 - Legacy Doc - 2026-12-21.pdf', 1, '2026-12-21T00:00:00Z', '2026-12-21T00:00:00Z')",
            [],
        )
        .unwrap();
        drop(conn);

        let opened = ArchiveDb::open(dir.path()).unwrap();
        assert_eq!(opened.db_path(), legacy_path);
        assert!(!dir.path().join(ARCHIVE_DB_FILENAME).exists());
        let res = opened.search_documents(&DocumentSearchQuery::default()).unwrap();
        assert_eq!(res.total, 1);
        assert_eq!(res.documents[0].subject, "Legacy Doc");
    }
}
