//! Downloading Lantern's own models from Hugging Face.
//!
//! Safety rules:
//!   * text models require the Tonuxy/Lantern repo and author, Vision uses two pinned ggml-org blobs;
//!   * the file must exist in that repository's file list;
//!   * the finished file must match the size and SHA-256 checksum Hugging Face publishes.
//!
//! Downloads are resumable: data goes to `<file>.part`, and the next attempt continues from
//! wherever it stopped. Large files therefore never start over after a dropped connection.

use crate::catalog::{CatalogSpec, HF_AUTHOR, HF_REPO};
use crate::models::ModelMeta;
use crate::{CoreError, Result};
use serde::Deserialize;
use sha2::{Digest, Sha256};
use std::fs::{self, File, OpenOptions};
use std::io::{Read, Write};
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, Ordering};
use std::time::Duration;

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Phase {
    Downloading,
    Verifying,
}

impl Phase {
    pub fn as_str(self) -> &'static str {
        match self {
            Phase::Downloading => "downloading",
            Phase::Verifying => "verifying",
        }
    }
}

#[derive(Debug, Clone, Copy)]
pub struct Progress {
    pub phase: Phase,
    pub done: u64,
    pub total: u64,
}

#[derive(Debug, Deserialize)]
struct RepoInfo {
    id: String,
    author: String,
    #[serde(default)]
    private: bool,
    #[serde(default)]
    disabled: bool,
}

#[derive(Debug, Deserialize)]
struct TreeEntry {
    path: String,
    size: Option<u64>,
    lfs: Option<LfsInfo>,
}

#[derive(Debug, Deserialize)]
struct LfsInfo {
    oid: String,
    size: Option<u64>,
}

struct RemoteFile {
    size: u64,
    sha256: Option<String>,
}

fn agent() -> ureq::Agent {
    ureq::AgentBuilder::new()
        .timeout_connect(Duration::from_secs(30))
        // This is a per-read timeout, not a total one, so big downloads are fine.
        .timeout_read(Duration::from_secs(120))
        .user_agent(concat!("Lantern/", env!("CARGO_PKG_VERSION")))
        .build()
}

fn net_err(e: ureq::Error) -> CoreError {
    match e {
        ureq::Error::Status(code, _) => CoreError::Network(format!(
            "Hugging Face answered with HTTP {code}. Check your connection and try again."
        )),
        ureq::Error::Transport(t) => CoreError::Network(format!("could not reach Hugging Face: {t}")),
    }
}

fn get_text(agent: &ureq::Agent, url: &str) -> Result<String> {
    let resp = agent
        .get(url)
        .set("Accept", "application/json")
        .call()
        .map_err(net_err)?;
    resp.into_string()
        .map_err(|e| CoreError::Network(format!("could not read Hugging Face's answer: {e}")))
}

/// Asks Hugging Face what this file should be, and refuses anything that is not Tonuxy's.
fn remote_file(agent: &ureq::Agent, spec: &CatalogSpec) -> Result<RemoteFile> {
    let info: RepoInfo = serde_json::from_str(&get_text(agent, &format!("https://huggingface.co/api/models/{HF_REPO}"))?)
        .map_err(|e| CoreError::Network(format!("Hugging Face sent invalid repository information: {e}")))?;

    if info.id != HF_REPO || info.author != HF_AUTHOR {
        return Err(CoreError::Invalid(format!(
            "The model source is not {HF_REPO}. Lantern refused to download it."
        )));
    }
    if info.private || info.disabled {
        return Err(CoreError::Invalid(format!(
            "{HF_REPO} is not publicly available, so the model cannot be downloaded."
        )));
    }

    let tree: Vec<TreeEntry> = serde_json::from_str(&get_text(
        agent,
        &format!("https://huggingface.co/api/models/{HF_REPO}/tree/main"),
    )?)
    .map_err(|e| CoreError::Network(format!("Hugging Face sent an invalid file list: {e}")))?;

    let Some(found) = tree.iter().find(|f| f.path == spec.file) else {
        return Err(CoreError::Invalid(format!(
            "{} has not been uploaded to huggingface.co/{HF_REPO} yet. Upload {} there, then try again.",
            spec.name, spec.file
        )));
    };

    let size = found
        .lfs
        .as_ref()
        .and_then(|l| l.size)
        .or(found.size)
        .ok_or_else(|| CoreError::Network("Hugging Face did not report the file size".into()))?;
    let sha256 = found
        .lfs
        .as_ref()
        .map(|l| l.oid.to_ascii_lowercase())
        .filter(|s| s.len() == 64 && s.bytes().all(|b| b.is_ascii_hexdigit()));

    Ok(RemoteFile { size, sha256 })
}

fn part_path(dest: &Path) -> PathBuf {
    let mut s = dest.as_os_str().to_owned();
    s.push(".part");
    PathBuf::from(s)
}

fn sidecar_path(dest: &Path) -> PathBuf {
    let mut s = dest.as_os_str().to_owned();
    s.push(".json");
    PathBuf::from(s)
}

fn sha256_of(path: &Path, cancel: &AtomicBool, mut progress: impl FnMut(Progress)) -> Result<String> {
    let total = fs::metadata(path).map(|m| m.len()).unwrap_or(0);
    let mut f = File::open(path).map_err(|e| CoreError::Io(e.to_string()))?;
    let mut hasher = Sha256::new();
    let mut buf = vec![0u8; 8 * 1024 * 1024];
    let mut done = 0u64;
    loop {
        if cancel.load(Ordering::Relaxed) {
            return Err(CoreError::Cancelled);
        }
        let n = f.read(&mut buf).map_err(|e| CoreError::Io(e.to_string()))?;
        if n == 0 {
            break;
        }
        hasher.update(&buf[..n]);
        done += n as u64;
        progress(Progress { phase: Phase::Verifying, done, total });
    }
    Ok(format!("{:x}", hasher.finalize()))
}

