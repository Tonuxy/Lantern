//! Needs LANTERN_TEST_MODEL (see scripts/make_test_model.py).
use lantern_core::*;
use std::path::PathBuf;

fn setup(name: &str) -> Option<(Lantern, PathBuf)> {
    let model = PathBuf::from(std::env::var("LANTERN_TEST_MODEL").ok()?);
    let root = std::env::temp_dir().join(format!("lantern-flow-{name}"));
    let _ = std::fs::remove_dir_all(&root);
    let bundled = root.join("bundled");
    std::fs::create_dir_all(&bundled).unwrap();
    std::fs::copy(&model, bundled.join("ember-v1.gguf")).unwrap();
    std::fs::copy(&model, bundled.join("logic-v1.gguf")).unwrap();
    std::fs::write(
        bundled.join("manifest.json"),
        r#"{"models":[
          {"file":"ember-v1.gguf","name":"Lantern Ember","version":"1.0","kind":"chat","description":"General chat"},
          {"file":"logic-v1.gguf","name":"Lantern Logic","version":"0.3","kind":"code","system_prompt":"You write Rust."}]}"#,
    ).unwrap();
    let paths = Paths { data_dir: root.join("data"), bundled_models_dir: bundled };
    let l = Lantern::new(paths, Some(lantern_engine::dev_runtime_dir()));
    let mut s = l.settings();
    s.compute = lantern_engine::Compute::Cpu;
    s.context_size = 512;
    s.max_tokens = 32;
    s.temperature = 0.0;
    l.set_settings(s).unwrap();
    Some((l, root))
}

#[test]
fn models_and_chat_flow() {
    let Some((l, root)) = setup("main") else { eprintln!("skipped"); return };

    // Bundled models are found automatically with their manifest details.
    let models = l.models();
    assert_eq!(models.len(), 2);
    let chat = models.iter().find(|m| m.kind == Kind::Chat).unwrap();
    assert!(chat.bundled && chat.name == "Lantern Ember" && chat.version == "1.0");
    assert!(l.status().loaded_model.is_none());

    // First message auto-loads the right model, streams, saves both sides, titles the chat.
    let c = l.new_conversation(Kind::Chat).unwrap();
    let mut events = vec![];
    l.send(&c.id, "Hello you and the", false, |e| events.push(e)).unwrap();
    assert!(matches!(events.first(), Some(ChatEvent::LoadingModel { .. })));
    assert!(events.iter().any(|e| matches!(e, ChatEvent::Token { .. })));
    assert!(matches!(events.last(), Some(ChatEvent::Finished { .. })));
    let saved = l.conversation(&c.id).unwrap();
    assert_eq!(saved.messages.len(), 2);
    assert_eq!(saved.messages[1].role, "assistant");
    assert_eq!(saved.messages[1].model, "Lantern Ember");
    assert_eq!(saved.title, "Hello you and the");
    assert_eq!(l.status().loaded_model_id.as_deref(), Some("bundled:ember-v1.gguf"));

    // Regenerate replaces the last reply (greedy => same text, still two messages).
    let before = saved.messages[1].content.clone();
    l.send(&c.id, "", true, |_| {}).unwrap();
    let again = l.conversation(&c.id).unwrap();
    assert_eq!(again.messages.len(), 2);
    assert_eq!(again.messages[1].content, before);

    // A code conversation switches to the code model.
    let code = l.new_conversation(Kind::Code).unwrap();
    let mut loading = None;
    l.send(&code.id, "write a loop", false, |e| if let ChatEvent::LoadingModel { name } = e { loading = Some(name) }).unwrap();
    assert_eq!(loading.as_deref(), Some("Lantern Logic"));
    assert_eq!(l.status().loaded_model_id.as_deref(), Some("bundled:logic-v1.gguf"));

    // Empty messages are refused.
    assert!(matches!(l.send(&c.id, "   ", false, |_| {}), Err(CoreError::Invalid(_))));

    // Stop: ask to stop after the first token.
    let c2 = l.new_conversation(Kind::Chat).unwrap();
    let mut n = 0;
    let mut s = l.settings(); s.max_tokens = 200; l.set_settings(s).unwrap();
    l.send(&c2.id, "Hello", false, |e| if let ChatEvent::Token { .. } = e { n += 1; if n == 2 { l.stop() } }).unwrap();
    assert!(n < 200, "stop must end the reply early, got {n}");

    // Search, rename, delete.
    assert_eq!(l.conversations("hello you").len(), 1);
    l.rename_conversation(&c.id, "Greetings").unwrap();
    assert_eq!(l.conversation(&c.id).unwrap().title, "Greetings");
    l.delete_conversation(&c2.id).unwrap();
    assert!(matches!(l.conversation(&c2.id), Err(CoreError::NotFound(_))));
    assert!(matches!(l.conversation("../etc/passwd"), Err(CoreError::Invalid(_))));

    // Manual unload and reload.
    l.unload_model().unwrap();
    assert!(l.status().loaded_model.is_none());
    let d = l.load_model("bundled:ember-v1.gguf").unwrap();
    assert_eq!(d.active_context, 512);

    // Settings persist across restarts.
    let l2 = Lantern::new(Paths { data_dir: root.join("data"), bundled_models_dir: root.join("bundled") }, Some(lantern_engine::dev_runtime_dir()));
    assert_eq!(l2.settings().context_size, 512);
    assert_eq!(l2.conversations("").len(), 2);
}

