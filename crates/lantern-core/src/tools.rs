//! Letting Lantern touch the computer.
//!
//! The model can only ask for four small, well-understood actions: look, read, write and run.
//! Everything it asks for is checked against a small deny-list of system folders, so it can
//! never wander into Windows, Program Files, AppData or the user's key folders. This is a
//! guard rail, not a sandbox — the confirmation mode is the real safety net.

use serde::{Deserialize, Serialize};
use std::path::{Component, Path, PathBuf};
use std::process::{Command, Stdio};
use std::sync::mpsc;
use std::time::Duration;

/// One action the model asked for.
#[derive(Debug, Clone, Serialize)]
pub struct ToolCall {
    pub name: String,
    pub target: String,
    pub body: String,
}

/// One line of a file diff, ready for the interface.
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
pub struct DiffLine {
    /// "add", "del", "ctx" or "hunk"
    pub kind: String,
    pub text: String,
    /// Line number before the change (1-based), when the line exists there.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub old: Option<u32>,
    /// Line number after the change (1-based), when the line exists there.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub new: Option<u32>,
}

/// What a file looked like before and after a tool ran.
#[derive(Debug, Clone, Serialize, Deserialize, Default)]
pub struct FileDiff {
    pub added: u32,
    pub removed: u32,
    /// The file did not exist before this write.
    pub created: bool,
    /// The file was removed by this action.
    #[serde(default, skip_serializing_if = "is_false")]
    pub deleted: bool,
    /// The diff was long and only the beginning is shown.
    #[serde(default, skip_serializing_if = "is_false")]
    pub truncated: bool,
    pub lines: Vec<DiffLine>,
}

fn is_false(b: &bool) -> bool { !*b }

/// What actually happened, in words a person can read.
#[derive(Debug, Clone, Serialize)]
pub struct Outcome {
    pub name: String,
    pub target: String,
    pub ok: bool,
    pub summary: String,
    /// Text handed back to the model.
    pub output: String,
    /// File changes (only for tools that change files).
    pub diff: Option<FileDiff>,
}

const LIST_LIMIT: usize = 300;
const READ_CHARS: usize = 24_000;
const OUTPUT_CHARS: usize = 16_000;
const SHELL_TIMEOUT: Duration = Duration::from_secs(120);

/// Splits a reply into the part the person should see and the tool calls inside it.
///
/// A call looks like this, on its own lines:
///
/// ```text
/// ```tool name=write_file path=hello.py
/// print("hello")
/// ```
/// ```
pub fn parse(text: &str) -> (String, Vec<ToolCall>) {
    let lines: Vec<&str> = text.split_inclusive('\n').collect();
    let mut visible = String::new();
    let mut calls = Vec::new();
    let mut i = 0;
    while i < lines.len() {
        let line = lines[i];
        let trimmed = line.trim_start();
        if let Some(rest) = trimmed.strip_prefix("```tool") {
            let header = rest.trim().trim_end_matches('\r');
            let mut body = String::new();
            let mut j = i + 1;
            let mut closed = false;
            while j < lines.len() {
                if lines[j].trim() == "```" {
                    closed = true;
                    j += 1;
                    break;
                }
                body.push_str(lines[j]);
                j += 1;
            }
            if closed {
                if let Some(call) = header_call(header, &body) {
                    calls.push(call);
                }
                i = j;
                continue;
            }
        }
        visible.push_str(line);
        i += 1;
    }
    (visible.trim().to_string(), calls)
}

fn shell_split(s: &str) -> Vec<String> {
    let mut out = Vec::new();
    let mut cur = String::new();
    let mut quote: Option<char> = None;
    for c in s.chars() {
        if let Some(q) = quote {
            if c == q {
                quote = None;
            } else {
                cur.push(c);
            }
        } else if c == '"' || c == '\'' {
            quote = Some(c);
        } else if c.is_whitespace() {
            if !cur.is_empty() {
                out.push(std::mem::take(&mut cur));
            }
        } else {
            cur.push(c);
        }
    }
    if !cur.is_empty() {
        out.push(cur);
    }
    out
}

