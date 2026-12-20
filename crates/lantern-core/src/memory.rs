//! The memory book: short things the person asked Lantern to remember.
//!
//! They live in their own folder inside Lantern's data directory, are added to the
//! system prompt for every conversation, and can be reviewed or removed in Settings.

use crate::store::ActionRecord;
use crate::tools::DiffLine;
use crate::util::{new_id, now_secs, write_atomic};
use serde::{Deserialize, Serialize};
use std::path::PathBuf;

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct Memory {
    pub id: String,
    pub text: String,
    pub ts: u64,
}

pub struct MemoryStore {
    dir: PathBuf,
}

impl MemoryStore {
    pub fn new(dir: PathBuf) -> Self {
        Self { dir }
    }

    fn file(&self) -> PathBuf {
        self.dir.join("memories.json")
    }

    /// Oldest first, so the most recent memories sit at the end (and are the closest to the prompt).
    pub fn list(&self) -> Vec<Memory> {
        std::fs::read(self.file())
            .ok()
            .and_then(|b| serde_json::from_slice::<Vec<Memory>>(&b).ok())
            .unwrap_or_default()
    }

    fn save(&self, list: &[Memory]) -> std::io::Result<()> {
        std::fs::create_dir_all(&self.dir)?;
        write_atomic(&self.file(), &serde_json::to_vec_pretty(list).unwrap())
    }

    /// Adds a memory. The same text is never stored twice.
    pub fn add(&self, text: &str) -> std::io::Result<Memory> {
        let text: String = text.trim().chars().take(1000).collect();
        let mut list = self.list();
        if let Some(existing) = list.iter().find(|m| m.id != "profile-name" && m.text.eq_ignore_ascii_case(&text)) {
            return Ok(existing.clone());
        }
        let m = Memory { id: new_id(), text, ts: now_secs() };
        list.push(m.clone());
        self.save(&list)?;
        Ok(m)
    }

    /// One replaceable, forgettable entry. No second copy in settings.
    pub fn set_name(&self, name: &str) -> std::io::Result<()> {
        let text = name.split_whitespace().collect::<Vec<_>>().join(" ");
        let mut list = self.list();
        list.retain(|m| m.id != "profile-name");
        if !text.is_empty() {
            list.push(Memory { id: "profile-name".into(), text: text.chars().take(80).collect(), ts: now_secs() });
        }
        self.save(&list)
    }

    pub fn remove(&self, id: &str) -> std::io::Result<()> {
        let mut list = self.list();
        let before = list.len();
        list.retain(|m| m.id != id);
        if list.len() != before {
            self.save(&list)?;
        }
        Ok(())
    }

    pub fn clear(&self) -> std::io::Result<()> {
        self.save(&[])
    }

    /// A short block for the system prompt, or empty when the book is blank.
    pub fn prompt_block(&self) -> String {
        let list = self.list();
        if list.is_empty() {
            return String::new();
        }
        let mut out = String::from("\n\nThings the person asked you to remember (saved across all conversations; use them when relevant and do not repeat the whole list):\n");
        if let Some(name) = list.iter().find(|m| m.id == "profile-name") {
            out.push_str(&format!("- The user's name is {:?}.\n", name.text));
        }
        for m in list.iter().rev().filter(|m| m.id != "profile-name").take(40) {
            out.push_str("- ");
            out.push_str(&m.text);
            out.push('\n');
        }
        out
    }
}

