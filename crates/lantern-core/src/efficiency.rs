//! Per-turn inference policy for the optional efficiency mode.
//! Permissions are enforced by the service regardless of these prompt hints.
use crate::{Settings, ToolCall};
use std::collections::HashSet;
use std::path::Path;

pub enum Task {
    Chat,
    Lookup,
    Work,
}

pub struct Plan<'a> {
    pub task: Task,
    pub request: &'a str,
    pub code: bool,
    pub attached: bool,
}

impl Plan<'_> {
    // Keep room for code, tool bodies, documents and explicitly detailed answers.
    pub fn reply_cap(&self, normal: i32) -> i32 {
        if self.attached || self.code || !matches!(self.task, Task::Chat) {
            return normal;
        }
        let q = self.request.trim().to_lowercase();
        if matches!(
            q.trim_end_matches(['!', '.', '?']),
            "hi" | "hello" | "hey" | "hej" | "thanks" | "thank you" | "tack"
        ) {
            return normal.min(80);
        }
        if normal <= 1024
            && q.len() <= 120
            && !q.contains(['\n', ',', ';'])
            && [
                "what is ",
                "who is ",
                "when was ",
                "what's ",
                "vad är ",
                "vem är ",
                "när var ",
            ]
            .iter()
            .any(|prefix| q.starts_with(prefix))
            && ![
                "words",
                "paragraph",
                "pages",
                "lines",
                " ord",
                "detail",
                "explain",
                "step",
                "list",
                "compare",
                "example",
                "proof",
                " and ",
                " och ",
                "utförligt",
                "förklara",
            ]
            .iter()
            .any(|word| q.contains(word))
        {
            return normal.min(384);
        }
        normal
    }

    pub fn prompt(&self, settings: &Settings, custom: Option<&str>, workspace: &Path) -> String {
        let mut out = custom.unwrap_or("You are Lantern, a private local assistant. Be clear and honest about uncertainty.").to_owned();
        if self.code {
            out.push_str(
                "\nUse correct, readable code. Check the cause of bugs and label code fences.",
            );
        }
        out.push_str(match settings.effort.as_str() {
            "low" => "\nAnswer as briefly as possible.",
            "high" | "ultra" => "\nCheck correctness. Give the full answer directly.",
            _ => "\nAnswer directly. Keep needed details.",
        });
        match self.task {
            Task::Chat => out.push_str(" No tools or tool blocks."),
            Task::Lookup | Task::Work => {
                out.push_str(&format!(
                    "\nWorkspace: {}. Prefer relative paths. Use absolute paths only if provided. Never touch Windows, Program Files, ProgramData, AppData or private key folders.\nUse one fenced tool block per step, then stop. Only do requested work. Reuse results. Report only verified outcomes.",
                    workspace.display()
                ));
                if matches!(self.task, Task::Lookup) {
                    out.push_str("\nRead-only. Search by partial name, e.g.\n```tool name=search_files path=notes.txt\n```\nAlso allowed: list_files and read_file. Ask if unclear. Report actual matches or none. Never create missing files.");
                } else {
                    self.tool_instructions(&mut out, &settings.access);
                }
            }
        }
        out
    }

    fn tool_instructions(&self, out: &mut String, access: &str) {
        let lower = self.request.to_lowercase();
        let words: HashSet<_> = lower.split(|c: char| !c.is_alphanumeric()).collect();
        let has = |opts: &[&str]| opts.iter().any(|w| words.contains(w));
        let write = has(&[
            "make", "create", "write", "save", "edit", "modify", "update", "change", "fix",
            "repair", "refactor", "replace", "append", "add", "build", "generate", "copy", "move",
            "rename",
        ]);
        let mkdir = has(&["mkdir", "folder", "directory", "dir", "folders"]);
        let run = has(&[
            "run", "execute", "test", "build", "compile", "install", "start", "move", "rename",
            "copy",
        ]);
        let delete = has(&["delete", "remove"]);
        out.push_str(if access == "full" {
            "\nFull access. Changes run without confirmation."
        } else {
            "\nChanges and commands require confirmation."
        });
        out.push_str("\nUse tools for actual work. Inspect with list_files, search_files (partial name), or read_file. Example:\n```tool name=read_file path=notes.txt\n```");
        if write {
            out.push_str("\nOnly create or edit requested files. Include the complete file, e.g.\n```tool name=write_file path=hello.py\nprint('hello')\n```");
        }
        if mkdir {
            out.push_str("\nmake_dir path=DIR only for explicit folder requests.");
        }
        if delete {
            out.push_str("\ndelete path=PATH only for explicit deletion requests.");
        }
        if run {
            out.push_str("\nFor execution use one PowerShell command, e.g.\n```tool name=run\npython hello.py\n```");
        }
    }
}

