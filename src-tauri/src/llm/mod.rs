//! Gemma on this computer (Phase 40): the worker process, `describe.exe --llm-worker`, which runs llama.cpp on one
//! graphics card through Vulkan and serves the page's requests over JSON lines, and the app's side of it: the commands
//! (`commands.rs`), the queue, the idle timer and cancel (`host.rs`), carried out with real processes (`worker.rs`). Its
//! pack (the model file) is in `crate::packs::llm`.

pub mod card_use;
pub mod commands;
pub mod error;
pub mod fake;
pub mod generate;
pub mod gguf;
pub mod host;
pub mod llama;
pub mod placement;
pub mod prefix;
pub mod protocol;
pub mod run;
pub mod tokens;
pub mod worker;
