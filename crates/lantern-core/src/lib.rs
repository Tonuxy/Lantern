//! # lantern-core
//!
//! Everything the app does that is not drawing a window:
//! the model library, saved conversations, settings and the [`Lantern`] service that ties
//! them to the inference engine.

mod api;
mod catalog;
mod download;
mod desktop;
mod efficiency;
mod files;
mod file_task;
mod locate;
mod memory;
mod models;
mod model_storage;
mod service;
mod sandbox;
mod settings;
mod store;
mod tools;
mod usage;
mod updates;
pub use updates::download_update;
mod vision;
mod util;

pub use api::*;
pub use catalog::*;
pub use download::Progress as DownloadProgress;
pub use download::Phase as DownloadPhase;
pub use files::*;
pub use locate::*;
pub use memory::{Memory, MemoryStore};
pub use models::*;
pub use service::*;
pub use settings::*;
pub use store::*;
pub use tools::{ToolCall, Outcome as ToolOutcome};
pub use usage::Usage;

#[derive(Debug, thiserror::Error)]
pub enum CoreError {
    #[error("{0}")]
    Engine(#[from] lantern_engine::EngineError),
    #[error("not found: {0}")]
    NotFound(String),
    #[error("{0}")]
    Invalid(String),
    #[error("{0}")]
    Io(String),
    #[error("{0}")]
    Network(String),
    #[error("Lantern is busy generating a reply. Stop it first.")]
    Busy,
    #[error("no AI model was found. Lantern's own models should be installed with the app; you can also import a .gguf file in Models.")]
    NoModels,
    #[error("{0} is not installed. Open the model menu and choose Download.")]
    ModelMissing(String),
    #[error("cancelled")]
    Cancelled,
}

pub type Result<T> = std::result::Result<T, CoreError>;