#[test]
fn import_and_remove() {
    let Some((l, root)) = setup("import") else { return };
    let src = root.join("my model.gguf");
    std::fs::copy(root.join("bundled/ember-v1.gguf"), &src).unwrap();

    let mut last = (0, 0);
    let m = l.import_model(&src, |d, t| { last = (d, t); true }).unwrap();
    assert!(!m.bundled && m.id == "imported:my model.gguf");
    assert_eq!(last.0, last.1);
    assert_eq!(l.models().len(), 3);
    assert!(l.import_model(&src, |_, _| true).is_err(), "duplicates are refused");

    // Not a model.
    let junk = root.join("notes.gguf");
    std::fs::write(&junk, b"hello").unwrap();
    assert!(matches!(l.import_model(&junk, |_, _| true), Err(CoreError::Invalid(_))));

    // Cancelling an import leaves nothing behind.
    let src2 = root.join("second.gguf");
    std::fs::copy(&src, &src2).unwrap();
    assert!(matches!(l.import_model(&src2, |_, _| false), Err(CoreError::Cancelled)));
    assert_eq!(l.models().len(), 3);

    // Loaded imported model is unloaded before removal; bundled ones cannot be removed.
    l.load_model("imported:my model.gguf").unwrap();
    l.remove_model("imported:my model.gguf").unwrap();
    assert!(l.status().loaded_model.is_none());
    assert_eq!(l.models().len(), 2);
    assert!(l.remove_model("bundled:ember-v1.gguf").is_err());
}

#[test]
fn code_mode_requires_lantern_logic() {
    let Some((l, root)) = setup("logic") else { return };
    std::fs::remove_file(root.join("bundled/logic-v1.gguf")).unwrap();
    let c = l.new_conversation(Kind::Code).unwrap();
    assert!(matches!(l.send(&c.id, "hi", false, |_| {}), Err(CoreError::ModelMissing(_))));
}

#[test]
fn no_models_gives_clear_error() {
    let root = std::env::temp_dir().join("lantern-flow-empty");
    let _ = std::fs::remove_dir_all(&root);
    let l = Lantern::new(Paths { data_dir: root.join("d"), bundled_models_dir: root.join("none") }, Some(lantern_engine::dev_runtime_dir()));
    let c = l.new_conversation(Kind::Chat).unwrap();
    assert!(matches!(l.send(&c.id, "hi", false, |_| {}), Err(CoreError::NoModels)));
}

#[test]
fn locating_models_and_kind_guessing() {
    let root = std::env::temp_dir().join("lantern-locate");
    let _ = std::fs::remove_dir_all(&root);
    let app = root.join("app");
    std::fs::create_dir_all(app.join("models")).unwrap();
    std::fs::write(app.join("models/Lantern-Coder-7B.gguf"), b"GGUF").unwrap();
    std::fs::write(app.join("models/lantern-general.gguf"), b"GGUF").unwrap();
    std::fs::write(app.join("models/README.txt"), b"x").unwrap();

    // The folder next to the app is found, and README files are ignored.
    let dir = locate_models_with(None, Some(&app), None);
    assert_eq!(dir, app.join("models"));
    // An explicit override wins when it holds models.
    let other = root.join("other");
    std::fs::create_dir_all(&other).unwrap();
    std::fs::write(other.join("x.gguf"), b"GGUF").unwrap();
    assert_eq!(locate_models_with(Some(other.clone()), Some(&app), None), other);
    // An empty override is skipped in favour of a folder that has models.
    let empty = root.join("empty"); std::fs::create_dir_all(&empty).unwrap();
    assert_eq!(locate_models_with(Some(empty), Some(&app), None), app.join("models"));

    // Without a manifest, a "code" file name is treated as a coding model.
    let lib = ModelLibrary::new(app.join("models"), root.join("none"));
    let m = lib.scan();
    assert_eq!(m.len(), 2);
    assert_eq!(m.iter().find(|x| x.name == "Lantern-Coder-7B").unwrap().kind, Kind::Code);
    assert_eq!(m.iter().find(|x| x.name == "lantern-general").unwrap().kind, Kind::Chat);

    assert_eq!(strip_verbatim(r"\\?\C:\Apps\Lantern".into()), std::path::PathBuf::from(r"C:\Apps\Lantern"));
}
