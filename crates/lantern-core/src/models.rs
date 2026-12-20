use crate::util::is_safe_name;
use crate::{CoreError, Result};
use serde::{Deserialize, Serialize};
use std::fs;
use std::io::{Read, Write};
use std::path::{Path, PathBuf};

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, Default)]
#[serde(rename_all = "lowercase")]
pub enum Kind {
    #[default]
    Chat,
    Code,
    /// Image understanding (a prompt + an image in, text out).
    Vision,
    /// Image generation (text in, an image out).
    Image,
}

impl Kind {
    /// Whether this build's chat/code engine can use the model for text conversations.
    pub fn is_text(self) -> bool {
        matches!(self, Kind::Chat | Kind::Code)
    }
}

/// Optional description of a model file. Lives in `manifest.json` next to the bundled models,
/// or in `<file>.json` next to an imported one. Every field is optional.
#[derive(Debug, Clone, Default, Serialize, Deserialize)]
#[serde(default)]
pub struct ModelMeta {
    pub file: String,
    pub name: String,
    pub version: String,
    pub kind: Kind,
    pub description: String,
    /// Overrides Lantern's default system prompt for this model.
    pub system_prompt: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ModelEntry {
    pub id: String,
    pub name: String,
    pub version: String,
    pub kind: Kind,
    pub description: String,
    pub size_mb: u64,
    pub bundled: bool,
    /// Just the file name, e.g. `ember-v1.gguf`.
    pub file: String,
    pub system_prompt: Option<String>,
    #[serde(skip)]
    pub path: PathBuf,
}

pub struct ModelLibrary {
    bundled_dir: PathBuf,
    imported_dir: PathBuf,
}

impl ModelLibrary {
    pub fn new(bundled_dir: PathBuf, imported_dir: PathBuf) -> Self {
        Self { bundled_dir, imported_dir }
    }

    /// Finds every model: Lantern's bundled ones first, then anything the user imported.
    pub fn scan(&self) -> Vec<ModelEntry> {
        let mut out = scan_dir(&self.bundled_dir, true);
        out.extend(scan_dir(&self.imported_dir, false));
        for (drive,dir) in crate::model_storage::ModelStorage(&self.imported_dir).extra() {
            for mut model in scan_dir(&dir,false) {
                model.id=format!("imported:{drive}{}",model.file);
                out.push(model);
            }
        }
        out
    }

    pub fn find(&self, id: &str) -> Option<ModelEntry> {
        self.scan().into_iter().find(|m| m.id == id)
    }

    /// Finds an installed model by its file name, no matter whether it is bundled or imported.
    pub fn find_file(&self, file: &str) -> Option<ModelEntry> {
        self.scan().into_iter().find(|m| m.file.eq_ignore_ascii_case(file))
    }

    /// Picks a text model: the user's choice, else Lantern Ember, else any text model.
    /// The choice may be a chat or coding model; the unified interface can use either.
    pub fn pick_chat(&self, preferred_id: &str) -> Option<ModelEntry> {
        let all = self.scan();
        if !preferred_id.is_empty() {
            if let Some(m) = all.iter().find(|m| m.id == preferred_id && m.kind.is_text()) {
                return Some(m.clone());
            }
        }
        if let Some(m) = all.iter().find(|m| m.file.eq_ignore_ascii_case("ember-v1.gguf")) {
            return Some(m.clone());
        }
        all.iter()
            .find(|m| m.kind == Kind::Chat)
            .or_else(|| all.iter().find(|m| m.kind.is_text()))
            .cloned()
    }

    /// Coding always uses Lantern Logic. The user never has to pick a coding model.
    pub fn pick_code(&self) -> Option<ModelEntry> {
        self.find_file("logic-v1.gguf")
    }

    /// Copies a GGUF file into Lantern's own folder. Large files are copied in chunks and
    /// `progress(done, total)` is called as it goes; return `false` from it to cancel.
    pub fn import(&self, src: &Path, mut progress: impl FnMut(u64, u64) -> bool) -> Result<ModelEntry> {
        let mut f = fs::File::open(src).map_err(|e| CoreError::Io(format!("cannot open {}: {e}", src.display())))?;
        let mut magic = [0u8; 4];
        if f.read_exact(&mut magic).is_err() || &magic != b"GGUF" {
            return Err(CoreError::Invalid("that file is not a GGUF model".into()));
        }
        let total = f.metadata().map(|m| m.len()).unwrap_or(0);
        let name = src.file_name().and_then(|n| n.to_str()).unwrap_or("model.gguf").to_string();
        if !is_safe_name(&name) || !name.to_ascii_lowercase().ends_with(".gguf") {
            return Err(CoreError::Invalid("the file name has unsupported characters; rename it and try again".into()));
        }
        fs::create_dir_all(&self.imported_dir).map_err(|e| CoreError::Io(e.to_string()))?;
        let dst = self.imported_dir.join(&name);
        if dst.exists() {
            return Err(CoreError::Invalid(format!("a model named {name} is already imported")));
        }
        // Make sure the disk has room before copying many gigabytes.
        let tmp = dst.with_extension("gguf.part");
        let result = (|| -> std::io::Result<bool> {
            let mut out = fs::File::create(&tmp)?;
            out.write_all(&magic)?;
            let mut done = 4u64;
            let mut buf = vec![0u8; 8 * 1024 * 1024];
            loop {
                let n = f.read(&mut buf)?;
                if n == 0 { break; }
                out.write_all(&buf[..n])?;
                done += n as u64;
                if !progress(done, total) { return Ok(false); }
            }
            out.sync_all()?;
            Ok(true)
        })();
        match result {
            Ok(true) => {
                fs::rename(&tmp, &dst).map_err(|e| CoreError::Io(e.to_string()))?;
                self.find(&format!("imported:{name}")).ok_or_else(|| CoreError::Io("import finished but the model was not found".into()))
            }
            Ok(false) => { let _ = fs::remove_file(&tmp); Err(CoreError::Cancelled) }
            Err(e) => {
                let _ = fs::remove_file(&tmp);
                Err(CoreError::Io(format!("copy failed (is the disk full?): {e}")))
            }
        }
    }

