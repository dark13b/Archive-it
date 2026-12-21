use crate::error::{AppError, AppResult};
use std::path::{Component, Path, PathBuf};

/// Canonical Windows reserved device names (case-insensitive, with or without extension).
const RESERVED_NAMES: &[&str] = &[
    "CON", "PRN", "AUX", "NUL", "COM1", "COM2", "COM3", "COM4", "COM5", "COM6", "COM7", "COM8",
    "COM9", "LPT1", "LPT2", "LPT3", "LPT4", "LPT5", "LPT6", "LPT7", "LPT8", "LPT9",
];

/// Max component lengths in UTF-16 code units matching `protocol/spec.md` §7.
pub const MAX_REF_UTF16: usize = 40;
pub const MAX_SUBJECT_UTF16: usize = 100;
const MAX_STEM_UTF16: usize = 170;

fn is_bidi_or_format_char(c: char) -> bool {
    matches!(
        c,
        '\u{200E}' | '\u{200F}' | '\u{202A}'..='\u{202E}' | '\u{2066}'..='\u{2069}' | '\u{FEFF}'
    )
}

fn is_forbidden_filename_char(c: char) -> bool {
    matches!(c, '/' | '\\' | ':' | '*' | '?' | '"' | '<' | '>' | '|')
        || c.is_control()
        || is_bidi_or_format_char(c)
}

/// Truncate cleanly on Unicode scalar boundaries to at most `max_utf16` UTF-16 code units.
pub fn truncate_utf16(input: &str, max_utf16: usize) -> String {
    let mut used = 0usize;
    let mut out = String::with_capacity(input.len().min(max_utf16 * 2));
    for c in input.chars() {
        let units = c.len_utf16();
        if used + units > max_utf16 {
            break;
        }
        out.push(c);
        used += units;
    }
    out
}

/// Check if a stem (before first dot) matches a Windows reserved device name.
pub fn is_windows_reserved_name(name: &str) -> bool {
    let trimmed = name.trim_end_matches([' ', '.']);
    let stem = trimmed.split('.').next().unwrap_or("");
    let upper = stem.to_ascii_uppercase();
    RESERVED_NAMES.contains(&upper.as_str())
}

/// Sanitize a single filename component (`ref_number` or `subject`) strictly per `protocol/spec.md` §7:
/// 1. Replace `/ \ : * ? " < > |` and ASCII control chars (plus bidi overrides) with `" "`.
/// 2. Replace every `..` occurrence with `" "`.
/// 3. Collapse consecutive whitespace to a single `" "`.
/// 4. Trim leading and trailing spaces and dots.
/// 5. If empty, substitute `fallback` (`"no-ref"` or `"untitled"`).
/// 6. Prefix Windows reserved device names with `_`.
/// 7. Truncate cleanly to `max_utf16` UTF-16 code units and re-trim trailing spaces/dots.
pub fn sanitize_component(raw: &str, fallback: &str, max_utf16: usize) -> String {
    let mut step1 = String::with_capacity(raw.len());
    for c in raw.chars() {
        if is_forbidden_filename_char(c) {
            step1.push(' ');
        } else {
            step1.push(c);
        }
    }

    // Replace every `..` occurrence with a single ASCII space.
    while step1.contains("..") {
        step1 = step1.replace("..", " ");
    }

    // Collapse consecutive whitespace to a single ASCII space.
    let mut collapsed = String::with_capacity(step1.len());
    let mut prev_ws = false;
    for c in step1.chars() {
        if c.is_whitespace() {
            if !prev_ws {
                collapsed.push(' ');
                prev_ws = true;
            }
        } else {
            collapsed.push(c);
            prev_ws = false;
        }
    }

    // Trim leading/trailing spaces and dots.
    let trimmed = collapsed.trim_matches([' ', '.']);
    if trimmed.is_empty() {
        return fallback.to_string();
    }

    let prefixed = if is_windows_reserved_name(trimmed) {
        format!("_{trimmed}")
    } else {
        trimmed.to_string()
    };

    let truncated = truncate_utf16(&prefixed, max_utf16);
    let final_trim = truncated.trim_end_matches([' ', '.']).trim_start_matches(' ');
    if final_trim.is_empty() {
        return fallback.to_string();
    }

    if is_windows_reserved_name(final_trim) {
        let safe = format!("_{final_trim}");
        truncate_utf16(&safe, max_utf16)
            .trim_end_matches([' ', '.'])
            .to_string()
    } else {
        final_trim.to_string()
    }
}

