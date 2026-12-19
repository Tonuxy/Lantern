//! Needs LANTERN_TEST_MODEL=/path/to/any.gguf (scripts/make_test_model.py makes a tiny one).
use lantern_engine::*;
use std::path::PathBuf;
use std::sync::atomic::{AtomicBool, Ordering};

fn model() -> Option<PathBuf> {
    std::env::var("LANTERN_TEST_MODEL").ok().map(PathBuf::from)
}

fn greedy(n: i32) -> GenerationParams {
    GenerationParams { temperature: 0.0, max_tokens: n, ..Default::default() }
}

#[test]
fn full_lifecycle() {
    let Some(path) = model() else { eprintln!("skipped: LANTERN_TEST_MODEL not set"); return };
    Backend::init(Some(&dev_runtime_dir()));
    let devs = Backend::devices();
    assert!(devs.iter().any(|d| !d.is_gpu), "CPU backend must always exist: {devs:?}");
    eprintln!("devices: {devs:?}");

    let mut e = Engine::new();
    assert!(!e.is_loaded());
    assert!(matches!(
        e.chat(&[ChatMessage::new("user", "hi")], &greedy(4), &AtomicBool::new(false), |_| true),
        Err(EngineError::NoModelLoaded)
    ));

    let d = e.load(&path, &LoadOptions { compute: Compute::Cpu, n_ctx: 256, n_threads: 0 }).unwrap();
    eprintln!("details: {d:?}");
    assert!(d.has_chat_template && d.active_context == 256 && !d.on_gpu);

    // Streaming + determinism (greedy sampling must repeat exactly).
    let msgs = [ChatMessage::new("system", "Be brief."), ChatMessage::new("user", "Hello you")];
    let run = |e: &mut Engine| {
        let mut pieces = 0;
        let mut text = String::new();
        let st = e.chat(&msgs, &greedy(24), &AtomicBool::new(false), |t| { pieces += 1; text.push_str(t); true }).unwrap();
        (text, pieces, st)
    };
    let (a, pieces, st) = run(&mut e);
    let (b, _, _) = run(&mut e);
    assert_eq!(a, b, "greedy output must be repeatable");
    assert!(st.prompt_tokens > 0 && st.generated_tokens > 0 && pieces > 0, "{st:?}");
    assert!(st.generated_tokens <= 24);
    eprintln!("sample ({} tokens): {a:?}", st.generated_tokens);

    // Cancel from the callback.
    let mut n = 0;
    let st = e.chat(&msgs, &greedy(100), &AtomicBool::new(false), |_| { n += 1; n < 3 }).unwrap();
    assert!(st.cancelled && n == 3, "{st:?} n={n}");

    // Cancel from another thread via the flag.
    let flag = AtomicBool::new(true);
    let st = e.chat(&msgs, &greedy(100), &flag, |_| true).unwrap();
    assert!(st.cancelled || st.generated_tokens < 100);
    let _ = flag.load(Ordering::Relaxed);

    // Long history is trimmed instead of failing.
    let mut long = vec![ChatMessage::new("system", "Be brief.")];
    for i in 0..60 {
        long.push(ChatMessage::new(if i % 2 == 0 { "user" } else { "assistant" }, "Hello you and the and the of to a is"));
    }
    long.push(ChatMessage::new("user", "Hello"));
    let st = e.chat(&long, &greedy(8), &AtomicBool::new(false), |_| true).unwrap();
    assert!(st.prompt_tokens < 256, "trimmed prompt must fit: {st:?}");

    // One message that can never fit.
    let huge = [ChatMessage::new("user", &"Hello you ".repeat(500))];
    assert!(matches!(e.chat(&huge, &greedy(8), &AtomicBool::new(false), |_| true), Err(EngineError::ContextTooSmall)));

    // Switching: loading again replaces the model; unload empties it.
    e.load(&path, &LoadOptions { compute: Compute::Auto, n_ctx: 512, n_threads: 2 }).unwrap();
    assert_eq!(e.details().unwrap().active_context, 512);
    e.unload();
    assert!(!e.is_loaded());
}

#[test]
fn failures_are_reported_clearly() {
    Backend::init(Some(&dev_runtime_dir()));
    let mut e = Engine::new();
    let missing = e.load(std::path::Path::new("/nonexistent/x.gguf"), &LoadOptions::default());
    assert!(matches!(missing, Err(EngineError::FileNotFound(_))));

    let dir = std::env::temp_dir().join("lantern-test-notgguf");
    std::fs::create_dir_all(&dir).unwrap();
    let junk = dir.join("junk.gguf");
    std::fs::write(&junk, b"this is not a model at all").unwrap();
    assert!(matches!(e.load(&junk, &LoadOptions::default()), Err(EngineError::NotGguf(_))));

    // Correct magic but corrupt body: llama.cpp must refuse and we must surface its reason.
    let corrupt = dir.join("corrupt.gguf");
    let mut bytes = b"GGUF".to_vec();
    bytes.extend_from_slice(&[0xFF; 64]);
    std::fs::write(&corrupt, bytes).unwrap();
    match e.load(&corrupt, &LoadOptions::default()) {
        Err(EngineError::LoadFailed(msg)) => eprintln!("corrupt file reason: {msg}"),
        other => panic!("expected LoadFailed, got {other:?}"),
    }
    assert!(!e.is_loaded());

    if !Backend::has_gpu() {
        if let Some(p) = model() {
            let r = e.load(&p, &LoadOptions { compute: Compute::Gpu, ..Default::default() });
            assert!(matches!(r, Err(EngineError::NoGpu)));
        }
    }
}