fn header_call(header: &str, body: &str) -> Option<ToolCall> {
    let mut parts = shell_split(header);
    if parts.is_empty() {
        return None;
    }
    let mut target = String::new();
    let first = parts.remove(0);
    let mut name = if let Some((k, v)) = first.split_once('=') {
        if k.eq_ignore_ascii_case("name") || k.eq_ignore_ascii_case("tool") {
            v.to_string()
        } else {
            first.clone()
        }
    } else {
        first.clone()
    };
    for p in parts {
        if let Some((k, v)) = p.split_once('=') {
            match k.to_ascii_lowercase().as_str() {
                "name" | "tool" => name = v.to_string(),
                "path" | "file" | "target" | "dir" | "folder" => target = v.to_string(),
                _ => {}
            }
        }
    }
    let name = name.trim().to_ascii_lowercase().replace('-', "_");
    let name = match name.as_str() {
        "write" | "create_file" | "save" | "save_file" | "edit_file" => "write_file",
        "shell" | "powershell" | "command" | "exec" | "run_command" => "run",
        "mkdir" | "create_folder" | "new_folder" => "make_dir",
        "ls" | "list" | "list_dir" | "dir" => "list_files",
        "read" | "open" | "cat" => "read_file",
        "remove" | "delete_file" | "rm" => "delete",
        "remember" | "memory" | "save_memory" | "note" => "remember",
        other => other,
    };
    if !matches!(name, "search_files" | "write_file" | "read_file" | "list_files" | "make_dir" | "delete" | "run" | "remember" | "preview") {
        return None;
    }
    Some(ToolCall {
        name: name.to_string(),
        target,
        body: body.trim_end_matches(['\r', '\n']).to_string(),
    })
}

/// Turns a path the model wrote into a real path inside the workspace, refusing
/// anything that belongs to the operating system or the user's private keys.
pub fn resolve(workspace: &Path, raw: &str) -> std::result::Result<PathBuf, String> {
    let raw = raw.trim().trim_matches('"').trim_matches('\'');
    let given = if raw.is_empty() { "." } else { raw };
    let expanded = if given == "~" {
        workspace.to_path_buf()
    } else if let Some(rest) = given.strip_prefix("~/").or_else(|| given.strip_prefix("~\\")) {
        workspace.join(rest)
    } else {
        PathBuf::from(given)
    };
    let relative = !expanded.is_absolute();
    let full = if relative { workspace.join(expanded) } else { expanded };
    let full = normalize(&full);
    if relative && !full.starts_with(normalize(workspace)) {
        return Err("A relative path must stay inside the workspace. Use a full path only when the person gave one.".into());
    }
    if let Some(why) = protected(&full) {
        return Err(why);
    }
    Ok(full)
}

fn normalize(p: &Path) -> PathBuf {
    let mut out = PathBuf::new();
    for c in p.components() {
        match c {
            Component::ParentDir => {
                out.pop();
            }
            Component::CurDir => {}
            other => out.push(other.as_os_str()),
        }
    }
    out
}

fn protected(p: &Path) -> Option<String> {
    let lower = p.to_string_lossy().to_ascii_lowercase().replace('/', "\\");
    const ROOTS: &[&str] = &[
        "c:\\windows",
        "c:\\program files",
        "c:\\program files (x86)",
        "c:\\programdata",
        "c:\\$recycle.bin",
        "c:\\system volume information",
        "c:\\recovery",
    ];
    for r in ROOTS {
        if lower == *r || lower.starts_with(&format!("{r}\\")) {
            return Some(format!("{} is a system folder, so Lantern will not touch it.", p.display()));
        }
    }
    for part in ["\\appdata\\", "\\appdata\\local\\", "\\appdata\\roaming\\"] {
        if lower.contains(part) {
            return Some("Lantern does not open the AppData folders; they hold settings for other programs.".into());
        }
    }
    for private in ["\\.ssh\\", "\\.aws\\", "\\.gnupg\\", "\\.config\\gcloud\\"] {
        if lower.contains(private) {
            return Some("That folder holds private keys, so Lantern will not open it.".into());
        }
    }
    let name = p.file_name().map(|n| n.to_string_lossy().to_ascii_lowercase()).unwrap_or_default();
    if name == "ntuser.dat" || name == "id_rsa" || name == "id_ed25519" || name.ends_with(".gguf") {
        return Some("That file is private or part of Lantern's models, so it is off limits.".into());
    }
    None
}

