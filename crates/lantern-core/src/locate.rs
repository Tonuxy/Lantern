//! Finds Lantern's bundled models and runtime libraries, wherever the app was installed.

use std::path::{Path, PathBuf};

fn has_file(dir: &Path, pred: impl Fn(&str) -> bool) -> bool {
    std::fs::read_dir(dir)
        .map(|rd| rd.flatten().any(|e| e.path().is_file() && pred(&e.file_name().to_string_lossy().to_ascii_lowercase())))
        .unwrap_or(false)
}

/// Windows gives paths like `\\?\C:\Program Files\...`. Plain paths are friendlier to C libraries.
pub fn strip_verbatim(p: PathBuf) -> PathBuf {
    let s = p.to_string_lossy().into_owned();
    match s.strip_prefix(r"\\?\") {
        Some(rest) if !rest.starts_with("UNC\\") => PathBuf::from(rest),
        _ => p,
    }
}

/// Where the installer put the `models` folder.
///
/// Order: `LANTERN_MODELS_DIR` (for testing), next to the installed app, and (debug builds only)
/// the `models` folder of the source tree. The first folder that really contains a `.gguf` wins.
pub fn locate_models(resource_dir: Option<&Path>, exe_dir: Option<&Path>) -> PathBuf {
    locate_models_with(std::env::var_os("LANTERN_MODELS_DIR").map(PathBuf::from), resource_dir, exe_dir)
}

pub fn locate_models_with(env_dir: Option<PathBuf>, resource_dir: Option<&Path>, exe_dir: Option<&Path>) -> PathBuf {
    let mut cands: Vec<PathBuf> = vec![];
    cands.extend(env_dir);
    for base in [resource_dir, exe_dir].into_iter().flatten() {
        cands.push(base.join("models"));
        cands.push(base.join("resources").join("models"));
    }
    if cfg!(debug_assertions) {
        if let Some(e) = exe_dir {
            for up in e.ancestors().take(5) {
                cands.push(up.join("models"));
            }
        }
    }
    let is_model = |n: &str| n.ends_with(".gguf") || n.ends_with(".safetensors");
    if let Some(d) = cands.iter().find(|d| has_file(d, is_model)) {
        return d.clone();
    }
    if let Some(d) = cands.iter().find(|d| d.is_dir()) {
        return d.clone();
    }
    cands.into_iter().next().unwrap_or_else(|| PathBuf::from("models"))
}

/// Where the inference libraries (llama, ggml and the GPU/CPU backends) live.
pub fn locate_runtime(resource_dir: Option<&Path>, exe_dir: Option<&Path>, extra: &[PathBuf]) -> Option<PathBuf> {
    let mut cands: Vec<PathBuf> = vec![];
    if let Some(v) = std::env::var_os("LANTERN_RUNTIME_DIR") {
        cands.push(PathBuf::from(v));
    }
    for base in [resource_dir, exe_dir].into_iter().flatten() {
        cands.push(base.to_path_buf());
        cands.push(base.join("runtime"));
    }
    cands.extend(extra.iter().cloned());
    cands.into_iter().find(|d| has_file(d, |n| n.contains("ggml-cpu")))
}
