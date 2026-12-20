//! Lantern's own model line-up.
//!
//! Text models come from Tonuxy/Lantern. Vision uses a pinned ggml-org model and projector.
//! The catalog is deliberately a fixed list instead of a search, so the app can never quietly
//! install somebody else's model. Downloads are checked against the repository metadata and the
//! SHA-256 checksum Hugging Face publishes for the file.

use crate::models::{Kind, ModelEntry};
use serde::Serialize;

/// Repository for first-party models.
pub const HF_REPO: &str = "Tonuxy/Lantern";
pub const HF_AUTHOR: &str = "Tonuxy";
pub const VISION_SOURCE:&str="https://huggingface.co/ggml-org/Qwen3-VL-2B-Instruct-GGUF/resolve/ea6a11058182570be6436b9a2e4ee7f7b49f908d";
pub const VISION_FILES: [(&str, &str, u64, &str); 2] = [
    (
        "vision-preview.mmproj",
        "mmproj-Qwen3-VL-2B-Instruct-Q8_0.gguf",
        445053056,
        "69066c8f279ec85ff48ab4059f6ebba0d2932ca57667f2bbdac7d9805bca9e7b",
    ),
    (
        "vision-preview.gguf",
        "Qwen3-VL-2B-Instruct-Q8_0.gguf",
        1834427296,
        "b7802e29f71a9e5b5e3f83f613df898a2204342dcea71a231ea501d481813c39",
    ),
];
pub fn vision_ready(m: &ModelEntry) -> bool {
    if m.file.eq_ignore_ascii_case("vision-v1.gguf") {
        return m.kind == Kind::Vision
            && m.path.metadata().is_ok_and(|v| v.len() > 0)
            && m.path
                .with_extension("mmproj")
                .metadata()
                .is_ok_and(|v| v.is_file() && v.len() > 0);
    }
    m.file.eq_ignore_ascii_case("vision-preview.gguf")
        && VISION_FILES.iter().all(|(file, _, size, _)| {
            m.path
                .with_file_name(file)
                .metadata()
                .is_ok_and(|v| v.len() == *size)
        })
}

pub fn preferred_vision(installed: &[ModelEntry]) -> Option<&ModelEntry> {
    installed
        .iter()
        .filter(|m| vision_ready(m))
        .min_by_key(|m| !m.file.eq_ignore_ascii_case("vision-v1.gguf"))
}

#[derive(Debug, Clone, Copy)]
pub struct CatalogSpec {
    pub slot: &'static str,
    pub name: &'static str,
    pub version: &'static str,
    pub file: &'static str,
    pub kind: Kind,
    /// Short role shown in the interface.
    pub role: &'static str,
    pub description: &'static str,
    /// Whether this build can actually run the model.
    pub usable: bool,
    /// Shown when `usable` is false, so nothing looks finished that is not.
    pub note: &'static str,
}

pub const CATALOG: &[CatalogSpec] = &[
    CatalogSpec {
        slot: "ember",
        name: "Lantern Ember",
        version: "1",
        file: "ember-v1.gguf",
        kind: Kind::Chat,
        role: "Chat",
        description: "Everyday conversation, questions and explanations.",
        usable: true,
        note: "",
    },
    CatalogSpec {
        slot: "logic",
        name: "Lantern Logic",
        version: "1",
        file: "logic-v1.gguf",
        kind: Kind::Code,
        role: "Code",
        description: "Programming, files and commands. Auto uses it for coding requests.",
        usable: true,
        note: "",
    },
    CatalogSpec {
        slot: "iris",
        name: "Lantern Iris",
        version: "1",
        file: "iris-v1.safetensors",
        kind: Kind::Image,
        role: "Image generation",
        description: "Creates images locally from a text description.",
        usable: false,
        note: "The image engine is not enabled in this build yet.",
    },
    CatalogSpec {
        slot: "vision",
        name: "Lantern Vision Preview",
        version: "Preview",
        file: "vision-preview.gguf",
        kind: Kind::Vision,
        role: "Image understanding",
        description: "Answers image questions locally and shares screenshot details with Logic for coding. Qwen3-VL 2B · ggml-org.",
        usable: true,
        note: "",
    },
];