/// A command that can wipe a disk or lock the person out is refused outright.
pub(crate) fn dangerous_command(cmd: &str) -> Option<String> {
    let lower = cmd.to_ascii_lowercase();
    let slashed = lower.replace('/', "\\");
    const PRIVATE: &[&str] = &[
        "c:\\windows",
        "c:\\program files",
        "c:\\programdata",
        "\\appdata",
        "\\.ssh",
        "\\.aws",
        "\\.gnupg",
    ];
    if PRIVATE.iter().any(|p| slashed.contains(p)) {
        return Some(
            "Lantern will not run commands that touch Windows, Program Files, ProgramData, AppData or private key folders.".into(),
        );
    }
    const BAD: &[&str] = &[
        "format c:", "format /", "diskpart", "bcdedit", "cipher /w", "vssadmin delete",
        "remove-item -recurse c:\\", "remove-item -recurse c:/ ", "rd /s /q c:\\", "del /f /s /q c:\\",
        "shutdown ", "restart-computer", "stop-computer", "net user ", "reg delete hklm",
        "set-mppreference", "disable-windowsdefender", "takeown /f c:\\windows",
    ];
    BAD.iter().find(|b| lower.contains(*b)).map(|b| {
        format!("Lantern refused this command because it contains “{b}”, which can damage the computer.")
    })
}

fn clip(mut s: String, max: usize) -> String {
    if s.chars().count() > max {
        s = s.chars().take(max).collect();
        s.push_str("\n[shortened]");
    }
    s
}

/// Runs one call. `workspace` is where relative paths land.
pub fn execute(workspace: &Path, call: &ToolCall) -> Outcome {
    // Memory is kept by the app itself, not by a file tool; hand it back untouched.
    if call.name == "remember" {
        return Outcome {
            name: "remember".into(),
            target: call.target.clone(),
            ok: !call.body.trim().is_empty(),
            summary: "Lantern remembered this.".into(),
            output: String::new(),
            diff: None,
        };
    }
    let result: std::result::Result<(String, String, Option<FileDiff>), String> = match call.name.as_str() {
        "search_files" => search_files(workspace, &call.target).map(|(a,b)| (a,b,None)), "write_file" => write_file(workspace, call),
        "read_file" => read_file(workspace, call).map(|(a, b)| (a, b, None)),
        "list_files" => list_files(workspace, call).map(|(a, b)| (a, b, None)),
        "make_dir" => make_dir(workspace, call).map(|(a, b)| (a, b, None)),
        "delete" => delete(workspace, call),
        "run" => run(workspace, call).map(|(a, b)| (a, b, None)),
        _ => Err(format!("Lantern does not know the tool “{}”.", call.name)),
    };
    match result {
        Ok((summary, output, diff)) => Outcome {
            name: call.name.clone(),
            target: call.target.clone(),
            ok: true,
            summary,
            output,
            diff,
        },
        Err(e) => Outcome {
            name: call.name.clone(),
            target: call.target.clone(),
            ok: false,
            summary: e.clone(),
            output: format!("The tool failed: {e}"),
            diff: None,
        },
    }
}

// ---------------------------------------------------------------- line diffs

const DIFF_CONTEXT: usize = 3;
const DIFF_MAX_LINES: usize = 600;
/// Above this many line pairs the LCS table gets too big; the changed middle
/// is then shown as removed + added instead, which is still honest.
const DIFF_MAX_CELLS: usize = 2_000_000;

enum Op {
    Eq(usize, usize),
    Del(usize),
    Add(usize),
}