    /// Removes an imported model. Bundled models are part of the installation and cannot be removed.
    pub fn remove_imported(&self, id: &str) -> Result<()> {
        let Some(_) = id.strip_prefix("imported:") else {
            return Err(CoreError::Invalid("bundled models cannot be removed".into()));
        };
        let entry=self.find(id).ok_or_else(||CoreError::NotFound(id.into()))?;
        if !is_safe_name(&entry.file) || entry.bundled {
            return Err(CoreError::Invalid("bad model id".into()));
        }
        let file=entry.file;
        let p=entry.path;
        if !p.is_file() {
            return Err(CoreError::NotFound(id.into()));
        }
        fs::remove_file(&p).map_err(|e| CoreError::Io(e.to_string()))?;
        let _ = fs::remove_file(sidecar(&p));
        if file=="vision-preview.gguf" {let _=fs::remove_file(p.with_extension("mmproj"));}
        Ok(())
    }
}

fn sidecar(model: &Path) -> PathBuf {
    let mut s = model.as_os_str().to_owned();
    s.push(".json");
    PathBuf::from(s)
}

fn scan_dir(dir: &Path, bundled: bool) -> Vec<ModelEntry> {
    let manifest: Vec<ModelMeta> = fs::read(dir.join("manifest.json"))
        .ok()
        .and_then(|b| {
            #[derive(Deserialize)]
            struct M { models: Vec<ModelMeta> }
            serde_json::from_slice::<M>(&b).ok().map(|m| m.models)
        })
        .unwrap_or_default();

    let Ok(rd) = fs::read_dir(dir) else { return vec![] };
    let mut files: Vec<PathBuf> = rd
        .flatten()
        .map(|e| e.path())
        .filter(|p| p.is_file() && is_model_file(p))
        .collect();
    files.sort();

    files
        .into_iter()
        .filter_map(|p| {
            let file = p.file_name()?.to_str()?.to_string();
            let meta = manifest.iter().find(|m| m.file == file).cloned().or_else(|| {
                fs::read(sidecar(&p)).ok().and_then(|b| serde_json::from_slice::<ModelMeta>(&b).ok())
            });
            let described = meta.is_some();
            let mut meta = meta.unwrap_or_default();
            let stem = file.rsplit_once('.').map_or(file.as_str(), |(s, _)| s).to_string();
            if !described {
                // No description given: guess from the file name.
                let lower = stem.to_ascii_lowercase();
                // Files that were downloaded before the sidecar existed still get
                // their real Lantern name, so they never show up as "logic-v1".
                if let Some((name, version)) = known_name(&lower) {
                    meta.name = name.into();
                    meta.version = version.into();
                }
                meta.kind = if lower.contains("vision") {
                    Kind::Vision
                } else if lower.contains("iris") || lower.contains("diffus") || lower.contains("image") {
                    Kind::Image
                } else if lower.contains("logic") || lower.contains("code") || lower.contains("coder") {
                    Kind::Code
                } else {
                    Kind::Chat
                };
            }
            Some(ModelEntry {
                id: format!("{}:{}", if bundled { "bundled" } else { "imported" }, file),
                name: if meta.name.is_empty() { stem } else { meta.name },
                version: meta.version,
                kind: meta.kind,
                description: meta.description,
                size_mb: fs::metadata(&p).map(|m| m.len() / (1024 * 1024)).unwrap_or(0),
                bundled,
                file,
                system_prompt: meta.system_prompt,
                path: p,
            })
        })
        .collect()
}

/// Lantern's own file names, used when a model has no description file yet.
fn known_name(stem: &str) -> Option<(&'static str, &'static str)> {
    match stem {
        "ember-v1" => Some(("Lantern Ember", "1")),
        "logic-v1" => Some(("Lantern Logic", "1")),
        "iris-v1" => Some(("Lantern Iris", "1")),
        "vision-preview" => Some(("Lantern Vision Preview", "Preview")),
        "vision-v1" => Some(("Lantern Vision", "1")),
        _ => None,
    }
}

fn is_model_file(p: &Path) -> bool {
    p.extension().map_or(false, |x| {
        x.eq_ignore_ascii_case("gguf") || x.eq_ignore_ascii_case("safetensors")
    })
}
