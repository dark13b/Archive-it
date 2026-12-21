use serde::{Deserialize, Serialize};
use std::path::PathBuf;
use std::process::Command;
use tokio::sync::watch;
use tracing::{debug, info, warn};

/// Exact DTO matching `protocol/tauri-ipc.md` §2.
#[derive(Debug, Clone, Default, Serialize, Deserialize)]
pub struct AdbStatusDto {
    pub available: bool,
    pub connected_devices: Vec<String>,
    pub reverse_active: bool,
    pub last_error: Option<String>,
}

/// Locate bundled `adb.exe` across installed Tauri bundles, dev builds, and system PATH.
pub fn resolve_adb_path() -> PathBuf {
    for path in bundled_adb_candidates() {
        if path.is_file() {
            return path;
        }
    }
    PathBuf::from("adb")
}

fn bundled_adb_candidates() -> Vec<PathBuf> {
    let mut out = Vec::new();
    if let Ok(exe) = std::env::current_exe() {
        if let Some(dir) = exe.parent() {
            out.push(dir.join("resources").join("adb").join("adb.exe"));
            out.push(dir.join("adb").join("adb.exe"));
            out.push(dir.join("adb.exe"));
        }
    }
    if let Some(sdk) = std::env::var_os("ANDROID_HOME") {
        out.push(PathBuf::from(sdk).join("platform-tools").join("adb.exe"));
    }
    if let Some(sdk) = std::env::var_os("ANDROID_SDK_ROOT") {
        out.push(PathBuf::from(sdk).join("platform-tools").join("adb.exe"));
    }
    if let Some(local_app_data) = std::env::var_os("LOCALAPPDATA") {
        out.push(
            PathBuf::from(local_app_data)
                .join("Android")
                .join("Sdk")
                .join("platform-tools")
                .join("adb.exe"),
        );
    }
    #[cfg(debug_assertions)]
    out.push(
        PathBuf::from(env!("CARGO_MANIFEST_DIR"))
            .join("resources")
            .join("adb")
            .join("adb.exe"),
    );
    out
}

/// Parse `adb devices` stdout into connected online device serials (`state == "device"`).
pub fn parse_adb_devices(stdout: &str) -> Vec<String> {
    let mut serials = Vec::new();
    for line in stdout.lines().skip(1) {
        let trimmed = line.trim();
        if trimmed.is_empty() || trimmed.starts_with('*') {
            continue;
        }
        let mut parts = trimmed.split_whitespace();
        if let (Some(serial), Some(state)) = (parts.next(), parts.next()) {
            if state == "device" {
                serials.push(serial.to_string());
            }
        }
    }
    serials
}

/// Run a single ADB check + `reverse tcp:<port> tcp:<port>` pass for all attached devices.
/// Never panics or crashes when no Android device is attached or ADB is unavailable.
pub fn sync_adb_reverse(port: u16) -> AdbStatusDto {
    let adb_path = resolve_adb_path();
    let mut status = AdbStatusDto::default();

    let mut cmd = Command::new(&adb_path);
    cmd.arg("devices");
    #[cfg(target_os = "windows")]
    {
        use std::os::windows::process::CommandExt;
        cmd.creation_flags(0x0800_0000); // CREATE_NO_WINDOW
    }
    let output = match cmd.output() {
        Ok(o) => o,
        Err(e) => {
            status.available = false;
            status.last_error = Some(format!("adb unavailable: {e}"));
            return status;
        }
    };

    status.available = true;
    if !output.status.success() {
        let err = String::from_utf8_lossy(&output.stderr).trim().to_string();
        status.last_error = Some(if err.is_empty() {
            "adb devices failed".to_string()
        } else {
            err
        });
        return status;
    }

    let stdout = String::from_utf8_lossy(&output.stdout);
    let serials = parse_adb_devices(&stdout);
    status.connected_devices = serials.clone();

    let spec = format!("tcp:{port}");
    let mut any_reversed = false;
    for serial in serials {
        let mut rev_cmd = Command::new(&adb_path);
        rev_cmd.args(["-s", &serial, "reverse", &spec, &spec]);
        #[cfg(target_os = "windows")]
        {
            use std::os::windows::process::CommandExt;
            rev_cmd.creation_flags(0x0800_0000); // CREATE_NO_WINDOW
        }
        match rev_cmd.output() {
            Ok(res) if res.status.success() => {
                debug!(%serial, port, "ADB reverse tunnel active");
                any_reversed = true;
            }
            Ok(res) => {
                let err = String::from_utf8_lossy(&res.stderr).trim().to_string();
                warn!(%serial, %err, "ADB reverse failed");
                status.last_error = Some(err);
            }
            Err(e) => {
                warn!(%serial, error = %e, "Failed to run adb reverse");
                status.last_error = Some(e.to_string());
            }
        }
    }
    status.reverse_active = any_reversed;

    status
}

/// Spawn a lightweight background polling task that maintains `adb reverse tcp:<port> tcp:<port>`.
pub fn spawn_adb_reverse_loop(
    port: u16,
    on_update: impl Fn(AdbStatusDto) + Send + Sync + 'static,
    mut shutdown: watch::Receiver<bool>,
) -> tokio::task::JoinHandle<()> {
    tokio::spawn(async move {
        let mut last_devices: Vec<String> = Vec::new();
        let mut last_active = false;
        loop {
            let status = tokio::task::spawn_blocking(move || sync_adb_reverse(port))
                .await
                .unwrap_or_default();

            if status.connected_devices != last_devices || status.reverse_active != last_active {
                info!(
                    devices = ?status.connected_devices,
                    reverse_active = status.reverse_active,
                    port,
                    "USB ADB device state updated"
                );
                last_devices = status.connected_devices.clone();
                last_active = status.reverse_active;
                on_update(status);
            }

            tokio::select! {
                _ = tokio::time::sleep(std::time::Duration::from_secs(4)) => {}
                res = shutdown.changed() => {
                    if res.is_err() || *shutdown.borrow() {
                        break;
                    }
                }
            }
        }
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn parses_adb_devices_output() {
        let sample = "\
List of devices attached
* daemon not running; starting now at tcp:5037
emulator-5554\tdevice
R58M123456A\tunauthorized
ZX1G22222\toffline
ABC999\tdevice
";
        let devices = parse_adb_devices(sample);
        assert_eq!(devices, vec!["emulator-5554", "ABC999"]);
    }
}