/// Normalize Document Direction strictly to canonical Arabic (`وارد`, `صادر`, `داخلي`).
pub fn normalize_direction(raw: &str) -> AppResult<&'static str> {
    match raw.trim() {
        "وارد" => Ok("وارد"),
        "صادر" => Ok("صادر"),
        "داخلي" => Ok("داخلي"),
        other => Err(AppError::InvalidInput(format!(
            "Invalid Direction '{other}'. Expected one of: وارد, صادر, داخلي"
        ))),
    }
}

/// Validate a `YYYY-MM-DD` date string and extract `YYYY-MM`.
pub fn validate_date_and_month(document_date: &str) -> AppResult<(String, String)> {
    let trimmed = document_date.trim();
    let parsed = chrono::NaiveDate::parse_from_str(trimmed, "%Y-%m-%d").map_err(|_| {
        AppError::InvalidInput(format!(
            "Invalid document_date '{trimmed}'. Expected YYYY-MM-DD"
        ))
    })?;
    let date_str = parsed.format("%Y-%m-%d").to_string();
    let month_str = parsed.format("%Y-%m").to_string();
    Ok((date_str, month_str))
}

/// Build the canonical relative stem `<RefNumber> - <Subject> - <Date>` and `<YYYY-MM>`.
pub fn build_relative_stem(
    ref_number: &str,
    subject: &str,
    document_date: &str,
) -> AppResult<(String, String, String)> {
    let (date_str, month_str) = validate_date_and_month(document_date)?;
    let safe_ref = sanitize_component(ref_number, "no-ref", MAX_REF_UTF16);
    let safe_subject = sanitize_component(subject, "untitled", MAX_SUBJECT_UTF16);
    let raw_stem = format!("{safe_ref} - {safe_subject} - {date_str}");
    let stem = truncate_utf16(&raw_stem, MAX_STEM_UTF16)
        .trim_end_matches(['.', ' '])
        .to_string();
    let safe_stem = if is_windows_reserved_name(&stem) {
        format!("_{stem}")
    } else {
        stem
    };
    Ok((month_str, safe_stem, date_str))
}

/// Compute a collision-free relative PDF path inside `archive_root`:
/// `<YYYY-MM>/<Direction>/<stem>.pdf`, or ` (2).pdf`, ` (3).pdf`, etc.
pub fn unique_archive_relative_path(
    archive_root: &Path,
    ref_number: &str,
    subject: &str,
    document_date: &str,
    direction: &str,
    ext: &str,
    exists_fn: impl Fn(&str) -> bool,
) -> AppResult<String> {
    let dir_name = normalize_direction(direction)?;
    let (month_str, stem, _) = build_relative_stem(ref_number, subject, document_date)?;
    let clean_ext = sanitize_component(ext.trim_start_matches('.'), "pdf", 10).to_ascii_lowercase();

    for index in 1..=9999u32 {
        let candidate_name = if index == 1 {
            format!("{stem}.{clean_ext}")
        } else {
            let suffix = format!(" ({index})");
            let max_base = MAX_STEM_UTF16.saturating_sub(suffix.encode_utf16().count());
            let base = truncate_utf16(&stem, max_base)
                .trim_end_matches(['.', ' '])
                .to_string();
            format!("{base}{suffix}.{clean_ext}")
        };
        let rel = format!("{month_str}/{dir_name}/{candidate_name}");
        let abs = resolve_safe_relative_path(archive_root, &rel)?;
        if !abs.exists() && !exists_fn(&rel) {
            return Ok(rel);
        }
    }

    Err(AppError::FileExists(
        "Too many filename collisions for the same Document metadata".to_string(),
    ))
}

