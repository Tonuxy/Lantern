//! Stdio transport for local preview UI tests. Only exposes preview operations.
//! Usage: preview_check <scratch root>. Put fixtures under Documents/Lantern in that root.
use lantern_core::{call, Emit, Lantern, Paths};
use serde_json::{json, Value};
use std::io::{self, BufRead};
use std::sync::Arc;
fn main() {
    let dir = std::path::PathBuf::from(std::env::args_os().nth(1).expect("scratch directory"));
    let dir = std::path::absolute(dir).unwrap();
    let original = std::env::var_os("USERPROFILE");
    std::env::set_var("USERPROFILE", &dir);
    let paths = Paths {
        data_dir: dir.join("data"),
        bundled_models_dir: dir.join("models"),
    };
    let app = Arc::new(Lantern::new(paths, None));
    if let Some(home) = original {
        std::env::set_var("USERPROFILE", home);
    }
    let emit: Emit = Arc::new(|_, _| {});
    for line in io::stdin().lock().lines().map_while(Result::ok) {
        let args: Value = serde_json::from_str(&line).unwrap();
        let response = match call(&app, &emit, "sandbox", args) {
            Ok(v) => json!({"ok":v}),
            Err(e) => json!({"err":e}),
        };
        println!("{response}");
    }
}
