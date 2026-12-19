use crate::models::Kind;
use crate::tools::DiffLine;
use crate::util::{is_safe_name, new_id, now_secs, write_atomic};
use crate::{CoreError, Result};
use serde::{Deserialize, Serialize};
use std::fs;
use std::path::PathBuf;

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ActionRecord {
    /// write_file, read_file, list_files, make_dir, delete, run
    pub name: String,
    pub target: String,
    pub ok: bool,
    pub summary: String,
    #[serde(default)]
    pub denied: bool,
    /// Lines added by a file-writing tool.
    #[serde(default, skip_serializing_if = "is_zero")]
    pub added: u32,
    /// Lines removed by a file-writing or delete tool.
    #[serde(default, skip_serializing_if = "is_zero")]
    pub removed: u32,
    /// The file was new.
    #[serde(default, skip_serializing_if = "is_false")]
    pub created: bool,
    /// The file was deleted.
    #[serde(default, skip_serializing_if = "is_false")]
    pub deleted: bool,
    /// The diff was too long and only its beginning is stored.
    #[serde(default, skip_serializing_if = "is_false")]
    pub truncated: bool,
    /// The line diff shown when the change is expanded.
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub diff: Vec<DiffLine>,
    /// Extra text worth keeping (for example the command that was run).
    #[serde(default, skip_serializing_if = "String::is_empty")]
    pub detail: String,
    /// How long the action took, in seconds.
    #[serde(default, skip_serializing_if = "is_zero_f32")]
    pub seconds: f32,
    /// Short output from a command (only for `run`).
    #[serde(default, skip_serializing_if = "String::is_empty")]
    pub output: String,
}

