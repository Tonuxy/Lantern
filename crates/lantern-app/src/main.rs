// Hide the extra console window in release builds on Windows.
#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

mod voice;
#[cfg(windows)] mod talk;

use lantern_core::{call as core_call, locate_models, locate_runtime, strip_verbatim, Emit, Lantern, Paths};
use serde_json::{json, Value};
use std::sync::Arc;
use tauri::{Emitter, Manager};

/// The one command the interface uses: `call(cmd, args)`. See lantern-core/src/api.rs.
#[tauri::command]
async fn call(app: tauri::AppHandle, state: tauri::State<'_, Arc<Lantern>>, cmd: String, args: Value) -> Result<Value, String> {
    #[cfg(windows)]
    if cmd.starts_with("voice_") || matches!(cmd.as_str(),"cursor_move"|"cursor_stop") {
        return tauri::async_runtime::spawn_blocking(move || talk::handle(app,&cmd,args)).await.map_err(|e|e.to_string())?;
    }
    #[cfg(windows)]
    if cmd == "install_update" {
        static LOCK: std::sync::Mutex<()> = std::sync::Mutex::new(());
        let core=state.inner().clone();
        let version=args["version"].as_str().ok_or("Missing version")?.to_owned();
        return tauri::async_runtime::spawn_blocking(move || {
            let _guard=LOCK.try_lock().map_err(|_|"Update already in progress")?;
            let idle=|| {
                let s=core.status();
                if s.generating || s.downloading.is_some(){Err("Lantern busy")}else{Ok(())}
            };
            idle()?;
            let dir=app.path().app_cache_dir().map_err(|e|e.to_string())?.join("updates");
            let path=lantern_core::download_update(&dir,&version,|percent|{
                let _=app.emit("lantern",json!({"name":"update_progress","payload":percent}));
            })?;
            idle()?;
            std::process::Command::new(&path)
                .current_dir(&dir)
                .arg("/S").arg(format!("/UPDATEPID={}", std::process::id()))
                .spawn().map_err(|e|e.to_string())?;
            app.exit(0);
            Ok(Value::Null)
        }).await.map_err(|e|e.to_string())?;
    }
    let emit: Emit = Arc::new(move |name: &str, payload: Value| {
        let _ = app.emit("lantern", json!({ "name": name, "payload": payload }));
    });
    if cmd == "sandbox" || cmd == "update_check" {
        let core = state.inner().clone();
        return tauri::async_runtime::spawn_blocking(move || {
            core_call(&core, &emit, &cmd, args)
        })
        .await
        .map_err(|e| e.to_string())?;
    }
    core_call(state.inner(), &emit, &cmd, args)
}

fn main() {
    tauri::Builder::default()
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_opener::init())
        .setup(|app| {
            let resource_dir = app.path().resource_dir().ok().map(strip_verbatim);
            let exe_dir = std::env::current_exe().ok().and_then(|p| p.parent().map(|d| strip_verbatim(d.to_path_buf())));
            let data_dir = app.path().app_data_dir()?;

            // Once setup has restarted this exact version its cached installer is disposable.
            if let Ok(cache)=app.path().app_cache_dir(){
                let file=cache.join("updates").join(concat!("Lantern-Setup-",env!("CARGO_PKG_VERSION"),"-x64.exe"));
                if file.is_file(){std::thread::spawn(move || {
                    std::thread::sleep(std::time::Duration::from_secs(5));
                    let _=std::fs::remove_file(file);
                });}
            }
            let models = locate_models(resource_dir.as_deref(), exe_dir.as_deref());
            let mut extra = vec![];
            if cfg!(debug_assertions) {
                extra.push(lantern_engine::dev_runtime_dir());
            }
            let runtime = locate_runtime(resource_dir.as_deref(), exe_dir.as_deref(), &extra);

            app.manage(Arc::new(Lantern::new(Paths { data_dir, bundled_models_dir: models }, runtime)));
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![call, voice::dictate])
        .run(tauri::generate_context!())
        .expect("Lantern could not start");
}
