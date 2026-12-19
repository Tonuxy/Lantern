use crate::{util, CoreError, Result};
use serde::{Deserialize, Serialize};
use std::path::{Path, PathBuf};

#[derive(Default, Serialize, Deserialize)]
struct Locations {
    selected: String,
    used: Vec<String>,
}

#[derive(Serialize)]
pub struct Drive {
    letter: String,
    path: PathBuf,
    free_mb: Option<u64>,
}

#[derive(Serialize)]
pub struct Storage {
    selected: String,
    drives: Vec<Drive>,
}

fn valid(d: &str) -> bool {
    d.len() == 2 && d.as_bytes()[0].is_ascii_uppercase() && d.ends_with(':')
}

#[cfg(windows)]
fn available() -> Vec<(String, Option<u64>)> {
    #[link(name = "kernel32")]
    extern "system" {
        fn GetLogicalDrives() -> u32;
        fn GetDriveTypeW(root: *const u16) -> u32;
        fn GetDiskFreeSpaceExW(
            root: *const u16,
            free: *mut u64,
            total: *mut u64,
            unused: *mut u64,
        ) -> i32;
    }
    let mask = unsafe { GetLogicalDrives() };
    (0..26)
        .filter(|i| mask & (1 << i) != 0)
        .filter_map(|i| {
            let letter = format!("{}:", (b'A' + i) as char);
            let root = [(b'A' + i) as u16, 58, 92, 0];
            let kind = unsafe { GetDriveTypeW(root.as_ptr()) };
            if !matches!(kind, 2 | 3 | 4 | 6) {
                return None;
            }
            let mut bytes = 0;
            let ok = unsafe {
                GetDiskFreeSpaceExW(
                    root.as_ptr(),
                    &mut bytes,
                    std::ptr::null_mut(),
                    std::ptr::null_mut(),
                )
            };
            (ok != 0).then_some((letter, Some(bytes >> 20)))
        })
        .collect()
}
#[cfg(not(windows))]
fn available() -> Vec<(String, Option<u64>)> {
    vec![]
}

pub struct ModelStorage<'a>(pub &'a Path);
impl ModelStorage<'_> {
    fn file(&self) -> PathBuf {
        self.0.with_file_name("model-drives.json")
    }
    fn default_letter(&self) -> String {
        let d = self
            .0
            .to_string_lossy()
            .get(..2)
            .unwrap_or("")
            .to_ascii_uppercase();
        if valid(&d) {
            d
        } else {
            String::new()
        }
    }
    fn read(&self) -> Locations {
        let mut state: Locations = std::fs::read(self.file())
            .ok()
            .and_then(|b| serde_json::from_slice(&b).ok())
            .unwrap_or_default();
        if !valid(&state.selected) {
            state.selected = self.default_letter()
        }
        state
    }
    fn destination(&self, d: &str) -> PathBuf {
        if d == self.default_letter() {
            self.0.to_owned()
        } else {
            PathBuf::from(format!(r"{}\Lantern\Models", d))
        }
    }
    pub fn extra(&self) -> Vec<(String, PathBuf)> {
        self.read()
            .used
            .into_iter()
            .filter(|d| valid(d) && *d != self.default_letter())
            .map(|d| {
                let path = self.destination(&d);
                (d, path)
            })
            .collect()
    }
    pub fn info(&self) -> Storage {
        Storage {
            selected: self.read().selected,
            drives: available()
                .into_iter()
                .map(|(letter, free_mb)| Drive {
                    path: self.destination(&letter),
                    letter,
                    free_mb,
                })
                .collect(),
        }
    }
    fn check(&self, d: &str) -> Result<PathBuf> {
        if !valid(d) || !available().iter().any(|(letter, _)| letter == d) {
            return Err(CoreError::Invalid(
                "Download drive unavailable. Reconnect it or choose another drive in Models."
                    .into(),
            ));
        }
        let dir = self.destination(d);
        std::fs::create_dir_all(&dir)
            .map_err(|e| CoreError::Io(format!("{}: {e}", dir.display())))?;
        let probe = dir.join(format!(".lantern-{}.tmp", util::new_id()));
        std::fs::File::create_new(&probe)
            .and_then(|f| {
                drop(f);
                std::fs::remove_file(probe)
            })
            .map_err(|e| CoreError::Io(format!("Cannot write to {}: {e}", dir.display())))?;
        Ok(dir)
    }
    pub fn select(&self, letter: &str) -> Result<()> {
        self.check(letter)?;
        let mut state = self.read();
        state.selected = letter.to_owned();
        if !state.used.contains(&state.selected) {
            state.used.push(state.selected.clone())
        }
        util::write_atomic(&self.file(), &serde_json::to_vec(&state).unwrap())
            .map_err(|e| CoreError::Io(e.to_string()))
    }
    pub fn download_dir(&self) -> Result<PathBuf> {
        let d = self.read().selected;
        if d.is_empty() {
            return Ok(self.0.to_owned());
        }
        self.check(&d)
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn restrict_drive_paths_and_keep_old_locations() {
        let dir = std::env::temp_dir().join(util::new_id());
        let models = dir.join("models");
        let s = ModelStorage(&models);
        for bad in ["Z", "../", "Z:\\folder", "\\\\share", "1:", ""] {
            assert!(s.select(bad).is_err());
        }
        assert_eq!(s.destination(&s.default_letter()), models);
        let other = if s.default_letter() == "Z:" {
            "D:"
        } else {
            "Z:"
        };
        let state = Locations {
            selected: s.default_letter(),
            used: vec![other.into(), "..".into()],
        };
        util::write_atomic(&s.file(), &serde_json::to_vec(&state).unwrap()).unwrap();
        assert_eq!(
            s.extra(),
            vec![(
                other.into(),
                PathBuf::from(format!(r"{}\Lantern\Models", other))
            )]
        );
        std::fs::remove_file(s.file()).unwrap();
        std::fs::remove_dir(dir).unwrap();
    }
}
