use crate::error::{AppError, AppResult};
use std::path::Path;
use std::process::Command;

/// Normalize a path string for Windows `explorer.exe`:
/// - Strips extended-length verbatim prefixes (`\\?\UNC\server\share` -> `\\server\share`,
///   `\\?\C:\foo` -> `C:\foo`), which cause `explorer.exe` to fail and fall back to `Documents`.
/// - Converts forward slashes `/` to backslashes `\`.
pub fn normalize_windows_explorer_path(path: &Path) -> String {
    let raw = path.to_string_lossy().replace('/', "\\");
    if let Some(unc) = raw.strip_prefix(r"\\?\UNC\") {
        format!(r"\\{unc}")
    } else if let Some(stripped) = raw.strip_prefix(r"\\?\") {
        stripped.to_string()
    } else {
        raw
    }
}

/// Build the raw Windows command-line argument for `explorer.exe`.
///
/// Crucially, `/select,` MUST remain **outside** the double quotes around the path.
/// Rust's `Command::arg(format!("/select,{p}"))` wraps the entire token in quotes
/// (`"/select,C:\path with spaces\file.pdf"`), which `explorer.exe` rejects and
/// silently falls back to opening the user's `Documents` folder.
pub fn build_explorer_raw_arg(path: &Path, is_dir: bool) -> String {
    let clean = normalize_windows_explorer_path(path).replace('"', "");
    if is_dir {
        format!("\"{clean}\"")
    } else {
        format!("/select,\"{clean}\"")
    }
}

/// Open Windows Explorer at a directory or highlighting a specific file (`/select,"<path>"`).
pub fn reveal_in_explorer(path: &Path) -> AppResult<()> {
    if !path.exists() {
        return Err(AppError::FileMissing(format!(
            "File not found on disk: {}",
            path.display()
        )));
    }
    #[cfg(target_os = "windows")]
    {
        use std::os::windows::process::CommandExt;
        let resolved = std::fs::canonicalize(path).unwrap_or_else(|_| path.to_path_buf());
        let is_dir = resolved.is_dir();
        let raw_arg = build_explorer_raw_arg(&resolved, is_dir);
        Command::new("explorer.exe").raw_arg(raw_arg).spawn()?;
        Ok(())
    }
    #[cfg(not(target_os = "windows"))]
    {
        let _ = path;
        Err(AppError::InvalidInput(
            "Reveal in Explorer is supported on Windows".to_string(),
        ))
    }
}

/// Trigger Windows shell Print verb for a PDF Document (non-blocking, no flashing console).
pub fn print_document(path: &Path) -> AppResult<()> {
    if !path.is_file() {
        return Err(AppError::FileMissing(format!(
            "File not found on disk: {}",
            path.display()
        )));
    }
    #[cfg(target_os = "windows")]
    {
        // Escape single quotes for PowerShell literal path.
        let escaped = path.to_string_lossy().replace('\'', "''");
        let cmd = format!("Start-Process -LiteralPath '{escaped}' -Verb Print");
        let mut ps_cmd = Command::new("powershell.exe");
        ps_cmd.args([
            "-NoProfile",
            "-NonInteractive",
            "-WindowStyle",
            "Hidden",
            "-Command",
            &cmd,
        ]);
        {
            use std::os::windows::process::CommandExt;
            ps_cmd.creation_flags(0x0800_0000); // CREATE_NO_WINDOW
        }
        ps_cmd.spawn()?;
        Ok(())
    }
    #[cfg(not(target_os = "windows"))]
    {
        let _ = path;
        Err(AppError::InvalidInput(
            "Direct printing is supported on Windows".to_string(),
        ))
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn explorer_raw_arg_keeps_select_outside_quotes_with_spaces_and_arabic() {
        let p = Path::new(r"C:\Users\asus\Desktop\Random Idea\Archive-it\2026-12\وارد\طلب صرف.pdf");
        assert_eq!(
            build_explorer_raw_arg(p, false),
            r#"/select,"C:\Users\asus\Desktop\Random Idea\Archive-it\2026-12\وارد\طلب صرف.pdf""#
        );
    }

    #[test]
    fn explorer_raw_arg_strips_verbatim_prefixes_and_normalizes_slashes() {
        let p = Path::new(r"\\?\C:\My Archive\2026-12\وارد\123 - طلب صرف - 2026-12-21.pdf");
        assert_eq!(
            build_explorer_raw_arg(p, false),
            r#"/select,"C:\My Archive\2026-12\وارد\123 - طلب صرف - 2026-12-21.pdf""#
        );

        let unc = Path::new(r"\\?\UNC\fileserver\shared\أرشيف\doc.pdf");
        assert_eq!(
            build_explorer_raw_arg(unc, false),
            r#"/select,"\\fileserver\shared\أرشيف\doc.pdf""#
        );

        let fwd = Path::new("C:/Archive Folder/2026-12/صادر/report.pdf");
        assert_eq!(
            build_explorer_raw_arg(fwd, false),
            r#"/select,"C:\Archive Folder\2026-12\صادر\report.pdf""#
        );
    }

    #[test]
    fn explorer_raw_arg_quotes_directory_without_select() {
        let dir = Path::new(r"\\?\C:\My Archive\2026-12\وارد");
        assert_eq!(
            build_explorer_raw_arg(dir, true),
            r#""C:\My Archive\2026-12\وارد""#
        );
    }
}
