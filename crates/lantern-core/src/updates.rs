//! One public release lookup. No chat data, device identifiers or credentials.
use semver::Version;
use serde::{Deserialize, Serialize};
use std::io::Read;
use std::time::Duration;

#[derive(Deserialize)]
struct Release {
    tag_name: String,
    body: Option<String>,
    #[serde(default)]
    assets: Vec<Asset>,
    draft: bool,
    prerelease: bool,
}

#[derive(Deserialize)]
struct Asset {
    name: String,
    size: u64,
    digest: Option<String>,
}

#[derive(Serialize, Debug)]
pub(crate) struct Update {
    version: String,
    notes: Vec<String>,
    bytes: Option<u64>,
    #[serde(skip)]
    installer: Option<(String, String)>,
}

fn highlights(body: &str) -> Vec<String> {
    let lines: Vec<_> = body.lines().map(str::trim).collect();
    let start = lines
        .iter()
        .rposition(|line| {
            let title = line
                .trim_start_matches(['#', '*', ' '])
                .trim()
                .to_lowercase()
                .replace('’', "'");
            [
                "what's new",
                "whats new",
                "changelog",
                "changes",
                "highlights",
                "release notes",
            ]
            .iter()
            .any(|key| title.starts_with(key))
        })
        .map_or(0, |i| i + 1);
    if start == 0 {
        return vec![];
    }
    lines[start..]
        .iter()
        .take_while(|line| {
            !line.starts_with(['#'])
                && !line.starts_with("***")
                && !line.starts_with("---")
                && !line.starts_with("**Full Changelog")
        })
        .filter(|s| !s.is_empty() && !s.starts_with(['#', '|', '!', '<']) && !s.starts_with("***"))
        .take(32)
        .map(|s| {
            s.trim_start_matches(['-', '*', '•', ' '])
                .replace("**", "")
                .replace('`', "")
                .chars()
                .take(500)
                .collect()
        })
        .collect()
}

fn newer(release: Release, current: &str) -> Result<Option<Update>, String> {
    if release.draft || release.prerelease {
        return Ok(None);
    }
    let tag = release.tag_name.trim();
    let version =
        Version::parse(tag.strip_prefix(['v', 'V']).unwrap_or(tag)).map_err(|e| e.to_string())?;
    let installed = Version::parse(current).map_err(|e| e.to_string())?;
    if !version.pre.is_empty() || !version.cmp_precedence(&installed).is_gt() {
        return Ok(None);
    }
    let name = format!("Lantern-Setup-{version}-x64.exe");
    let asset = release
        .assets
        .iter()
        .find(|a| a.name == name && (1..=1_000_000_000).contains(&a.size));
    let installer = asset
        .and_then(|a| a.digest.as_deref())
        .and_then(|d| d.strip_prefix("sha256:"))
        .filter(|s| s.len() == 64 && s.bytes().all(|b| b.is_ascii_hexdigit()))
        .map(|digest| {
            (
                format!("https://github.com/Tonuxy/Lantern/releases/download/{tag}/{name}"),
                digest.to_ascii_lowercase(),
            )
        });
    Ok(Some(Update {
        bytes: asset.map(|a| a.size).filter(|_| installer.is_some()),
        installer,
        version: version.to_string(),
        notes: highlights(release.body.as_deref().unwrap_or_default()),
    }))
}

pub(crate) fn check() -> Result<Option<Update>, String> {
    newer(latest()?, env!("CARGO_PKG_VERSION"))
}

fn latest() -> Result<Release, String> {
    let response = ureq::AgentBuilder::new()
        .timeout(Duration::from_secs(8))
        .redirects(0)
        .user_agent(concat!("Lantern/", env!("CARGO_PKG_VERSION")))
        .build()
        .get("https://api.github.com/repos/Tonuxy/Lantern/releases/latest")
        .set("Accept", "application/vnd.github+json")
        .call()
        .map_err(|e| e.to_string())?;
    let release = serde_json::from_reader(response.into_reader().take(1024 * 1024))
        .map_err(|e| e.to_string())?;
    Ok(release)
}

/// Use only the fixed repository and a digest retrieved directly from its release API.
pub fn download_update(
    dir: &std::path::Path,
    expected: &str,
    progress: impl FnMut(u64),
) -> Result<std::path::PathBuf, String> {
    let update = check()?
        .filter(|u| u.version == expected)
        .ok_or("Release changed")?;
    fetch(dir, update, progress)
}

