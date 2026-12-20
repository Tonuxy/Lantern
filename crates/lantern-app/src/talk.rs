use base64::{engine::general_purpose::STANDARD, Engine as _};
use serde_json::{json, Value};
use std::{
    io::Read,
    sync::atomic::{AtomicBool, Ordering},
    time::Duration,
};
use tauri::Manager;

static STOP: AtomicBool = AtomicBool::new(false);
#[repr(C)]
struct Blob {
    size: u32,
    data: *mut u8,
}
#[link(name = "crypt32")]
extern "system" {
    fn CryptProtectData(
        input: *const Blob,
        desc: usize,
        entropy: usize,
        reserved: usize,
        prompt: usize,
        flags: u32,
        out: *mut Blob,
    ) -> i32;
    fn CryptUnprotectData(
        input: *const Blob,
        desc: usize,
        entropy: usize,
        reserved: usize,
        prompt: usize,
        flags: u32,
        out: *mut Blob,
    ) -> i32;
}
#[link(name = "kernel32")]
extern "system" {
    fn LocalFree(data: *mut u8) -> usize;
}
fn protect(data: &[u8], save: bool) -> Result<Vec<u8>, String> {
    let input = Blob {
        size: data.len() as u32,
        data: data.as_ptr() as *mut u8,
    };
    let mut out = Blob {
        size: 0,
        data: std::ptr::null_mut(),
    };
    unsafe {
        let f = if save {
            CryptProtectData
        } else {
            CryptUnprotectData
        };
        if f(&input, 0, 0, 0, 0, 1, &mut out) == 0 {
            return Err("Windows credential protection failed".into());
        }
        let result = std::slice::from_raw_parts(out.data, out.size as usize).to_vec();
        LocalFree(out.data);
        Ok(result)
    }
}
#[repr(C)]
struct Point {
    x: i32,
    y: i32,
}
#[link(name = "user32")]
extern "system" {
    fn GetCursorPos(p: *mut Point) -> i32;
    fn SetCursorPos(x: i32, y: i32) -> i32;
    fn GetAsyncKeyState(k: i32) -> i16;
    fn GetSystemMetrics(i: i32) -> i32;
}
fn motion(args: &Value) -> Result<Value, String> {
    let mut p = Point { x: 0, y: 0 };
    STOP.store(false, Ordering::SeqCst);
    let (w, h) = unsafe {
        if GetCursorPos(&mut p) == 0 {
            return Err("Cursor unavailable".into());
        }
        (GetSystemMetrics(0), GetSystemMetrics(1))
    };
    let n = args["distance"].as_i64().unwrap_or(200).clamp(1, 3000) as i32;
    let (x, y) = match args["direction"].as_str() {
        Some("left") => (p.x - n, p.y),
        Some("right") => (p.x + n, p.y),
        Some("up") => (p.x, p.y - n),
        Some("down") => (p.x, p.y + n),
        Some("center") => (w / 2, h / 2),
        Some("point") => (
            args["x"]
                .as_i64()
                .ok_or("Missing x")?
                .clamp(0, w as i64 - 1) as i32,
            args["y"]
                .as_i64()
                .ok_or("Missing y")?
                .clamp(0, h as i64 - 1) as i32,
        ),
        _ => return Err("Unknown direction".into()),
    };
    let mut prev = (p.x, p.y);
    for i in 1..=75 {
        let t = i as f64 / 75.;
        let t = t * t * (3. - 2. * t);
        let next = (
            (p.x as f64 + (x - p.x) as f64 * t).round() as i32,
            (p.y as f64 + (y - p.y) as f64 * t).round() as i32,
        );
        let mut now = Point { x: 0, y: 0 };
        unsafe {
            if STOP.load(Ordering::SeqCst)
                || GetAsyncKeyState(27) < 0
                || GetCursorPos(&mut now) == 0
                || (now.x, now.y) != prev
            {
                return Ok(json!(false));
            }
            if SetCursorPos(next.0, next.1) == 0 {
                return Err("Windows blocked movement".into());
            }
        }
        prev = next;
        std::thread::sleep(Duration::from_millis(16));
    }
    Ok(json!(true))
}
pub fn handle(app: tauri::AppHandle, cmd: &str, args: Value) -> Result<Value, String> {
    if cmd == "cursor_stop" {
        STOP.store(true, Ordering::SeqCst);
        return Ok(Value::Null);
    }
    if cmd == "cursor_move" {
        return motion(&args);
    }
    let provider = args["provider"].as_str().ok_or("Select a provider")?;
    let (url, model, voice) = match provider {
        "groq" => (
            "https://api.groq.com/openai/v1/audio/speech",
            "canopylabs/orpheus-v1-english",
            "troy",
        ),
        "openai" => (
            "https://api.openai.com/v1/audio/speech",
            "gpt-4o-mini-tts",
            "ash",
        ),
        _ => return Err("Unknown voice provider".into()),
    };
    let dir = app.path().app_data_dir().map_err(|e| e.to_string())?;
    let path = dir.join(format!("voice-{provider}.dpapi"));
    match cmd {
        "voice_has_key" => return Ok(json!(path.is_file())),
        "voice_key" => {
            let key = args["key"].as_str().ok_or("Missing key")?.trim();
            if key.is_empty() {
                if path.exists() {
                    std::fs::remove_file(path).map_err(|e| e.to_string())?;
                }
            } else {
                if key.len() > 512 || !key.bytes().all(|b| b.is_ascii_graphic()) {
                    return Err("Invalid API key".into());
                }
                std::fs::create_dir_all(dir).map_err(|e| e.to_string())?;
                std::fs::write(path, protect(key.as_bytes(), true)?).map_err(|e| e.to_string())?;
            }
            return Ok(Value::Null);
        }
        "voice_speak" => {}
        _ => return Err("Unknown voice command".into()),
    }
    let key = String::from_utf8(protect(
        &std::fs::read(path).map_err(|_| "No saved key")?,
        false,
    )?)
    .map_err(|_| "Invalid key")?;
    let text = args["text"].as_str().ok_or("Missing speech")?;
    if text.is_empty() || text.chars().count() > 200 {
        return Err("Invalid speech length".into());
    }
    let mut body = json!({"model":model,"voice":voice,"input":text,"response_format":"wav"});
    if provider == "openai" {
        body["instructions"] = json!(
            "Warm, clear conversational male voice, medium pitch, slightly bright, never booming."
        )
    }
    let response = ureq::AgentBuilder::new()
        .redirects(0)
        .timeout(Duration::from_secs(30))
        .build()
        .post(url)
        .set("Authorization", &format!("Bearer {key}"))
        .set("Content-Type", "application/json")
        .send_string(&body.to_string())
        .map_err(|_| "Speech provider unavailable")?;
    let mut bytes = Vec::new();
    response
        .into_reader()
        .take(8 * 1024 * 1024)
        .read_to_end(&mut bytes)
        .map_err(|_| "Audio download failed")?;
    if !bytes.starts_with(b"RIFF") {
        return Err("Invalid audio".into());
    }
    Ok(json!(STANDARD.encode(bytes)))
}
