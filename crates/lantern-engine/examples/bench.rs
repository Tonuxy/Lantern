//! Development benchmark: raw prompt and generation speed on this machine.
//! cargo run --release -p lantern-engine --features cpu-variants --example bench -- <model.gguf> [threads] [n_predict]

use lantern_engine::{Backend, ChatMessage, Engine, GenerationParams, LoadOptions};
use std::path::PathBuf;
use std::sync::atomic::AtomicBool;
use std::time::Instant;

fn main() {
    let mut args = std::env::args().skip(1);
    let path = PathBuf::from(args.next().expect("model path"));
    let threads: i32 = args.next().and_then(|v| v.parse().ok()).unwrap_or(0);
    let n_predict: i32 = args.next().and_then(|v| v.parse().ok()).unwrap_or(64);

    let runtime = std::env::var("LANTERN_RUNTIME").map(PathBuf::from).unwrap_or_else(|_| lantern_engine::dev_runtime_dir());
    Backend::init(Some(&runtime));
    for d in Backend::devices() {
        println!("device: {} ({}) gpu={} free={}MB", d.name, d.description.trim(), d.is_gpu, d.memory_free_mb);
    }

    let mut engine = Engine::new();
    let t = Instant::now();
    let details = engine
        .load(&path, &LoadOptions { compute: lantern_engine::Compute::Cpu, n_ctx: 256, n_threads: threads })
        .expect("load");
    println!("load: {:.2}s  {} params={}M ctx={}", t.elapsed().as_secs_f64(), details.description, details.parameters_millions, details.active_context);

    let cancel = AtomicBool::new(false);

    // Prompt processing: a long, unique system message so nothing is cached from an earlier run.
    let filler = "The history of artificial light is long and varied. ".repeat(10);
    let pp_msgs = vec![
        ChatMessage::new("system", &format!("You are a benchmark. {filler}")),
        ChatMessage::new("user", "Say one word."),
    ];
    let pp_params = GenerationParams { temperature: 0.7, max_tokens: 1, ..Default::default() };
    for round in 1..=2 {
        let t = Instant::now();
        let stats = engine.chat(&pp_msgs, &pp_params, &cancel, |_| true).expect("pp");
        let wall = t.elapsed().as_secs_f64();
        println!("pp round {round}: {} tok in {wall:.2}s = {:.0} tok/s", stats.prompt_tokens, stats.prompt_tokens as f64 / wall);
    }

    // Generation: a fresh short preamble, then a long reply.
    let tg_msgs = vec![
        ChatMessage::new("system", "You are a benchmark. Repeat words when asked."),
        ChatMessage::new("user", "Repeat the word lantern many times, separated by spaces."),
    ];
    let tg_params = GenerationParams { temperature: 0.0, max_tokens: n_predict, repeat_penalty: 1.0, ..Default::default() };
    for round in 1..=2 {
        let t = Instant::now();
        let mut first: Option<Instant> = None;
        let mut last = t;
        let stats = engine
            .chat(&tg_msgs, &tg_params, &cancel, |_| {
                if first.is_none() { first = Some(Instant::now()); }
                last = Instant::now();
                true
            })
            .expect("tg");
        let promise_s = first.map(|f| f.duration_since(t).as_secs_f64()).unwrap_or(0.0);
        let gen_s = first.map(|f| last.duration_since(f).as_secs_f64()).unwrap_or(0.0);
        let rate = if gen_s > 0.0 { (stats.generated_tokens as f64 - 1.0) / gen_s } else { 0.0 };
        println!("tg round {round}: first token {promise_s:.3}s, {} tok in {gen_s:.2}s = {rate:.1} tok/s", stats.generated_tokens);
    }
}
