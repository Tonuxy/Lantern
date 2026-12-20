use super::*;
use std::sync::atomic::{AtomicBool, Ordering};

// For canvas boards infer the leading edge from added and removed pixels of
// the same color. A blinking label or a changing timer is not a steering test.
fn moved(a: &Value, b: &Value, axis: usize, sign: f64) -> bool {
    if let (Some(x), Some(y)) = (a["head"][axis].as_f64(), b["head"][axis].as_f64()) {
        return (y - x) * sign > 1.;
    }
    let (Some(old), Some(new)) = (a["pixels"].as_array(), b["pixels"].as_array()) else {
        return false;
    };
    let mut changes = HashMap::<u64, [i64; 6]>::new();
    for (i, (before, after)) in old.iter().zip(new).take(4096).enumerate() {
        if before == after {
            continue;
        }
        for (c, j) in [(before, 0), (after, 3)] {
            let rec = changes.entry(c.as_u64().unwrap_or_default()).or_default();
            rec[j] += 1;
            rec[j + 1] += (i % 64) as i64;
            rec[j + 2] += (i / 64) as i64;
        }
    }
    changes.values().any(|r| {
        if r[0] < 2 || r[3] < 2 {
            return false;
        }
        let delta = |k: usize| r[k + 4] as f64 / r[3] as f64 - r[k + 1] as f64 / r[0] as f64;
        delta(axis) * sign > 1. && delta(axis).abs() > delta(1 - axis).abs()
    })
}

impl Sandbox {
    pub fn play_snake(&self, path: &Path, cancel: &AtomicBool) -> Result<String> {
        let (profile, manual) = {
            let mut guard = self.0.lock().unwrap();
            let b = guard.as_mut().ok_or("Preview closed")?;
            if b.root.join(&b.start) != path {
                return Err("Preview changed".into());
            }
            b.reload()?;
            (b.profile.clone(), b.manual)
        };
        // Release the browser lock between observations so live frames and user input continue.
        let sample = |input: Option<Value>| -> Result<Value> {
            if cancel.load(Ordering::SeqCst) {
                return Err("Stopped".into());
            }
            let mut guard = self.0.lock().unwrap();
            let b = guard
                .as_mut()
                .filter(|b| b.profile == profile && b.manual == manual)
                .ok_or("Preview changed or user took control")?;
            if let Some(v) = input {
                b.input(&v, true)?;
            }
            let state = b.evaluate(include_str!("game_probe.js"))?;
            if let Some(e) = b
                .logs
                .iter()
                .find(|l| l.to_lowercase().starts_with("error:"))
            {
                return Err(e.clone());
            }
            if !state.is_object() {
                return Err("Could not inspect the board".into());
            }
            Ok(state)
        };
        let mut state = sample(None)?;
        if let (Some(x), Some(y)) = (state["start"][0].as_f64(), state["start"][1].as_f64()) {
            state = sample(Some(json!({"kind":"click","x":x as i32,"y":y as i32})))?;
        }
        let initial = state.clone();
        let mut ate = false;
        for (key, axis, sign) in [
            ("ArrowRight", 0, 1.),
            ("ArrowUp", 1, -1.),
            ("ArrowLeft", 0, -1.),
            ("ArrowDown", 1, 1.),
        ] {
            let before = state;
            let mut now = sample(Some(json!({"kind":"key","text":key})))?;
            let mut passed = false;
            for step in 0..15 {
                if moved(&before, &now, axis, sign) {
                    passed = true;
                    if key != "ArrowRight" || step >= 5 {
                        break;
                    }
                }
                std::thread::sleep(Duration::from_millis(70));
                now = sample(None)?;
            }
            if !passed {
                return Err(format!("Gameplay error: no visible movement in response to {key}. Check the game loop, keyboard events and drawing. Use a visible .snake.head element for the leading segment."));
            }
            if now["score"].as_i64() > initial["score"].as_i64()
                && now["length"].as_u64() > initial["length"].as_u64()
                && now["food"] != initial["food"]
            {
                ate = true;
            }
            state = now;
        }
        sample(None)?;
        let mut guard = self.0.lock().unwrap();
        let b = guard
            .as_mut()
            .filter(|b| b.profile == profile && b.manual == manual)
            .ok_or("Preview changed or user took control")?;
        b.reload()?;
        Ok(if ate {"Played Snake in the preview. All four turns worked, the snake grew, the score increased and new food appeared."}else{"Played Snake in the preview and verified movement in all four directions. Scoring was not verified."}.into())
    }
}

#[test]
#[ignore = "uses Edge and a local game fixture"]
fn play_real_snake() {
    let sandbox = Sandbox::default();
    let dir = std::env::current_dir().unwrap().join(crate::util::new_id());
    std::fs::create_dir(&dir).unwrap();
    let path = dir.join("snake.html");
    let cancel = AtomicBool::new(false);
    fs::write(&path, "<html><body><div class=snake></div></body></html>").unwrap();
    sandbox
        .request(&dir, &json!({"op":"open","path":"snake.html"}))
        .unwrap();
    assert!(sandbox
        .play_snake(&path, &cancel)
        .unwrap_err()
        .contains("ArrowRight"));
    fs::write(
        &path,
        "<script>document.onkeydown=()=>{throw Error('key failed')}</script>",
    )
    .unwrap();
    assert!(sandbox
        .play_snake(&path, &cancel)
        .unwrap_err()
        .contains("key failed"));
    fs::copy(std::env::var("LANTERN_GAME").unwrap(), &path).unwrap();
    let result = sandbox.play_snake(&path, &cancel).unwrap();
    println!("{result}");
    assert!(result.contains("score increased"));
    drop(sandbox);
    std::fs::remove_dir_all(dir).unwrap();
}
