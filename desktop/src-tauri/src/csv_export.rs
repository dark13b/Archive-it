use crate::archive::ArchivedDocumentDto;
use crate::error::AppResult;
use std::fs;
use std::path::Path;

/// Escape a single CSV field according to RFC 4180.
pub fn escape_csv_field(value: &str) -> String {
    if value.contains([',', '"', '\r', '\n']) {
        let escaped = value.replace('"', "\"\"");
        format!("\"{escaped}\"")
    } else {
        value.to_string()
    }
}

/// Build an Excel-ready UTF-8 BOM (`0xEF 0xBB 0xBF`) CSV ledger strictly matching `protocol/spec.md` §8.
pub fn build_documents_csv(documents: &[ArchivedDocumentDto]) -> String {
    let mut out = String::new();
    out.push('\u{FEFF}');
    out.push_str(
        "ref_number,subject,document_date,direction,sender_entity,recipient_entity,tags,page_count,archived_by_scanner_name,archived_by_scanner_id,notes,relative_path,created_at\r\n",
    );

    for doc in documents {
        let tags_joined = doc.tags.join(", ");
        let fields = [
            doc.ref_number.as_str(),
            doc.subject.as_str(),
            doc.document_date.as_str(),
            doc.direction.as_str(),
            doc.sender_entity.as_str(),
            doc.recipient_entity.as_str(),
            tags_joined.as_str(),
        ];
        let page_count = doc.page_count.to_string();
        let mut row_parts: Vec<String> = fields.iter().map(|f| escape_csv_field(f)).collect();
        row_parts.push(escape_csv_field(&page_count));
        row_parts.push(escape_csv_field(&doc.archived_by_scanner_name));
        row_parts.push(escape_csv_field(&doc.archived_by_scanner_id));
        row_parts.push(escape_csv_field(&doc.notes));
        row_parts.push(escape_csv_field(&doc.relative_path));
        row_parts.push(escape_csv_field(&doc.created_at));
        out.push_str(&row_parts.join(","));
        out.push_str("\r\n");
    }

    out
}

/// Write the UTF-8 BOM CSV ledger to `output_path` and return `(row_count, byte_size)`.
pub fn write_documents_csv(
    documents: &[ArchivedDocumentDto],
    output_path: &Path,
) -> AppResult<(usize, usize)> {
    let csv = build_documents_csv(documents);
    if let Some(parent) = output_path.parent() {
        if !parent.as_os_str().is_empty() {
            fs::create_dir_all(parent)?;
        }
    }
    let bytes = csv.as_bytes();
    fs::write(output_path, bytes)?;
    Ok((documents.len(), bytes.len()))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn emits_utf8_bom_and_spec_columns_with_rfc4180_escaping() {
        let docs = vec![ArchivedDocumentDto {
            id: 1,
            subject: "تعميم \"هام\", بخصوص الإجازات\nالموسمية".to_string(),
            ref_number: "2026/01".to_string(),
            document_date: "2026-12-21".to_string(),
            direction: "وارد".to_string(),
            sender_entity: "وزارة المالية".to_string(),
            recipient_entity: "مكتب المدير".to_string(),
            tags: vec!["عاجل".to_string(), "مالي".to_string()],
            notes: "ملاحظة".to_string(),
            relative_path: "2026-12/وارد/2026 01 - تعميم هام - 2026-12-21.pdf".to_string(),
            file_exists: true,
            page_count: 3,
            archived_by_scanner_id: "sc-01".to_string(),
            archived_by_scanner_name: "أحمد — مكتب الوارد".to_string(),
            created_at: "2026-12-21T10:00:00Z".to_string(),
            updated_at: "2026-12-21T10:00:00Z".to_string(),
        }];

        let csv = build_documents_csv(&docs);
        assert!(csv.as_bytes().starts_with(&[0xEF, 0xBB, 0xBF]));
        assert!(csv.contains("archived_by_scanner_name"));
        assert!(csv.contains("أحمد — مكتب الوارد"));
        assert!(csv.contains("\"عاجل, مالي\""));
        assert!(csv.contains("\"تعميم \"\"هام\"\", بخصوص الإجازات\nالموسمية\""));
    }
}