/// Avoid repeating a successful inspection until an operation could change its result.
#[derive(Default)]
pub struct Inspections(HashSet<(String, String)>);

impl Inspections {
    pub fn repeated(&mut self, call: &ToolCall) -> bool {
        if matches!(
            call.name.as_str(),
            "read_file" | "list_files" | "search_files"
        ) {
            self.0.contains(&(call.name.clone(), call.target.clone()))
        } else {
            self.0.clear();
            false
        }
    }

    pub fn completed(&mut self, call: &ToolCall) {
        if matches!(
            call.name.as_str(),
            "read_file" | "list_files" | "search_files"
        ) {
            self.0.insert((call.name.clone(), call.target.clone()));
        }
    }
}
#[cfg(test)]
mod tests {
    use super::*;
    fn plan(task: Task, request: &str) -> Plan<'_> {
        Plan {
            task,
            request,
            code: false,
            attached: false,
        }
    }

    #[test]
    fn small_turns_save_tokens_and_long_tasks_keep_their_budget() {
        let q = plan(Task::Chat, "What is a byte?");
        assert!(q.reply_cap(1024) < 1024);
        assert_eq!(q.reply_cap(4096), 4096);
        assert_eq!(
            plan(Task::Chat, "What is gravity in 500 words?").reply_cap(1024),
            1024
        );
        assert_eq!(q.reply_cap(128), 128);
        assert_eq!(
            plan(Task::Chat, "Explain recursion with examples").reply_cap(2048),
            2048
        );
        assert_eq!(plan(Task::Work, "write a script").reply_cap(2048), 2048);
        let mut attached = q;
        attached.attached = true;
        assert_eq!(attached.reply_cap(2048), 2048);
    }

    #[test]
    fn tools_follow_intent_and_custom_rules_survive() {
        let settings = Settings::default();
        let prompt = |kind, request| {
            plan(kind, request).prompt(&settings, Some("Preserve me"), Path::new("workspace"))
        };
        let plain = prompt(Task::Chat, "Hi");
        assert!(plain.contains("Preserve me") && !plain.contains("workspace"));
        let search = prompt(Task::Lookup, "find my file");
        assert!(search.contains("Read-only") && !search.contains("write_file"));
        let create = prompt(Task::Work, "create greet.py");
        assert!(
            create.contains("write_file")
                && create.contains("confirmation")
                && create.contains("private key")
        );
        assert!(!create.contains("name=run") && !create.contains("delete path"));
        let run = prompt(Task::Work, "run greet.py");
        assert!(run.contains("name=run") && !run.contains("write_file"));
        assert!(prompt(Task::Work, "create and run greet.py").contains("name=run"));
    }

    #[test]
    fn repeated_reads_are_skipped_only_after_success_and_until_mutation() {
        let mut seen = Inspections::default();
        let read = ToolCall {
            name: "read_file".into(),
            target: "a".into(),
            body: String::new(),
        };
        assert!(!seen.repeated(&read));
        assert!(!seen.repeated(&read));
        seen.completed(&read);
        assert!(seen.repeated(&read));
        assert!(!seen.repeated(&ToolCall {
            name: "run".into(),
            ..read.clone()
        }));
        assert!(!seen.repeated(&read));
    }

    #[test]
    fn efficiency_is_opt_in_and_round_trips() {
        let mut old: Settings = serde_json::from_str(r#"{"parallel_enabled":true}"#).unwrap();
        assert!(!old.efficiency_mode);
        old.efficiency_mode = true;
        let saved: Settings = serde_json::from_value(serde_json::to_value(&old).unwrap()).unwrap();
        assert!(saved.efficiency_mode && saved.parallel_enabled);
    }
}