fn line_ops(a: &[&str], b: &[&str]) -> Vec<Op> {
    let (n, m) = (a.len(), b.len());
    let mut pre = 0;
    while pre < n && pre < m && a[pre] == b[pre] { pre += 1; }
    let mut suf = 0;
    while suf < n - pre && suf < m - pre && a[n - 1 - suf] == b[m - 1 - suf] { suf += 1; }
    let mut ops = Vec::with_capacity(n + m);
    for i in 0..pre { ops.push(Op::Eq(i, i)); }
    let a2 = &a[pre..n - suf];
    let b2 = &b[pre..m - suf];
    let (an, bn) = (a2.len(), b2.len());
    if an == 0 {
        for j in 0..bn { ops.push(Op::Add(pre + j)); }
    } else if bn == 0 {
        for i in 0..an { ops.push(Op::Del(pre + i)); }
    } else if an.saturating_mul(bn) > DIFF_MAX_CELLS {
        for i in 0..an { ops.push(Op::Del(pre + i)); }
        for j in 0..bn { ops.push(Op::Add(pre + j)); }
    } else {
        let w = bn + 1;
        let mut dp = vec![0u32; (an + 1) * w];
        for i in (0..an).rev() {
            for j in (0..bn).rev() {
                dp[i * w + j] = if a2[i] == b2[j] {
                    dp[(i + 1) * w + j + 1] + 1
                } else {
                    dp[(i + 1) * w + j].max(dp[i * w + j + 1])
                };
            }
        }
        let (mut i, mut j) = (0, 0);
        while i < an && j < bn {
            if a2[i] == b2[j] {
                ops.push(Op::Eq(pre + i, pre + j));
                i += 1;
                j += 1;
            } else if dp[(i + 1) * w + j] >= dp[i * w + j + 1] {
                ops.push(Op::Del(pre + i));
                i += 1;
            } else {
                ops.push(Op::Add(pre + j));
                j += 1;
            }
        }
        while i < an { ops.push(Op::Del(pre + i)); i += 1; }
        while j < bn { ops.push(Op::Add(pre + j)); j += 1; }
    }
    for k in 0..suf { ops.push(Op::Eq(n - suf + k, m - suf + k)); }
    ops
}

/// Builds a small unified-style diff (with hunks) between two texts.
pub fn build_diff(old: &str, new: &str, created: bool) -> FileDiff {
    let a: Vec<&str> = old.lines().collect();
    let b: Vec<&str> = new.lines().collect();
    let ops = line_ops(&a, &b);
    let added = ops.iter().filter(|o| matches!(o, Op::Add(_))).count() as u32;
    let removed = ops.iter().filter(|o| matches!(o, Op::Del(_))).count() as u32;
    let mut diff = FileDiff { added, removed, created, ..Default::default() };
    if added == 0 && removed == 0 { return diff; }

    let changed: Vec<usize> = ops.iter().enumerate()
        .filter(|(_, o)| !matches!(o, Op::Eq(..)))
        .map(|(i, _)| i)
        .collect();
    let mut ranges: Vec<(usize, usize)> = Vec::new();
    for &c in &changed {
        let lo = c.saturating_sub(DIFF_CONTEXT);
        let hi = (c + DIFF_CONTEXT).min(ops.len() - 1);
        if let Some(last) = ranges.last_mut() {
            if lo <= last.1 + 1 { last.1 = last.1.max(hi); continue; }
        }
        ranges.push((lo, hi));
    }

    let mut lines: Vec<DiffLine> = Vec::new();
    'outer: for (lo, hi) in ranges {
        let (mut oc, mut nc) = (0u32, 0u32);
        let (mut old_first, mut new_first) = (None, None);
        for op in &ops[lo..=hi] {
            match *op {
                Op::Eq(oi, ni) => {
                    old_first.get_or_insert(oi as u32 + 1);
                    new_first.get_or_insert(ni as u32 + 1);
                    oc += 1; nc += 1;
                }
                Op::Del(oi) => { old_first.get_or_insert(oi as u32 + 1); oc += 1; }
                Op::Add(ni) => { new_first.get_or_insert(ni as u32 + 1); nc += 1; }
            }
        }
        if lines.len() > DIFF_MAX_LINES { diff.truncated = true; break; }
        lines.push(DiffLine {
            kind: "hunk".into(),
            text: format!("@@ -{},{} +{},{} @@", old_first.unwrap_or(0), oc, new_first.unwrap_or(0), nc),
            old: None,
            new: None,
        });
        for op in &ops[lo..=hi] {
            let (kind, text, old_no, new_no) = match *op {
                Op::Eq(oi, ni) => ("ctx", a[oi], Some(oi as u32 + 1), Some(ni as u32 + 1)),
                Op::Del(oi) => ("del", a[oi], Some(oi as u32 + 1), None),
                Op::Add(ni) => ("add", b[ni], None, Some(ni as u32 + 1)),
            };
            lines.push(DiffLine { kind: kind.into(), text: text.to_string(), old: old_no, new: new_no });
            if lines.len() > DIFF_MAX_LINES { diff.truncated = true; break 'outer; }
        }
    }
    diff.lines = lines;
    diff
}

