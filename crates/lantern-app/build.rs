use std::{env, fs, path::PathBuf};

fn main() {
    // Gather llama.cpp's libraries into ./runtime so the installer can ship them next to lantern.exe.
    let dest = PathBuf::from(env::var("CARGO_MANIFEST_DIR").unwrap()).join("runtime");
    fs::create_dir_all(&dest).unwrap();
    if let Ok(from) = env::var("DEP_LANTERN_ENGINE_RUNTIME_DIR") {
        if let Ok(rd) = fs::read_dir(&from) {
            for e in rd.flatten() {
                let name = e.file_name();
                if e.path().is_file() {
                    let _ = fs::copy(e.path(), dest.join(name));
                }
            }
        }
    }
    println!("cargo:rerun-if-env-changed=DEP_LANTERN_ENGINE_RUNTIME_DIR");
    // Linux development runs: let the program find llama.cpp's libraries (Windows uses DLLs beside the .exe).
    if env::var("CARGO_CFG_TARGET_OS").map_or(false, |t| t == "linux") {
        println!("cargo:rustc-link-arg=-Wl,-rpath,$ORIGIN");
        if let Ok(from) = env::var("DEP_LANTERN_ENGINE_RUNTIME_DIR") {
            println!("cargo:rustc-link-arg=-Wl,-rpath,{from}");
        }
    }
    println!("cargo:rerun-if-changed=ui");
    tauri_build::build();
}
