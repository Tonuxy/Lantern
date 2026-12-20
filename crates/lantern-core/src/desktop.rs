#[cfg(windows)]
use std::os::windows::process::CommandExt;
use std::process::Command;
fn system(name: &str) -> String {
    std::path::PathBuf::from(std::env::var_os("SystemRoot").unwrap_or_else(|| r"C:\Windows".into()))
        .join("System32")
        .join(name)
        .to_string_lossy()
        .into_owned()
}
pub fn parse(input: &str) -> Option<Result<(String, Command), String>> {
    let mut s = input.trim();
    if s.contains(['\n', '\r']) {
        return None;
    }
    loop {
        let (word, rest) = s.split_once(' ')?;
        let w = word.trim_matches([',', ':']).to_ascii_lowercase();
        s = rest.trim_start();
        if matches!(w.as_str(), "run" | "execute") {
            let cmd = s.trim_matches(char::from(96)).trim();
            let lower = cmd.to_ascii_lowercase();
            if ["it", "this", "that", "tests", ""].contains(&lower.as_str())
                || lower.starts_with("the ")
            {
                return None;
            }
            if let Some(reason) = crate::tools::dangerous_command(cmd) {
                return Some(Err(reason));
            }
            let ps = lower.contains('$')
                || lower.contains(" | ") && !lower.starts_with("curl ")
                || lower
                    .split_whitespace()
                    .next()
                    .is_some_and(|s| s.contains('-') || s.ends_with(".ps1"));
            let mut proc = Command::new(system(if ps {
                r"WindowsPowerShell\v1.0\powershell.exe"
            } else {
                "cmd.exe"
            }));
            #[cfg(windows)]
            {
                proc.creation_flags(0x10);
                if ps {
                    proc.args(["-NoProfile", "-NoExit", "-Command", cmd]);
                } else {
                    proc.args(["/D", "/K"]).raw_arg(cmd);
                }
            }
            return Some(Ok((
                format!(
                    "Run in {}\n\n{cmd}",
                    if ps { "PowerShell" } else { "Command Prompt" }
                ),
                proc,
            )));
        }
        if matches!(w.as_str(), "open" | "launch" | "start") {
            break;
        }
        if ![
            "hey", "hi", "lantern", "please", "can", "could", "would", "you", "just", "kindly",
            "will", "now",
        ]
        .contains(&w.as_str())
        {
            return None;
        }
    }
    let mut name = s
        .trim_end_matches(['.', '!', '?'])
        .trim_matches('"')
        .to_lowercase();
    for suffix in [" please", " for me", " app", ".exe"] {
        name = name
            .trim_end_matches(suffix)
            .trim_end_matches(',')
            .to_owned()
    }
    if name.len() > 64
        || name.is_empty()
        || name.contains(['\\', '/', ':', '.'])
        || name.split_whitespace().any(|w| {
            matches!(
                w,
                "file"
                    | "folder"
                    | "preview"
                    | "sandbox"
                    | "website"
                    | "it"
                    | "and"
                    | "project"
                    | "game"
                    | "codebase"
            )
        })
    {
        return None;
    }
    Some(resolve(&name))
}
fn resolve(name: &str) -> Result<(String, Command), String> {
    let alias = match name {
        "notepad" | "anteckningar" => Some("notepad.exe"),
        "calculator" | "kalkylatorn" => Some("calc.exe"),
        "paint" => Some("mspaint.exe"),
        _ => None,
    };
    if let Some(exe) = alias {
        return Ok((format!("Open {name}"), Command::new(system(exe))));
    }
    let mut cmd = Command::new(system(r"WindowsPowerShell\v1.0\powershell.exe"));
    #[cfg(windows)]
    cmd.creation_flags(0x08000000);
    let out=cmd.args(["-NoProfile","-NonInteractive","-Command",r#"[Console]::OutputEncoding=[Text.Encoding]::UTF8; Get-StartApps | ForEach-Object { $_.Name + [char]9 + $_.AppID }"#]).output().map_err(|e|e.to_string())?;
    let list = String::from_utf8_lossy(&out.stdout);
    let key = |s: &str| {
        s.to_lowercase()
            .chars()
            .filter(|c| c.is_alphanumeric())
            .collect::<String>()
    };
    let query = key(name);
    if query.is_empty() {
        return Err("Specify the app name.".into());
    }
    let mut matches: Vec<_> = list
        .lines()
        .filter_map(|line| line.split_once('\t'))
        .filter_map(|(label, id)| {
            let k = key(label);
            if id.is_empty() || label.to_lowercase().contains("uninstall") {
                return None;
            }
            let rank = if k == query {
                0
            } else if k == format!("{query}app") {
                1
            } else if query.len() >= 3 && k.contains(&query) {
                2
            } else {
                return None;
            };
            Some((rank, label, id))
        })
        .collect();
    matches.sort();
    let Some(&(rank, title, id)) = matches.first() else {
        return Err(format!("I couldn't find {name} in the Windows Start menu."));
    };
    if matches.get(1).is_some_and(|m| m.0 == rank) {
        return Err(format!(
            "Which app? {}",
            matches
                .iter()
                .take(5)
                .map(|m| m.1)
                .collect::<Vec<_>>()
                .join(", ")
        ));
    }
    let mut cmd = Command::new(
        std::path::PathBuf::from(system(""))
            .parent()
            .unwrap()
            .join("explorer.exe"),
    );
    cmd.arg(format!(r"shell:AppsFolder\{id}"));
    Ok((format!("Open {title}\n{id}"), cmd))
}
#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn routing() {
        for (q, label) in [
            ("Lantern, can you open Notepad?", "Open notepad"),
            ("Run echo hi", "Command Prompt"),
            ("Run curl https://example.com", "Command Prompt"),
            ("run Get-Location", "PowerShell"),
        ] {
            assert!(parse(q).unwrap().unwrap().0.contains(label))
        }
        assert!(parse("How to open Notepad").is_none());
        assert!(parse("open the file").is_none());
        assert!(matches!(parse("Run shutdown /s"), Some(Err(_))));
    }
}