/// Recognises a direct request to remember something and returns the thing itself.
/// Questions such as "do you remember…?" and small talk return `None`.
pub fn remember_request(text: &str) -> Option<String> {
    let t = text.trim();
    if t.is_empty() {
        return None;
    }
    let trimmed = t.trim_end_matches(['.', '!', '?', ' ']).trim();
    let lower = trimmed.to_lowercase();
    const QUESTION_PREFIXES: &[&str] = &[
        "do you remember", "did you remember", "remember when", "remember how",
        "minns du", "kom ihåg när", "minns när", "minns hur",
    ];
    if QUESTION_PREFIXES.iter().any(|p| lower.starts_with(p)) {
        return None;
    }
    // "Can you remember that …" / "Could you remember to …" are requests, while
    // "Can you remember my name?" is a question. Only the that/to forms ask to store something.
    const ASK_PREFIXES: &[&str] = &["can you remember ", "could you remember ", "will you remember ", "would you remember ", "kan du komma ihåg "];
    for p in ASK_PREFIXES {
        if lower.starts_with(p) {
            let rest = trimmed[p.len()..].trim();
            let rest_lower = rest.to_lowercase();
            if rest_lower.starts_with("that ") || rest_lower.starts_with("to ") || rest_lower.starts_with("att ") {
                return Some(rest.chars().take(400).collect());
            }
            return None;
        }
    }
    const PREFIXES: &[&str] = &[
        "please remember that ",
        "please remember my ",
        "please remember our ",
        "please remember this: ",
        "please remember: ",
        "please remember to ",
        "please remember ",
        "remember that ",
        "remember my ",
        "remember our ",
        "remember this: ",
        "remember: ",
        "remember, ",
        "remember to ",
        "don't forget that ",
        "don't forget to ",
        "do not forget that ",
        "do not forget to ",
        "keep in mind that ",
        "make a note that ",
        "make a note: ",
        "note that ",
        "snälla kom ihåg att ",
        "snälla kom ihåg ",
        "kom ihåg att ",
        "kom ihåg: ",
        "kom ihåg ",
    ];
    for p in PREFIXES {
        if lower.starts_with(p) {
            let rest = trimmed[p.len()..].trim();
            if !rest.is_empty() {
                // Keep "to …" for to-dos so the memory reads naturally ("remembered to buy milk").
                let text = if p.ends_with(" to ") { format!("to {rest}") } else { rest.to_string() };
                return Some(text.chars().take(400).collect());
            }
        }
    }
    None
}

/// A stored action record for something put in the memory book.
pub fn remember_record(text: &str, ok: bool, summary: &str) -> ActionRecord {
    ActionRecord {
        name: "remember".into(),
        target: text.to_string(),
        ok,
        summary: summary.to_string(),
        denied: false,
        added: 0,
        removed: 0,
        created: false,
        deleted: false,
        truncated: false,
        diff: Vec::<DiffLine>::new(),
        detail: String::new(),
        seconds: 0.0,
        output: String::new(),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn recognises_direct_remember_requests() {
        assert_eq!(remember_request("Remember that my name is Robin.").as_deref(), Some("my name is Robin"));
        assert_eq!(remember_request("please remember I prefer dark mode!").as_deref(), Some("I prefer dark mode"));
        assert_eq!(remember_request("Remember to buy milk").as_deref(), Some("to buy milk"));
        assert_eq!(remember_request("Remember: my birthday is May 5").as_deref(), Some("my birthday is May 5"));
        assert_eq!(remember_request("Do you remember my name?"), None);
        assert_eq!(remember_request("Can you remember my name?"), None);
        assert_eq!(remember_request("Can you remember that my name is Robin?").as_deref(), Some("that my name is Robin"));
        assert_eq!(remember_request("remember when we talked about Rust?"), None);
        assert_eq!(remember_request("what is the capital of France?"), None);
        assert_eq!(remember_request("Kom ihåg att jag heter Robin").as_deref(), Some("jag heter Robin"));
    }

    #[test]
    fn name_can_be_replaced_and_forgotten() {
        let dir = std::env::temp_dir().join(format!("lantern-name-test-{}", new_id()));
        let store = MemoryStore::new(dir.clone());
        store.add("likes tea").unwrap();
        store.set_name("First").unwrap();
        store.set_name(" Robin ").unwrap();
        assert_eq!(store.list().len(), 2);
        assert!(store.prompt_block().contains("Robin"));
        store.remove("profile-name").unwrap();
        assert!(!store.prompt_block().contains("Robin"));
        assert!(store.prompt_block().contains("likes tea"));
        let _ = std::fs::remove_dir_all(dir);
    }

    #[test]
    fn stores_and_dedupes_memories() {
        let dir = std::env::temp_dir().join(format!("lantern-memory-test-{}", new_id()));
        let store = MemoryStore::new(dir.clone());
        assert!(store.list().is_empty());
        let a = store.add("my name is Robin").unwrap();
        let b = store.add("My name is Robin").unwrap();
        assert_eq!(a.id, b.id);
        assert_eq!(store.list().len(), 1);
        assert!(store.prompt_block().contains("my name is Robin"));
        store.remove(&a.id).unwrap();
        assert!(store.list().is_empty());
        let _ = std::fs::remove_dir_all(&dir);
    }
}