fn write_file(workspace: &Path, call: &ToolCall) -> std::result::Result<(String, String, Option<FileDiff>), String> {
    let path = resolve(workspace, &call.target)?;
    if path.is_dir() {
        return Err(format!("{} is a folder, not a file.", path.display()));
    }
    let existed = path.exists();
    // Read the old text first so the interface can show exactly what changed.
    // None means the file exists but is binary/too large, so no line diff is made.
    let previous: Option<String> = if !existed {
        Some(String::new())
    } else {
        match std::fs::read(&path) {
            Ok(bytes) if bytes.len() <= 4_000_000 && !bytes.contains(&0) => String::from_utf8(bytes).ok(),
            _ => None,
        }
    };
    if let Some(parent) = path.parent() {
        std::fs::create_dir_all(parent).map_err(|e| format!("could not make {}: {e}", parent.display()))?;
    }
    std::fs::write(&path, call.body.as_bytes()).map_err(|e| format!("could not write {}: {e}", path.display()))?;
    let bytes = call.body.len();
    let diff = previous.map(|old| build_diff(&old, &call.body, !existed));
    Ok((
        format!("Wrote {} ({})", short(&path), human(bytes)),
        format!("Saved {bytes} bytes to {}.", path.display()),
        diff,
    ))
}

fn read_file(workspace: &Path, call: &ToolCall) -> std::result::Result<(String, String), String> {
    let path = resolve(workspace, &call.target)?;
    let bytes = std::fs::read(&path).map_err(|e| format!("could not read {}: {e}", short(&path)))?;
    if bytes.contains(&0) {
        return Err(format!("{} looks like a binary file, so Lantern did not read it.", short(&path)));
    }
    let text = clip(String::from_utf8_lossy(&bytes).into_owned(), READ_CHARS);
    Ok((
        format!("Read {}", short(&path)),
        format!("Contents of {}:\n{text}", path.display()),
    ))
}

