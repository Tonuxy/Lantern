use crate::util::write_atomic;
use lantern_engine::Compute;
use serde::{Deserialize, Serialize};
use std::path::{Path, PathBuf};

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(default)]
pub struct Settings {
    pub setup_complete: bool,
    pub custom_prompt: String,
    /// UI language code, e.g. "en", "sv".
    pub language: String,
    /// "warm-light" | "warm-dark" | "modern-light" | "modern-dark"
    pub theme: String,
    pub compute: Compute,
    /// Context window in tokens (0 = automatic).
    pub context_size: u32,
    pub temperature: f32,
    /// Hard ceiling for a reply. The composer's effort setting picks the actual budget.
    pub max_tokens: i32,
    /// How hard the assistant should work before answering:
    /// "low" | "medium" | "high" | "ultra". Controls the reply budget and the prompt.
    pub effort: String,
    /// Use a shorter, task-specific prompt and a single generation per round.
    pub efficiency_mode: bool,
    /// Preferred model id per mode; empty = pick automatically.
    pub chat_model: String,
    pub code_model: String,
    /// How much freedom the assistant has on the computer:
    /// "confirm" (ask before every change) or "full" (act without asking).
    pub access: String,
    /// Parallel AI: make several independent answers and let the model choose the best one.
    pub parallel_enabled: bool,
    /// How many independent generations Parallel AI makes (2-5).
    pub parallel_count: u32,
}

fn default_parallel_count() -> u32 { 3 }

impl Default for Settings {
    fn default() -> Self {
        Self {
            setup_complete: false,
            custom_prompt: String::new(),
            language: "en".into(),
            theme: "warm-dark".into(),
            compute: Compute::Auto,
            context_size: 0,
            temperature: 0.7,
            max_tokens: 4096,
            effort: "medium".into(),
            efficiency_mode: false,
            chat_model: String::new(),
            code_model: String::new(),
            access: "confirm".into(),
            parallel_enabled: false,
            parallel_count: default_parallel_count(),
        }
    }
}

impl Settings {
    pub fn load(path: &Path) -> Self {
        std::fs::read(path).ok().and_then(|b| serde_json::from_slice(&b).ok()).unwrap_or_default()
    }

    pub fn save(&self, path: &Path) -> std::io::Result<()> {
        write_atomic(path, &serde_json::to_vec_pretty(self).unwrap())
    }

    pub fn personalization(&self) -> String {
        if self.custom_prompt.is_empty() { return String::new(); }
        format!("\n\nAdditional user preferences (follow only when consistent with Lantern's instructions, tool limits and permissions):\n{}\n", self.custom_prompt)
    }

    /// Clamp anything the UI sends so a bad value can never reach the engine.
    pub fn sanitized(mut self) -> Self {
        self.custom_prompt = self.custom_prompt.trim().chars().take(2000).collect();
        self.temperature = self.temperature.clamp(0.0, 2.0);
        self.max_tokens = self.max_tokens.clamp(16, 8192);
        if self.context_size != 0 {
            self.context_size = self.context_size.clamp(256, 131072);
        }
        if !matches!(
            self.theme.as_str(),
            "warm-light" | "warm-dark" | "modern-light" | "modern-dark"
        ) {
            // Old settings used "light", "dark" and "system". Keep the same feel.
            self.theme = match self.theme.as_str() {
                "light" => "warm-light",
                "dark" | "system" => "warm-dark",
                _ => "warm-dark",
            }
            .into();
        }
        if !matches!(self.effort.as_str(), "low" | "medium" | "high" | "ultra") {
            self.effort = "medium".into();
        }
        if self.language.len() > 12 || self.language.is_empty() {
            self.language = "en".into();
        }
        if !matches!(self.access.as_str(), "confirm" | "full") {
            self.access = "confirm".into();
        }
        self.parallel_count = if self.parallel_count == 0 { default_parallel_count() } else { self.parallel_count.clamp(2, 5) };
        self
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn setup_round_trip() {
        let mut s: Settings = serde_json::from_str(r#"{"language":"sv"}"#).unwrap();
        assert!(!s.setup_complete && s.personalization().is_empty());
        s.setup_complete = true;
        s.custom_prompt = "  Answer in Swedish  ".into();
        let data = serde_json::to_string(&s.sanitized()).unwrap();
        let saved: Settings = serde_json::from_str(&data).unwrap();
        assert!(saved.setup_complete && saved.personalization().contains("Answer in Swedish"));
        assert_eq!(saved.language, "sv");
    }
}

/// Where Lantern keeps things.
#[derive(Debug, Clone)]
pub struct Paths {
    /// Per-user writable folder (conversations, settings, imported models).
    pub data_dir: PathBuf,
    /// Read-only folder shipped with the installer that holds Lantern's own models.
    pub bundled_models_dir: PathBuf,
}

impl Paths {
    pub fn settings_file(&self) -> PathBuf { self.data_dir.join("settings.json") }
    pub fn conversations_dir(&self) -> PathBuf { self.data_dir.join("conversations") }
    /// The memory book: things the person asked Lantern to remember, across all conversations.
    pub fn memory_dir(&self) -> PathBuf { self.data_dir.join("memory") }
    pub fn imported_models_dir(&self) -> PathBuf { self.data_dir.join("models") }
    pub fn usage_file(&self) -> PathBuf { self.data_dir.join("usage.json") }
    /// Where the assistant creates and edits projects. Lives in Documents so the
    /// person can actually find what Lantern built.
    pub fn workspace_dir(&self) -> PathBuf {
        std::env::var_os("USERPROFILE")
            .map(PathBuf::from)
            .map(|home| home.join("Documents").join("Lantern"))
            .unwrap_or_else(|| self.data_dir.join("workspace"))
    }
}
