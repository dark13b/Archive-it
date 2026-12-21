# Tauri v2 for Windows Desktop UI

We chose Tauri v2 (Rust backend with Windows Edge WebView2 frontend) over pure-Rust GUI toolkits such as egui or iced. Tauri keeps the Rust core for networking, ADB bridging, SQLite indexing, and PDF generation with a small ~6–10 MB installer, while leveraging WebView2 for reliable Arabic RTL text shaping, layout, and document preview.
