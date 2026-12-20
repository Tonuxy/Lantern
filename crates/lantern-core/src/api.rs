//! The single doorway between the user interface and Lantern.
//!
//! The UI sends a command name plus JSON arguments and gets JSON back. Long jobs (chatting,
//! importing a model) run on their own thread and report progress as events.
//! The desktop app and the browser test harness both use exactly this function.

use crate::{ChatEvent, Kind, Lantern, Settings};
use serde_json::{json, Value};
use std::path::PathBuf;
use std::sync::Arc;

pub type Emit = Arc<dyn Fn(&str, Value) + Send + Sync>;

fn s<'a>(args: &'a Value, key: &str) -> Result<&'a str, String> {
    args.get(key).and_then(|v| v.as_str()).ok_or_else(|| format!("missing argument: {key}"))
}

fn ok<T: serde::Serialize>(v: T) -> Result<Value, String> {
    serde_json::to_value(v).map_err(|e| e.to_string())
}

fn kind(args: &Value) -> Kind {
    if args.get("mode").and_then(|v| v.as_str()) == Some("code") { Kind::Code } else { Kind::Chat }
}

pub fn call(app: &Arc<Lantern>, emit: &Emit, cmd: &str, args: Value) -> Result<Value, String> {
    match cmd {
        "app_info" => Ok(json!({ "name": "Lantern", "version": env!("CARGO_PKG_VERSION") })),
        "update_check" => ok(crate::updates::check()?),
        "status" => ok(app.status()),

        "sandbox" => app.sandbox.request(app.workspace(), &args),
        "settings_get" => ok(app.settings()),
        "settings_set" => {
            let new: Settings = serde_json::from_value(args.get("settings").cloned().unwrap_or(Value::Null))
                .map_err(|e| format!("invalid settings: {e}"))?;
            ok(app.set_settings(new).map_err(|e| e.to_string())?)
        }

        "models_list" => ok(app.models()),
        "models_catalog" => ok(app.catalog()),
        "model_storage" => ok(app.model_storage()),
        "model_drive_set" => {
            app.select_drive(s(&args,"drive")?).map_err(|e|e.to_string())?;
            ok(app.model_storage())
        }
        "stats_get" => Ok(json!({
            "usage": app.usage(),
            "conversations": app.conversation_count(),
            "workspace": app.workspace().display().to_string(),
        })),
        "action_answer" => {
            let id = s(&args, "id")?.to_string();
            let allow = args.get("allow").and_then(|v| v.as_bool()).unwrap_or(false);
            app.answer_action(&id, allow);
            Ok(Value::Null)
        }
        "file_read" => {
            let path = PathBuf::from(s(&args, "path")?);
            let file=crate::files::read_file(&path).map_err(|e|e.to_string())?;
            let mut value=json!(file);
            if file.kind=="image"{
                use base64::Engine;
                use std::io::Read;
                let mut bytes=Vec::new();
                std::fs::File::open(&path).map_err(|e|e.to_string())?.take(16*1024*1024+1).read_to_end(&mut bytes).map_err(|e|e.to_string())?;
                if bytes.len()>16*1024*1024{return Err("Choose an image smaller than 16 MB.".into())}
                value["bytes"]=json!(base64::engine::general_purpose::STANDARD.encode(bytes));
            }
            Ok(value)
        }
        "model_download" => {
            let slot = s(&args, "slot")?.to_string();
            let (app, emit) = (app.clone(), emit.clone());
            std::thread::spawn(move || {
                let slot_for_events = slot.clone();
                let mut last: Option<(&'static str, u64)> = None;
                let r = app.download_model(&slot, |p| {
                    let pct = if p.total > 0 { p.done * 100 / p.total } else { 0 };
                    if last != Some((p.phase.as_str(), pct)) {
                        last = Some((p.phase.as_str(), pct));
                        emit("model_download_progress", json!({
                            "slot": slot_for_events,
                            "phase": p.phase.as_str(),
                            "done": p.done,
                            "total": p.total,
                            "percent": pct,
                        }));
                    }
                });
                match r {
                    Ok(m) => emit("model_download_done", json!({ "slot": slot_for_events, "model": m })),
                    Err(e) => emit("model_download_done", json!({ "slot": slot_for_events, "error": e.to_string() })),
                }
            });
            Ok(Value::Null)
        }
        "model_download_cancel" => { app.cancel_download(); Ok(Value::Null) }
        "model_load" => {
            // Loading can take many seconds, so do it on a thread and report when done.
            let id = s(&args, "id")?.to_string();
            let (app, emit) = (app.clone(), emit.clone());
            std::thread::spawn(move || {
                emit("model_loading", json!({ "id": id }));
                match app.load_model(&id) {
                    Ok(d) => emit("model_loaded", json!({ "id": id, "details": d })),
                    Err(e) => emit("model_error", json!({ "id": id, "error": e.to_string() })),
                }
            });
            Ok(Value::Null)
        }
        "model_unload" => { app.unload_model().map_err(|e| e.to_string())?; Ok(Value::Null) }
        "model_remove" => { app.remove_model(s(&args, "id")?).map_err(|e| e.to_string())?; Ok(Value::Null) }
        "memory_set_name" => { app.set_name(s(&args, "name")?).map_err(|e| e.to_string())?; Ok(Value::Null) }
        "memory_list" => ok(app.memories()),
        "memory_delete" => { app.delete_memory(s(&args, "id")?).map_err(|e| e.to_string())?; Ok(Value::Null) }
        "memory_clear" => { app.clear_memories().map_err(|e| e.to_string())?; Ok(Value::Null) }
        "model_import" => {
            let path = PathBuf::from(s(&args, "path")?);
            let (app, emit) = (app.clone(), emit.clone());
            std::thread::spawn(move || {
                let mut last = 0u64;
                let r = app.import_model(&path, |done, total| {
                    let pct = if total > 0 { done * 100 / total } else { 0 };
                    if pct != last { last = pct; emit("import_progress", json!({ "percent": pct })); }
                    true
                });
                match r {
                    Ok(m) => emit("import_done", json!({ "model": m })),
                    Err(e) => emit("import_done", json!({ "error": e.to_string() })),
                }
            });
            Ok(Value::Null)
        }

        "conv_list" => ok(app.conversations(args.get("query").and_then(|v| v.as_str()).unwrap_or(""))),
        "conv_new" => ok(app.new_conversation(kind(&args)).map_err(|e| e.to_string())?),
        "conv_get" => ok(app.conversation(s(&args, "id")?).map_err(|e| e.to_string())?),
        "conv_rename" => { app.rename_conversation(s(&args, "id")?, s(&args, "title")?).map_err(|e| e.to_string())?; Ok(Value::Null) }
        "conv_delete" => { app.delete_conversation(s(&args, "id")?).map_err(|e| e.to_string())?; Ok(Value::Null) }
        "conv_delete_all" => { app.delete_all_conversations().map_err(|e| e.to_string())?; Ok(Value::Null) }

        "chat_send" => {
            let id = s(&args, "id")?.to_string();
            let text = args.get("text").and_then(|v| v.as_str()).unwrap_or("").to_string();
            let context = args.get("context").and_then(|v| v.as_str()).unwrap_or("").to_string();
            let files: Vec<String> = args
                .get("files")
                .and_then(|v| v.as_array())
                .map(|a| a.iter().filter_map(|v| v.as_str().map(str::to_string)).collect())
                .unwrap_or_default();
            let images:Vec<String>=serde_json::from_value(args.get("images").cloned().unwrap_or_else(||json!([]))).map_err(|_|"Invalid image attachments")?;
            let regenerate = args.get("regenerate").and_then(|v| v.as_bool()).unwrap_or(false);
            if app.status().generating { return Err(crate::CoreError::Busy.to_string()); }
            let (app, emit) = (app.clone(), emit.clone());
            std::thread::spawn(move || {
                let cid = id.clone();
                let e2 = emit.clone();
                let r = app.send_media(&id, &text, &context, &files, &images, regenerate, move |ev: ChatEvent| {
                    e2("chat", json!({ "id": cid, "event": ev }));
                });
                match r {
                    Ok(()) => emit("chat_end", json!({ "id": id })),
                    Err(e) => emit("chat_end", json!({ "id": id, "error": e.to_string() })),
                }
            });
            Ok(Value::Null)
        }
        "chat_stop" => { app.stop(); Ok(Value::Null) }

        other => Err(format!("unknown command: {other}")),
    }
}