/// Downloads `spec` into `dest_dir`. Returns the finished path.
pub fn fetch(
    spec: &CatalogSpec,
    dest_dir: &Path,
    cancel: &AtomicBool,
    mut progress: impl FnMut(Progress),
) -> Result<PathBuf> {
    fs::create_dir_all(dest_dir).map_err(|e| CoreError::Io(e.to_string()))?;
    let agent = agent();
    if spec.kind == crate::Kind::Vision {
        let total=crate::catalog::VISION_FILES.iter().map(|f| f.2).sum();
        let mut base=0;
        for (local,source,size,hash) in crate::catalog::VISION_FILES {
            let url=format!("{}/{}",crate::catalog::VISION_SOURCE,source);
            fetch_blob(&agent,&url,dest_dir.join(local),RemoteFile{size,sha256:Some(hash.into())},cancel,
                |p| progress(Progress{phase:p.phase,done:base+p.done,total}))?;
            base+=size;
        }
        return Ok(dest_dir.join(spec.file));
    }
    let remote = remote_file(&agent, spec)?;
    let url = format!("https://huggingface.co/{HF_REPO}/resolve/main/{}?download=true", spec.file);
    let dest=fetch_blob(&agent,&url,dest_dir.join(spec.file),remote,cancel,progress)?;
    let meta = ModelMeta {
        file: spec.file.to_string(), name: spec.name.to_string(), version:"1".into(),kind:spec.kind,
        description:spec.description.to_string(),system_prompt:None,
    };
    if let Ok(bytes)=serde_json::to_vec_pretty(&meta){let _=fs::write(sidecar_path(&dest),bytes);}
    Ok(dest)
}

fn fetch_blob(agent:&ureq::Agent,url:&str,dest:PathBuf,remote:RemoteFile,cancel:&AtomicBool,mut progress:impl FnMut(Progress))->Result<PathBuf>{
    let name=dest.file_name().unwrap().to_string_lossy().to_string();
    let part = part_path(&dest);

    if dest.is_file() {
        let have = fs::metadata(&dest).map(|m| m.len()).unwrap_or(0);
        if have == remote.size {
            if let Some(hash)=&remote.sha256 { if &sha256_of(&dest,cancel,&mut progress)?!=hash {return Err(CoreError::Invalid(format!("{name} failed its checksum. Remove it and download again.")))} }
            return Ok(dest);
        }
        return Err(CoreError::Invalid(format!(
            "{} already exists but is not the right size. Remove it from the Models page and download it again.",
            name
        )));
    }

    let mut offset = fs::metadata(&part).map(|m| m.len()).unwrap_or(0);
    if offset > remote.size {
        let _ = fs::remove_file(&part);
        offset = 0;
    }

    let request = |from: u64| {
        let req = agent
            .get(&url)
            .set("Accept-Encoding", "identity")
            .set("Accept", "application/octet-stream");
        if from > 0 {
            req.set("Range", &format!("bytes={from}-")).call()
        } else {
            req.call()
        }
    };

    let resp = if offset > 0 {
        match request(offset) {
            Ok(r) => r,
            // The server no longer knows this range (or the file changed): start clean.
            Err(ureq::Error::Status(416, _)) => {
                let _ = fs::remove_file(&part);
                offset = 0;
                request(0).map_err(net_err)?
            }
            Err(e) => return Err(net_err(e)),
        }
    } else {
        request(0).map_err(net_err)?
    };

    let status = resp.status();
    let mut out = if status == 206 {
        OpenOptions::new()
            .append(true)
            .create(true)
            .open(&part)
            .map_err(|e| CoreError::Io(format!("cannot open {}: {e}", part.display())))?
    } else {
        // 200 means the whole file is being sent, so any old partial download is useless.
        offset = 0;
        File::create(&part).map_err(|e| CoreError::Io(format!("cannot create {}: {e}", part.display())))?
    };

    let mut reader = resp.into_reader();
    let mut buf = vec![0u8; 4 * 1024 * 1024];
    let mut done = offset;
    let mut last_report = 0u64;
    progress(Progress { phase: Phase::Downloading, done, total: remote.size });
    loop {
        if cancel.load(Ordering::Relaxed) {
            // Keep the .part file: the next attempt resumes from here.
            return Err(CoreError::Cancelled);
        }
        let n = reader
            .read(&mut buf)
            .map_err(|e| CoreError::Network(format!("download stopped: {e}")))?;
        if n == 0 {
            break;
        }
        out.write_all(&buf[..n])
            .map_err(|e| CoreError::Io(format!("cannot write the model file (is the disk full?): {e}")))?;
        done += n as u64;
        if done - last_report >= 4 * 1024 * 1024 || done == remote.size {
            last_report = done;
            progress(Progress { phase: Phase::Downloading, done, total: remote.size });
        }
    }
    out.sync_all().map_err(|e| CoreError::Io(e.to_string()))?;
    drop(out);

    let have = fs::metadata(&part).map(|m| m.len()).unwrap_or(0);
    if have != remote.size {
        return Err(CoreError::Network(format!(
            "the download stopped early ({have} of {} bytes). Try again and it will continue where it stopped.",
            remote.size
        )));
    }

    if let Some(expected) = remote.sha256 {
        let actual = sha256_of(&part, cancel, |p| progress(p))?;
        if actual != expected {
            let _ = fs::remove_file(&part);
            return Err(CoreError::Invalid(format!(
                "{} did not match its published checksum. It was removed.",
                name
            )));
        }
    }

    fs::rename(&part, &dest).map_err(|e| CoreError::Io(format!("cannot finish the download: {e}")))?;



    Ok(dest)
}
