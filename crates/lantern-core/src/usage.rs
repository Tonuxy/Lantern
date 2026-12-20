//! Small, private counters for the Stats page.
//!
//! Only totals are kept: how many messages were sent, how many replies were written and how
//! many tokens went in and out, plus a per-day total for the activity grid. Nothing about the
//! content ever leaves a conversation file.

use crate::util::{now_secs, write_atomic};
use serde::{Deserialize, Serialize};
use std::collections::BTreeMap;
use std::path::Path;

#[derive(Debug, Clone, Default, Serialize, Deserialize)]
#[serde(default)]
pub struct Usage {
    pub messages_sent: u64,
    pub replies: u64,
    pub tokens_in: u64,
    pub tokens_out: u64,
    /// Tokens per day, keyed "YYYY-MM-DD". Used by the activity grid.
    pub days: BTreeMap<String, u64>,
    /// Unix time of the first message, used to say "since …".
    pub since: u64,
}

impl Usage {
    pub fn load(path: &Path) -> Self {
        let mut u: Usage = std::fs::read(path)
            .ok()
            .and_then(|b| serde_json::from_slice(&b).ok())
            .unwrap_or_default();
        if u.since == 0 {
            u.since = now_secs();
        }
        u
    }

    pub fn save(&self, path: &Path) {
        if let Ok(bytes) = serde_json::to_vec_pretty(self) {
            let _ = write_atomic(path, &bytes);
        }
    }

    pub fn add_message(&mut self, tokens_in: u32, tokens_out: u32) {
        self.messages_sent += 1;
        self.replies += 1;
        self.tokens_in += tokens_in as u64;
        self.tokens_out += tokens_out as u64;
        *self.days.entry(date_key(now_secs())).or_insert(0) +=
            tokens_in as u64 + tokens_out as u64;
    }

    pub fn total_tokens(&self) -> u64 {
        self.tokens_in + self.tokens_out
    }
}

/// "YYYY-MM-DD" for a Unix timestamp (UTC, which also keeps the grid simple in the UI).
fn date_key(ts: u64) -> String {
    let days = (ts / 86_400) as i64;
    let (y, m, d) = civil_from_days(days);
    format!("{y:04}-{m:02}-{d:02}")
}

/// Howard Hinnant's civil-from-days algorithm (no time-zone or calendar dependency).
fn civil_from_days(z: i64) -> (i64, u32, u32) {
    let z = z + 719_468;
    let era = if z >= 0 { z } else { z - 146_096 } / 146_097;
    let doe = (z - era * 146_097) as u64;
    let yoe = (doe - doe / 1460 + doe / 36_524 - doe / 146_096) / 365;
    let y = yoe as i64 + era * 400;
    let doy = doe - (365 * yoe + yoe / 4 - yoe / 100);
    let mp = (5 * doy + 2) / 153;
    let d = doy - (153 * mp + 2) / 5 + 1;
    let m = if mp < 10 { mp + 3 } else { mp - 9 };
    (if m <= 2 { y + 1 } else { y }, m as u32, d as u32)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn turns_timestamps_into_stable_day_keys() {
        assert_eq!(date_key(0), "1970-01-01");
        assert_eq!(date_key(1_700_000_000), "2023-11-14");
    }
}
