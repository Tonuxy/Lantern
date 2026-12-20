//! Browser test harness (development only, not shipped).
//!
//! Serves the real UI folder and exposes the real `lantern_core::call` over HTTP so the interface
//! can be exercised in an ordinary browser against the real engine and real models.
//!
//!   cargo run -p lantern-core --example devserver -- --ui crates/lantern-app/ui \
//!       --models <folder with .gguf + manifest.json> --data <scratch folder> [--port 5173]

use lantern_core::{call, Emit, Lantern, Paths};
use serde_json::{json, Value};
use std::path::PathBuf;
use std::sync::{Arc, Mutex};

fn arg(name: &str) -> Option<String> {
    let a: Vec<String> = std::env::args().collect();
    a.iter().position(|x| x == name).and_then(|i| a.get(i + 1).cloned())
}

fn main() {
    let ui = PathBuf::from(arg("--ui").expect("--ui <dir>"));
    let models = PathBuf::from(arg("--models").expect("--models <dir>"));
    let data = PathBuf::from(arg("--data").expect("--data <dir>"));
    let port: u16 = arg("--port").and_then(|p| p.parse().ok()).unwrap_or(5173);

    let app = Arc::new(Lantern::new(
        Paths { data_dir: data, bundled_models_dir: models },
        Some(lantern_engine::dev_runtime_dir()),
    ));
    let events: Arc<Mutex<Vec<(u64, String, Value)>>> = Arc::new(Mutex::new(vec![]));
    let ev = events.clone();
    let emit: Emit = Arc::new(move |name, payload| {
        let mut e = ev.lock().unwrap();
        let n = e.len() as u64 + 1;
        e.push((n, name.to_string(), payload));
    });

    let server = tiny_http::Server::http(("127.0.0.1", port)).unwrap();
    eprintln!("Lantern dev server on http://127.0.0.1:{port}");
    for mut req in server.incoming_requests() {
        let url = req.url().to_string();
        let json_hdr = tiny_http::Header::from_bytes("Content-Type", "application/json").unwrap();
        if let Some(cmd) = url.strip_prefix("/api/call/") {
            let mut body = String::new();
            let _ = req.as_reader().read_to_string(&mut body);
            let args: Value = serde_json::from_str(&body).unwrap_or(Value::Null);
            let out = match call(&app, &emit, cmd, args) {
                Ok(v) => json!({ "ok": v }),
                Err(e) => json!({ "err": e }),
            };
            let _ = req.respond(tiny_http::Response::from_string(out.to_string()).with_header(json_hdr));
        } else if let Some(since) = url.strip_prefix("/api/events?since=") {
            let since: u64 = since.parse().unwrap_or(0);
            let list: Vec<Value> = events.lock().unwrap().iter().filter(|e| e.0 > since)
                .map(|e| json!({ "n": e.0, "name": e.1, "payload": e.2 })).collect();
            let _ = req.respond(tiny_http::Response::from_string(Value::Array(list).to_string()).with_header(json_hdr));
        } else {
            let rel = url.split('?').next().unwrap_or("/");
            let rel = if rel == "/" { "index.html" } else { rel.trim_start_matches('/') };
            if rel.contains("..") { let _ = req.respond(tiny_http::Response::empty(400)); continue; }
            match std::fs::read(ui.join(rel)) {
                Ok(bytes) => {
                    let ct = match rel.rsplit('.').next() {
                        Some("html") => "text/html; charset=utf-8", Some("css") => "text/css",
                        Some("js") => "text/javascript", Some("svg") => "image/svg+xml",
                        Some("png") => "image/png", Some("woff2") => "font/woff2", _ => "application/octet-stream" };
                    let h = tiny_http::Header::from_bytes("Content-Type", ct).unwrap();
                    let _ = req.respond(tiny_http::Response::from_data(bytes).with_header(h));
                }
                Err(_) => { let _ = req.respond(tiny_http::Response::empty(404)); }
            }
        }
    }
}