fn is_zero(n: &u32) -> bool { *n == 0 }
fn is_zero_f32(n: &f32) -> bool { *n <= 0.0 }
fn is_false(b: &bool) -> bool { !*b }

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct StoredMessage {
    pub role: String, // "user" | "assistant"
    pub content: String,
    pub ts: u64,
    /// Which model wrote an assistant message.
    #[serde(default)]
    pub model: String,
    /// Text from files the person attached to this message. Kept apart from `content`
    /// so the bubble stays readable while the model still sees the file.
    #[serde(default, skip_serializing_if = "String::is_empty")]
    pub context: String,
    /// Names of the attached files, shown as small chips under the message.
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub files: Vec<String>,
    #[serde(default,skip_serializing_if="Vec::is_empty")]
    pub images: Vec<String>,
    #[serde(default,skip_serializing_if="String::is_empty")]
    pub visual_notes:String,
    /// Things the assistant actually did on the computer (files, commands).
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub actions: Vec<ActionRecord>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct Conversation {
    pub id: String,
    pub title: String,
    pub mode: Kind,
    pub created: u64,
    pub updated: u64,
    pub messages: Vec<StoredMessage>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ConversationSummary {
    pub id: String,
    pub title: String,
    pub mode: Kind,
    pub updated: u64,
    pub message_count: usize,
}

pub struct ConversationStore {
    dir: PathBuf,
}

impl ConversationStore {
    pub fn new(dir: PathBuf) -> Self {
        Self { dir }
    }

    fn path(&self, id: &str) -> Result<PathBuf> {
        if !is_safe_name(id) {
            return Err(CoreError::Invalid("bad conversation id".into()));
        }
        Ok(self.dir.join(format!("{id}.json")))
    }

    pub fn create(&self, mode: Kind) -> Result<Conversation> {
        let t = now_secs();
        let c = Conversation { id: new_id(), title: String::new(), mode, created: t, updated: t, messages: vec![] };
        self.save(&c)?;
        Ok(c)
    }

    pub fn save(&self, c: &Conversation) -> Result<()> {
        let bytes = serde_json::to_vec(c).map_err(|e| CoreError::Io(e.to_string()))?;
        write_atomic(&self.path(&c.id)?, &bytes).map_err(|e| CoreError::Io(e.to_string()))
    }

    pub fn get(&self, id: &str) -> Result<Conversation> {
        let p = self.path(id)?;
        let b = fs::read(&p).map_err(|_| CoreError::NotFound(id.into()))?;
        serde_json::from_slice(&b).map_err(|e| CoreError::Io(format!("conversation file is damaged: {e}")))
    }

    /// Newest first. Damaged files are skipped rather than breaking the whole list.
    pub fn list(&self) -> Vec<ConversationSummary> {
        let Ok(rd) = fs::read_dir(&self.dir) else { return vec![] };
        let mut out: Vec<ConversationSummary> = rd
            .flatten()
            .filter(|e| e.path().extension().map_or(false, |x| x == "json"))
            .filter_map(|e| fs::read(e.path()).ok())
            .filter_map(|b| serde_json::from_slice::<Conversation>(&b).ok())
            .map(|c| ConversationSummary { id: c.id, title: c.title, mode: c.mode, updated: c.updated, message_count: c.messages.len() })
            .collect();
        out.sort_by(|a, b| b.updated.cmp(&a.updated));
        out
    }

    /// Case-insensitive search over titles and message text.
    pub fn search(&self, query: &str) -> Vec<ConversationSummary> {
        let q = query.trim().to_lowercase();
        if q.is_empty() {
            return self.list();
        }
        let Ok(rd) = fs::read_dir(&self.dir) else { return vec![] };
        let mut out: Vec<ConversationSummary> = rd
            .flatten()
            .filter_map(|e| fs::read(e.path()).ok())
            .filter_map(|b| serde_json::from_slice::<Conversation>(&b).ok())
            .filter(|c| c.title.to_lowercase().contains(&q) || c.messages.iter().any(|m| m.content.to_lowercase().contains(&q)))
            .map(|c| ConversationSummary { id: c.id, title: c.title, mode: c.mode, updated: c.updated, message_count: c.messages.len() })
            .collect();
        out.sort_by(|a, b| b.updated.cmp(&a.updated));
        out
    }

    pub fn rename(&self, id: &str, title: &str) -> Result<()> {
        let mut c = self.get(id)?;
        c.title = title.trim().chars().take(120).collect();
        self.save(&c)
    }

    pub fn delete(&self, id: &str) -> Result<()> {
        fs::remove_file(self.path(id)?).map_err(|_| CoreError::NotFound(id.into()))
    }

    pub fn delete_all(&self) -> Result<()> {
        for s in self.list() {
            let _ = self.delete(&s.id);
        }
        Ok(())
    }

    pub fn push(&self, id: &str, role: &str, content: &str, model: &str) -> Result<Conversation> {
        self.push_message(id, role, content, model, "", &[], &[])
    }

    /// Adds a user message together with the text of any attached files.
    pub fn push_user(&self, id: &str, content: &str, context: &str, files: &[String]) -> Result<Conversation> {
        self.push_message(id, "user", content, "", context, files, &[])
    }

    /// Adds the assistant's reply and a short record of the actions it took.
    pub fn push_assistant(&self, id: &str, content: &str, model: &str, actions: &[ActionRecord]) -> Result<Conversation> {
        self.push_message(id, "assistant", content, model, "", &[], actions)
    }

    fn push_message(
        &self,
        id: &str,
        role: &str,
        content: &str,
        model: &str,
        context: &str,
        files: &[String],
        actions: &[ActionRecord],
    ) -> Result<Conversation> {
        let mut c = self.get(id)?;
        let t = now_secs();
        c.messages.push(StoredMessage {
            role: role.into(),
            content: content.into(),
            ts: t,
            model: model.into(),
            context: context.into(),
            files: files.to_vec(),
            images: Vec::new(),
            visual_notes:String::new(),
            actions: actions.to_vec(),
        });
        c.updated = t;
        if c.title.is_empty() && role == "user" {
            c.title = title_from(content);
        }
        self.save(&c)?;
        Ok(c)
    }

    /// Removes the last assistant message (used by "regenerate").
    pub fn pop_assistant(&self, id: &str) -> Result<Conversation> {
        let mut c = self.get(id)?;
        if c.messages.last().map_or(false, |m| m.role == "assistant") {
            c.messages.pop();
            self.save(&c)?;
        }
        Ok(c)
    }
}

fn title_from(text: &str) -> String {
    let line = text.trim().lines().next().unwrap_or("").trim();
    let mut t: String = line.chars().take(48).collect();
    if line.chars().count() > 48 {
        t.push('…');
    }
    t
}
