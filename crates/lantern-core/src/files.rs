//! Reading the files a person attaches to a message.
//!
//! Text is read here. Image bytes are normalized by the desktop UI before local inference.

use crate::{CoreError, Result};
use serde::Serialize;
use std::io::Read;
use std::path::Path;

/// Read at most this much from one file. Chat context is limited, so a giant log
/// would only push the actual question out of the window.
const MAX_BYTES: u64 = 1024 * 1024;
const MAX_CHARS: usize = 24_000;

#[derive(Debug, Serialize)]
pub struct ReadFile {
    pub name: String,
    pub size: u64,
    /// "text", "image" or "binary".
    pub kind: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub text: Option<String>,
    pub truncated: bool,
}

fn is_image(path: &Path) -> bool {
    matches!(
        path.extension().map(|e| e.to_string_lossy().to_ascii_lowercase()).as_deref(),
        Some("png" | "jpg" | "jpeg" | "webp" | "gif" | "bmp" | "tif" | "tiff" | "ico" | "avif")
    )
}

pub fn read_file(path: &Path) -> Result<ReadFile> {
    let meta = std::fs::metadata(path)
        .map_err(|e| CoreError::Io(format!("could not open {}: {e}", path.display())))?;
    if !meta.is_file() {
        return Err(CoreError::Invalid("that is not a file".into()));
    }
    let name = path
        .file_name()
        .map(|n| n.to_string_lossy().into_owned())
        .ok_or_else(|| CoreError::Invalid("the file has no name".into()))?;

    if path.extension().map_or(false, |e| e.eq_ignore_ascii_case("gguf")) {
        return Err(CoreError::Invalid(
            "GGUF files are AI models, not documents. Manage models from the Models page.".into(),
        ));
    }

    let size = meta.len();
    if is_image(path) {
        return Ok(ReadFile { name, size, kind: "image".into(), text: None, truncated: false });
    }

    let mut buf = Vec::new();
    std::fs::File::open(path)
        .and_then(|f| f.take(MAX_BYTES).read_to_end(&mut buf))
        .map_err(|e| CoreError::Io(format!("could not read {name}: {e}")))?;

    if buf.contains(&0) {
        return Ok(ReadFile { name, size, kind: "binary".into(), text: None, truncated: size > MAX_BYTES });
    }

    let mut text = String::from_utf8_lossy(&buf).into_owned();
    let mut truncated = size > MAX_BYTES;
    if text.chars().count() > MAX_CHARS {
        text = text.chars().take(MAX_CHARS).collect();
        truncated = true;
    }
    Ok(ReadFile { name, size, kind: "text".into(), text: Some(text), truncated })
}