/// Validate and resolve a relative path strictly inside `archive_root`.
/// Rejects absolute paths, drive prefixes, UNC prefixes, `..` traversal, and NUL bytes.
pub fn resolve_safe_relative_path(archive_root: &Path, relative_path: &str) -> AppResult<PathBuf> {
    if relative_path.trim().is_empty() {
        return Err(AppError::PathTraversal("Relative path must not be empty".to_string()));
    }
    if relative_path.contains('\0') {
        return Err(AppError::PathTraversal("Relative path contains NUL byte".to_string()));
    }

    let trimmed = relative_path.trim();
    if trimmed.starts_with('/') || trimmed.starts_with('\\') {
        return Err(AppError::PathTraversal(format!(
            "Absolute path rejected: '{relative_path}'"
        )));
    }
    let bytes = trimmed.as_bytes();
    if bytes.len() >= 2 && bytes[0].is_ascii_alphabetic() && bytes[1] == b':' {
        return Err(AppError::PathTraversal(format!(
            "Drive-prefixed path rejected: '{relative_path}'"
        )));
    }

    let mut clean_rel = PathBuf::new();
    for segment in trimmed.split(['/', '\\']) {
        if segment.is_empty() {
            continue;
        }
        let seg_path = Path::new(segment);
        for component in seg_path.components() {
            match component {
                Component::Normal(part) => clean_rel.push(part),
                Component::CurDir => {}
                Component::ParentDir | Component::RootDir | Component::Prefix(_) => {
                    return Err(AppError::PathTraversal(format!(
                        "Path traversal rejected: '{relative_path}'"
                    )));
                }
            }
        }
    }

    if clean_rel.as_os_str().is_empty() {
        return Err(AppError::PathTraversal("Relative path resolved to empty".to_string()));
    }

    let joined = archive_root.join(&clean_rel);

    if let (Ok(canon_root), Ok(canon_target)) = (archive_root.canonicalize(), joined.canonicalize()) {
        if !canon_target.starts_with(&canon_root) {
            return Err(AppError::PathTraversal(format!(
                "Path escapes Archive root: '{relative_path}'"
            )));
        }
    }

    Ok(joined)
}

/// Normalize a relative path to forward slashes for storage in `archive-it.db`.
pub fn normalize_db_relative_path(relative_path: &str) -> String {
    relative_path.replace('\\', "/").trim_start_matches('/').to_string()
}