fn fetch(
    dir: &std::path::Path,
    update: Update,
    mut progress: impl FnMut(u64),
) -> Result<std::path::PathBuf, String> {
    use sha2::{Digest, Sha256};
    use std::{fs, io::Write};
    let (url, hash) = update.installer.ok_or("Missing verified installer")?;
    let size = update.bytes.ok_or("Missing size")?;
    fs::create_dir_all(dir).map_err(|e| e.to_string())?;
    let path = dir.join(format!("Lantern-Setup-{}-x64.exe", update.version));
    let tmp = path.with_extension(format!("{}.part", crate::util::new_id()));
    let result = (|| -> Result<(), String> {
        let mut input = ureq::AgentBuilder::new()
            .timeout_connect(Duration::from_secs(15))
            .timeout_read(Duration::from_secs(60))
            .https_only(true)
            .build()
            .get(&url)
            .set("Accept-Encoding", "identity")
            .call()
            .map_err(|e| e.to_string())?
            .into_reader();
        let mut out = fs::File::create_new(&tmp).map_err(|e| e.to_string())?;
        let mut digest = Sha256::new();
        let mut done = 0;
        let mut buf = vec![0; 128 * 1024];
        loop {
            let n = input.read(&mut buf).map_err(|e| e.to_string())?;
            if n == 0 {
                break;
            }
            if done + n as u64 > size {
                return Err("Unexpected installer size".into());
            }
            out.write_all(&buf[..n]).map_err(|e| e.to_string())?;
            digest.update(&buf[..n]);
            let old = done * 100 / size;
            done += n as u64;
            if done * 100 / size > old {
                progress(done * 100 / size)
            }
        }
        if done != size || format!("{:x}", digest.finalize()) != hash {
            return Err("Installer verification failed".into());
        }
        out.sync_all().map_err(|e| e.to_string())?;
        drop(out);
        fs::rename(&tmp, &path).map_err(|e| e.to_string())
    })();
    if let Err(e) = result {
        let _ = fs::remove_file(tmp);
        return Err(e);
    }
    Ok(path)
}

#[cfg(test)]
mod tests {
    use super::*;
    fn release(tag: &str) -> Release {
        Release{tag_name:tag.into(),assets:vec![],draft:false,prerelease:false,body:Some("# Lantern\nIntro\n## What's new\n- Faster replies\n- Drive selector\n***Thanks***\n## Links\nExample".into())}
    }
    #[test]
    fn last_section_and_asset() {
        let mut r = release("v1.3.0");
        r.body=Some("## Highlights\nold\n## What's new\n- One\n- Two\n- Three\n- Four\n- Five\n***Thanks***".into());
        r.assets.push(Asset {
            name: "Lantern-Setup-1.3.0-x64.exe".into(),
            size: 123,
            digest: Some(format!("sha256:{}", "ab".repeat(32))),
        });
        let u = newer(r, "1.2.0").unwrap().unwrap();
        assert_eq!(u.notes.len(), 5);
        assert_eq!(u.bytes, Some(123));
        assert!(u
            .installer
            .unwrap()
            .0
            .ends_with("/v1.3.0/Lantern-Setup-1.3.0-x64.exe"));
        assert!(newer(release("1.3.0"), "1.2.0")
            .unwrap()
            .unwrap()
            .installer
            .is_none());
    }
    #[test]
    #[ignore = "downloads the current public installer for checksum testing without running it"]
    fn verify_release_download() {
        let u = newer(latest().unwrap(), "0.0.0").unwrap().unwrap();
        let dir = std::env::temp_dir().join(crate::util::new_id());
        let mut pct = 0;
        let path = fetch(&dir, u, |p| pct = p).unwrap();
        assert_eq!(pct, 100);
        std::fs::remove_file(path).unwrap();
        std::fs::remove_dir(dir).unwrap();
    }
    #[test]
    fn stable_update_only() {
        for tag in ["1.2.0", "v1.2.0+build", "1.1.99", "v2.0.0-beta.1"] {
            assert!(newer(release(tag), "1.2.0").unwrap().is_none());
        }
        let update = newer(release("v1.10.0"), "1.2.0").unwrap().unwrap();
        assert_eq!(update.version, "1.10.0");
        assert_eq!(update.notes, ["Faster replies", "Drive selector"]);
        assert!(newer(release("1.2.1"), "1.2.0").unwrap().is_some());
        assert!(newer(release("invalid"), "1.2.0").is_err());
        let mut hidden = release("2.0.0");
        hidden.draft = true;
        assert!(newer(hidden, "1.2.0").unwrap().is_none());
        let mut hidden = release("2.0.0");
        hidden.prerelease = true;
        assert!(newer(hidden, "1.2.0").unwrap().is_none());
    }
}
