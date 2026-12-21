//! Headless standalone Archive it Station server for live E2E integration tests and USB/Wi-Fi verification.
//!
//! Usage:
//!   archive-it-server [--port 47821] [--data-dir <path>] [--archive-root <path>] [--station-name <name>] [--pairing-token <tok>]

use archive_it_lib::adb::spawn_adb_reverse_loop;
use archive_it_lib::network::{bind_server, serve_until_shutdown};
use archive_it_lib::state::{StationConfig, StationState, DEFAULT_PORT};
use std::path::PathBuf;
use tokio::sync::watch;

fn parse_arg(args: &[String], flag: &str) -> Option<String> {
    args.windows(2)
        .find(|w| w[0] == flag)
        .map(|w| w[1].clone())
}

#[tokio::main]
async fn main() {
    let args: Vec<String> = std::env::args().collect();
    let port: u16 = parse_arg(&args, "--port")
        .and_then(|s| s.parse().ok())
        .unwrap_or(DEFAULT_PORT);
    let data_dir = parse_arg(&args, "--data-dir")
        .map(PathBuf::from)
        .unwrap_or_else(|| std::env::temp_dir().join("archive-it-server-data"));
    let archive_root = parse_arg(&args, "--archive-root").map(PathBuf::from);
    let station_name = parse_arg(&args, "--station-name");
    let pairing_token = parse_arg(&args, "--pairing-token");

    let state = StationState::open(StationConfig {
        data_dir,
        port,
        initial_station_name: station_name,
        initial_pairing_token: pairing_token,
        initial_archive_root: archive_root,
    })
    .expect("failed to initialize StationState");

    let (addr, listener) = bind_server(state.clone(), port)
        .await
        .expect("failed to bind Archive it Station HTTP/WS server");

    let (shutdown_tx, shutdown_rx) = watch::channel(false);
    let adb_state = state.clone();
    let _adb_task = spawn_adb_reverse_loop(
        addr.port(),
        move |status| adb_state.set_adb_status(status),
        shutdown_rx.clone(),
    );

    // Emit machine-readable startup JSON line on stdout for E2E harnesses.
    let qr = state.get_qr_pairing_payload().expect("qr payload");
    println!(
        "{}",
        serde_json::json!({
            "event": "ready",
            "host": qr.host,
            "port": addr.port(),
            "pairing_token": qr.pairing_token,
            "station_name": qr.station_name,
        })
    );

    let srv_state = state.clone();
    let srv_task = tokio::spawn(async move {
        serve_until_shutdown(srv_state, listener, shutdown_rx).await;
    });

    let _ = tokio::signal::ctrl_c().await;
    let _ = shutdown_tx.send(true);
    let _ = srv_task.await;
}
