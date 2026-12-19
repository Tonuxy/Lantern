//! # lantern-engine
//!
//! Runs GGUF language models locally through llama.cpp.
//!
//! The pieces:
//! * [`Backend`]  – starts llama.cpp and lists the hardware it can use (CPU, Intel Arc GPU…).
//! * [`Engine`]   – holds at most one loaded model; load, unload, switch, chat.
//! * [`EngineError`] – every failure the UI may need to explain to a person.

mod engine;
mod ffi;

pub use engine::*;