/// A catalog entry combined with what is actually installed on this computer.
#[derive(Debug, Clone, Serialize)]
pub struct CatalogModel {
    pub slot: String,
    pub name: String,
    pub version: String,
    pub file: String,
    pub kind: Kind,
    pub role: String,
    pub description: String,
    pub usable: bool,
    pub note: String,
    pub installed: bool,
    /// The id to pass to `model_load` / `settings.chat_model` when installed.
    pub model_id: Option<String>,
    pub size_mb: Option<u64>,
    /// `https://huggingface.co/Tonuxy/Lantern/resolve/main/<file>`
    pub url: String,
}

pub fn spec(slot: &str) -> Option<&'static CatalogSpec> {
    CATALOG.iter().find(|m| m.slot == slot)
}

pub fn build(installed: &[ModelEntry]) -> Vec<CatalogModel> {
    CATALOG
        .iter()
        .map(|s| {
            let found = if s.kind == Kind::Vision {
                preferred_vision(installed)
            } else {
                installed
                    .iter()
                    .find(|m| m.file.eq_ignore_ascii_case(s.file))
            };
            if let Some(m) = found.filter(|m| m.file.eq_ignore_ascii_case("vision-v1.gguf")) {
                let projector = m
                    .path
                    .with_extension("mmproj")
                    .metadata()
                    .map(|x| x.len())
                    .unwrap_or_default();
                return CatalogModel {
                    slot: s.slot.into(),
                    name: "Lantern Vision".into(),
                    version: "1".into(),
                    file: m.file.clone(),
                    kind: s.kind,
                    role: s.role.into(),
                    description: "Reads images locally and shares programming details with Logic."
                        .into(),
                    usable: true,
                    note: String::new(),
                    installed: true,
                    model_id: Some(m.id.clone()),
                    size_mb: Some(m.size_mb + (projector >> 20)),
                    url: String::new(),
                };
            }
            CatalogModel {
                slot: s.slot.to_string(),
                name: s.name.to_string(),
                version: s.version.to_string(),
                file: s.file.to_string(),
                kind: s.kind,
                role: s.role.to_string(),
                description: s.description.to_string(),
                usable: s.usable,
                note: s.note.to_string(),
                installed: found.is_some(),
                model_id: found.map(|m| m.id.clone()),
                size_mb: if s.kind == Kind::Vision {
                    Some(VISION_FILES.iter().map(|f| f.2).sum::<u64>() >> 20)
                } else {
                    // Published byte sizes keep the catalog useful offline before installation.
                    found.map(|m| m.size_mb).or_else(|| match s.slot {
                        "ember" => Some(2_322_153_696u64 >> 20),
                        "logic" => Some(5_136_178_880u64 >> 20),
                        _ => None,
                    })
                },
                url: if s.kind == Kind::Vision {
                    format!("{VISION_SOURCE}/{}", VISION_FILES[1].1)
                } else {
                    format!("https://huggingface.co/{HF_REPO}/resolve/main/{}", s.file)
                },
            }
        })
        .collect()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn catalog_stays_on_tonuxys_repository() {
        assert_eq!(HF_REPO, "Tonuxy/Lantern");
        assert_eq!(HF_AUTHOR, "Tonuxy");
        assert_eq!(CATALOG.len(), 4);
        assert!(build(&[]).iter().filter(|m|m.usable).all(|m|m.size_mb.unwrap_or(0)>0));
        assert!(CATALOG
            .iter()
            .all(|m| m.file.ends_with(".gguf") || m.file.ends_with(".safetensors")));
        assert!(spec("vision").unwrap().usable);
        assert!(VISION_FILES.iter().all(|f| f.3.len() == 64));
    }
}