/// Compute a relative forward-slash path from `archive_root` to `abs_path`.
pub fn to_archive_relative_path(archive_root: &Path, abs_path: &Path) -> AppResult<String> {
    let canon_root = archive_root
        .canonicalize()
        .unwrap_or_else(|_| archive_root.to_path_buf());
    let canon_target = abs_path
        .canonicalize()
        .unwrap_or_else(|_| abs_path.to_path_buf());
    let rel = canon_target.strip_prefix(&canon_root).map_err(|_| {
        AppError::PathTraversal("Target file must reside inside the Archive folder".to_string())
    })?;
    let mut parts = Vec::new();
    for c in rel.components() {
        if let Component::Normal(s) = c {
            parts.push(s.to_string_lossy().to_string());
        }
    }
    if parts.is_empty() {
        return Err(AppError::PathTraversal(
            "Target path cannot be the Archive root itself".to_string(),
        ));
    }
    Ok(parts.join("/"))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn strips_forbidden_windows_chars_and_control() {
        let s = sanitize_component("كتاب: سري/عاجل*?\"<>|\x07\\مهم", "untitled", MAX_SUBJECT_UTF16);
        for bad in ['/', '\\', ':', '*', '?', '"', '<', '>', '|', '\x07'] {
            assert!(!s.contains(bad), "still contains {bad:?}: {s}");
        }
        assert!(s.contains("كتاب"));
        assert!(s.contains("مهم"));
    }

    #[test]
    fn strips_leading_and_trailing_dots_and_spaces() {
        assert_eq!(sanitize_component("...  تقرير شهري...   ", "untitled", 100), "تقرير شهري");
        assert_eq!(sanitize_component("...   ", "no-ref", 40), "no-ref");
        assert_eq!(sanitize_component("   ", "untitled", 100), "untitled");
    }

    #[test]
    fn guards_windows_reserved_names() {
        for name in ["CON", "con", "PRN", "AUX", "NUL", "COM1", "com9", "LPT1", "LPT9", "CON.pdf", "nul.txt"] {
            let s = sanitize_component(name, "untitled", 100);
            assert!(!is_windows_reserved_name(&s), "reserved leaked for {name}: {s}");
            assert!(s.starts_with('_'), "expected underscore prefix for {name}: {s}");
        }
    }

    #[test]
    fn truncates_arabic_and_emoji_utf16_safely() {
        let long = "م".repeat(200);
        let s = sanitize_component(&long, "untitled", 100);
        assert_eq!(s.encode_utf16().count(), 100);

        let emoji_mix = "تقرير 😀".repeat(40);
        let se = sanitize_component(&emoji_mix, "untitled", 25);
        assert!(se.encode_utf16().count() <= 25);
    }

    #[test]
    fn rejects_path_traversal_and_absolute_paths() {
        let root = std::env::temp_dir().join("archive_it_test_root_san");
        assert!(resolve_safe_relative_path(&root, "../evil.pdf").is_err());
        assert!(resolve_safe_relative_path(&root, "2026-12/../../evil.pdf").is_err());
        assert!(resolve_safe_relative_path(&root, "..\\evil.pdf").is_err());
        assert!(resolve_safe_relative_path(&root, "C:\\Windows\\System32\\cmd.exe").is_err());
        assert!(resolve_safe_relative_path(&root, "/etc/passwd").is_err());
        assert!(resolve_safe_relative_path(&root, "\\\\server\\share\\x.pdf").is_err());
        assert!(resolve_safe_relative_path(&root, "").is_err());
        assert!(resolve_safe_relative_path(&root, "2026-12/وارد/123 - موضوع - 2026-12-21.pdf").is_ok());
    }

    #[test]
    fn deduplicates_collisions_with_numbered_suffix() {
        let tmp = tempfile::tempdir().unwrap();
        let first = unique_archive_relative_path(
            tmp.path(),
            "2026/001",
            "تعميم: إداري",
            "2026-12-21",
            "وارد",
            "pdf",
            |_| false,
        )
        .unwrap();
        assert_eq!(first, "2026-12/وارد/2026 001 - تعميم إداري - 2026-12-21.pdf");

        let abs = resolve_safe_relative_path(tmp.path(), &first).unwrap();
        std::fs::create_dir_all(abs.parent().unwrap()).unwrap();
        std::fs::write(&abs, b"%PDF-1.4").unwrap();

        let second = unique_archive_relative_path(
            tmp.path(),
            "2026/001",
            "تعميم: إداري",
            "2026-12-21",
            "وارد",
            "pdf",
            |_| false,
        )
        .unwrap();
        assert_eq!(second, "2026-12/وارد/2026 001 - تعميم إداري - 2026-12-21 (2).pdf");
    }

    #[test]
    fn matches_shared_protocol_filename_fixture() {
        let fixture_path = Path::new(env!("CARGO_MANIFEST_DIR"))
            .join("..")
            .join("..")
            .join("protocol")
            .join("fixtures")
            .join("filename-sanitization.cases.json");
        let raw = std::fs::read_to_string(&fixture_path)
            .expect("protocol/fixtures/filename-sanitization.cases.json must exist");
        let cases: Vec<serde_json::Value> = serde_json::from_str(&raw).unwrap();
        let tmp = tempfile::tempdir().unwrap();
        for case in cases {
            let name = case["name"].as_str().unwrap();
            let ref_num = case["ref_number"].as_str().unwrap();
            let subject = case["subject"].as_str().unwrap();
            let date = case["document_date"].as_str().unwrap();
            let dir = case["direction"].as_str().unwrap();
            let actual = unique_archive_relative_path(
                tmp.path(),
                ref_num,
                subject,
                date,
                dir,
                "pdf",
                |_| false,
            )
            .unwrap();
            if let Some(expected) = case.get("expected_relative_path").and_then(|v| v.as_str()) {
                assert_eq!(actual, expected, "fixture case '{name}' mismatch");
            }
            if let Some(max_len) = case.get("max_subject_utf16_len").and_then(|v| v.as_u64()) {
                let sanitized = sanitize_component(subject, "untitled", max_len as usize);
                assert!(
                    sanitized.encode_utf16().count() <= max_len as usize,
                    "fixture case '{name}' exceeded max_subject_utf16_len"
                );
            }
        }
    }
}