fn search_files(workspace: &Path, query: &str) -> std::result::Result<(String,String),String> {
    let needle = query.trim().trim_matches('"').trim_matches('*').to_lowercase();
    if needle.is_empty() { return Err("Provide part of a filename.".into()); }
    let mut dirs = vec![resolve(workspace, ".")?];
    let mut hits = Vec::new();
    let mut partial = false;
    let mut count = 0;
    'scan: while let Some(dir) = dirs.pop() {
        let Ok(entries) = std::fs::read_dir(dir) else { partial = true; continue };
        for entry in entries {
            count += 1;
            if count > 50000 { partial = true; break 'scan; }
            let Ok(entry) = entry else { partial = true; continue };
            let path = entry.path();
            let Ok(meta) = entry.metadata() else { partial = true; continue };
            if meta.is_symlink() || protected(&path).is_some() { continue; }
            #[cfg(windows)]
            if std::os::windows::fs::MetadataExt::file_attributes(&meta) & 0x400 != 0 { continue; }
            if entry.file_name().to_string_lossy().to_lowercase().contains(&needle) {
                hits.push(path.strip_prefix(workspace).unwrap_or(&path).display().to_string());
                if hits.len() == 50 { partial = true; break 'scan; }
            }
            if meta.is_dir() { dirs.push(path); }
        }
    }
    hits.sort();
    let suffix = if partial { " (partial search)" } else { "" };
    let summary = if hits.is_empty() {
        format!("No workspace matches{suffix}")
    } else {
        format!("{} workspace matches{suffix}", hits.len())
    };
    Ok((summary, hits.join("\n")))
}

#[test]
fn nested_lookup() {
    let root = std::env::current_dir().unwrap().join(crate::util::new_id());
    std::fs::create_dir_all(root.join("sub")).unwrap();
    std::fs::write(root.join("sub/Notes.txt"), "keep").unwrap();
    assert!(search_files(&root, "notes").unwrap().1.ends_with("Notes.txt"));
    assert!(search_files(&root, "missing").unwrap().1.is_empty());
    std::fs::remove_file(root.join("sub/Notes.txt")).unwrap();
    std::fs::remove_dir(root.join("sub")).unwrap();
    std::fs::remove_dir(root).unwrap();
}

fn list_files(workspace: &Path, call: &ToolCall) -> std::result::Result<(String, String), String> {
    let dir = resolve(workspace, &call.target)?;
    let rd = std::fs::read_dir(&dir).map_err(|e| format!("could not open {}: {e}", short(&dir)))?;
    let mut names: Vec<String> = rd
        .flatten()
        .map(|e| {
            let mut n = e.file_name().to_string_lossy().into_owned();
            if e.path().is_dir() {
                n.push('/');
            }
            n
        })
        .collect();
    names.sort();
    let total = names.len();
    names.truncate(LIST_LIMIT);
    Ok((
        format!("Listed {total} item(s) in {}", short(&dir)),
        format!("{} contains:\n{}", dir.display(), names.join("\n")),
    ))
}

fn make_dir(workspace: &Path, call: &ToolCall) -> std::result::Result<(String, String), String> {
    let dir = resolve(workspace, &call.target)?;
    std::fs::create_dir_all(&dir).map_err(|e| format!("could not create {}: {e}", short(&dir)))?;
    Ok((format!("Created folder {}", short(&dir)), format!("Folder {} is ready.", dir.display())))
}

fn delete(workspace: &Path, call: &ToolCall) -> std::result::Result<(String, String, Option<FileDiff>), String> {
    let path = resolve(workspace, &call.target)?;
    if path == normalize(workspace) {
        return Err("Lantern will not delete the whole workspace.".into());
    }
    let mut diff = None;
    if path.is_dir() {
        std::fs::remove_dir_all(&path).map_err(|e| format!("could not delete {}: {e}", short(&path)))?;
    } else if path.exists() {
        // Keep a record of the lines that disappeared, so the change can be reviewed.
        if let Ok(bytes) = std::fs::read(&path) {
            if bytes.len() <= 2_000_000 && !bytes.contains(&0) {
                let old = String::from_utf8_lossy(&bytes);
                let mut d = build_diff(&old, "", false);
                d.deleted = true;
                diff = Some(d);
            }
        }
        std::fs::remove_file(&path).map_err(|e| format!("could not delete {}: {e}", short(&path)))?;
    } else {
        return Err(format!("{} does not exist.", short(&path)));
    }
    Ok((format!("Deleted {}", short(&path)), format!("{} was deleted.", path.display()), diff))
}

fn run(workspace: &Path, call: &ToolCall) -> std::result::Result<(String, String), String> {
    let script = call.body.trim();
    if script.is_empty() {
        return Err("the command was empty".into());
    }
    if let Some(why) = dangerous_command(script) {
        return Err(why);
    }
    std::fs::create_dir_all(workspace).map_err(|e| format!("could not open the workspace: {e}"))?;

    let mut cmd = Command::new("powershell");
    cmd.args(["-NoProfile", "-NonInteractive", "-ExecutionPolicy", "Bypass", "-Command", script])
        .current_dir(workspace)
        .stdin(Stdio::null())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped());
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        cmd.creation_flags(0x0800_0000); // CREATE_NO_WINDOW
    }
    let mut child = cmd.spawn().map_err(|e| format!("could not start PowerShell: {e}"))?;

    let (tx, rx) = mpsc::channel();
    let mut out = child.stdout.take();
    let mut err = child.stderr.take();
    let tx_out = tx.clone();
    std::thread::spawn(move || {
        let mut s = String::new();
        if let Some(o) = out.as_mut() {
            use std::io::Read;
            let _ = o.read_to_string(&mut s);
        }
        let _ = tx_out.send(("out", s));
    });
    std::thread::spawn(move || {
        let mut s = String::new();
        if let Some(e) = err.as_mut() {
            use std::io::Read;
            let _ = e.read_to_string(&mut s);
        }
        let _ = tx.send(("err", s));
    });

    let started = std::time::Instant::now();
    let status = loop {
        if let Some(st) = child.try_wait().map_err(|e| e.to_string())? {
            break st;
        }
        if started.elapsed() > SHELL_TIMEOUT {
            let _ = child.kill();
            return Err("the command took longer than two minutes and was stopped".into());
        }
        std::thread::sleep(Duration::from_millis(80));
    };
    let mut stdout = String::new();
    let mut stderr = String::new();
    // Both reader threads should finish now that the pipes are closed.
    let deadline = std::time::Instant::now() + Duration::from_secs(3);
    while (stdout.is_empty() || stderr.is_empty()) && std::time::Instant::now() < deadline {
        match rx.recv_timeout(Duration::from_millis(150)) {
            Ok(("out", s)) => stdout = s,
            Ok((_, s)) => stderr = s,
            Err(_) => {
                if stdout.is_empty() && stderr.is_empty() {
                    continue;
                }
                break;
            }
        }
    }

    let code = status.code().unwrap_or(-1);
    let combined = clip(
        format!(
            "$ {script}\n{}\n{}",
            stdout.trim_end(),
            if stderr.trim().is_empty() { String::new() } else { format!("[stderr]\n{}", stderr.trim_end()) }
        )
        .trim()
        .to_string(),
        OUTPUT_CHARS,
    );
    let ok = status.success();
    let summary = if ok {
        format!("Ran command (exit {code})")
    } else {
        format!("Command failed (exit {code})")
    };
    Ok((summary.clone(), format!("{summary}\n{combined}")))
}

fn short(p: &Path) -> String {
    p.file_name().map(|n| n.to_string_lossy().into_owned()).unwrap_or_else(|| p.display().to_string())
}

fn human(n: usize) -> String {
    if n < 1024 {
        format!("{n} B")
    } else if n < 1024 * 1024 {
        format!("{:.1} KB", n as f64 / 1024.0)
    } else {
        format!("{:.1} MB", n as f64 / (1024.0 * 1024.0))
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn reads_a_tool_block_and_keeps_the_rest() {
        let text = "Here you go.\n```tool name=write_file path=hello.py\nprint('hi')\n```\nDone.";
        let (visible, calls) = parse(text);
        assert_eq!(calls.len(), 1);
        assert_eq!(calls[0].name, "write_file");
        assert_eq!(calls[0].target, "hello.py");
        assert_eq!(calls[0].body, "print('hi')");
        assert!(visible.contains("Here you go."));
        assert!(!visible.contains("```"));
    }

    #[test]
    fn refuses_system_folders() {
        let ws = Path::new(r"C:\Users\someone\Documents\Lantern");
        assert!(resolve(ws, r"C:\Windows\System32\drivers\etc\hosts").is_err());
        assert!(resolve(ws, r"C:\Users\someone\AppData\Roaming\x").is_err());
        assert!(resolve(ws, r"..\..\Windows\System32").is_err());
        assert!(resolve(ws, "hello.py").is_ok());
    }

    #[test]
    fn refuses_destructive_commands() {
        assert!(dangerous_command("format c: /y").is_some());
        assert!(dangerous_command("shutdown /s /t 0").is_some());
        assert!(dangerous_command(r"Remove-Item C:\Windows\System32\drivers\etc\hosts -Force").is_some());
        assert!(dangerous_command(r"Get-ChildItem C:\Users\someone\.ssh").is_some());
        assert!(dangerous_command("echo hello").is_none());
        assert!(dangerous_command("python hello.py").is_none());
    }

    #[test]
    fn diffs_count_and_keep_changed_lines() {
        let d = build_diff("a\nb\nc\n", "a\nB\nc\nd\n", false);
        assert_eq!(d.added, 2);
        assert_eq!(d.removed, 1);
        assert!(!d.created);
        assert!(d.lines.iter().any(|l| l.kind == "del" && l.text == "b" && l.old == Some(2)));
        assert!(d.lines.iter().any(|l| l.kind == "add" && l.text == "B" && l.new == Some(2)));
        assert!(d.lines.iter().any(|l| l.kind == "add" && l.text == "d" && l.new == Some(4)));
        assert!(d.lines.iter().any(|l| l.kind == "ctx" && l.text == "a"));
        assert!(d.lines.iter().any(|l| l.kind == "hunk"));

        let created = build_diff("", "x\ny\nz\n", true);
        assert!(created.created);
        assert_eq!(created.added, 3);
        assert_eq!(created.removed, 0);
        assert_eq!(created.lines.iter().filter(|l| l.kind == "add").count(), 3);

        let same = build_diff("x\ny\n", "x\ny\n", false);
        assert_eq!(same.added, 0);
        assert_eq!(same.removed, 0);
        assert!(same.lines.is_empty());
    }
}
