//! Gemma's pack (Phase 40, decision 1): Google's own QAT Q4_0 file of Gemma 4 26B A4B, instruction-tuned, listed in
//! `llm-pack/pack.json` and compiled into the exe, with the context and reply caps that belong to the file (decision
//! 6). The root is `<app folder>/llm-pack/`; a debug build can point it elsewhere with `DESCRIBE_LLM_PACK_DIR`, and
//! read a stand-in list from `DESCRIBE_LLM_PACK_TEST_LIST`.
//!
//! The pack id names the file and changes with a new one (RELEASING.md); the model's id the page saves
//! (`gemma-4-26b-a4b`, decision 10) doesn't.

use super::files::{self, PackState};
use super::{Listed, ModelDef, Place};
use serde::{Deserialize, Serialize};
use std::path::{Path, PathBuf};
use std::sync::OnceLock;

const PACK_JSON: &str = include_str!("../../llm-pack/pack.json");

pub static LLM: Place = Place {
  kind: "llm",
  folder: "llm-pack",
  dir_env: "DESCRIBE_LLM_PACK_DIR",
  test_list_env: "DESCRIBE_LLM_PACK_TEST_LIST",
  // A 14 GB file: a full disk mid-way would leave Windows itself without room.
  margin: 1_000_000_000,
};

/// The most a request may write (decision 6): structured output (translation batches, summaries), and a chat request
/// (thinking included).
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct ReplyTokens {
  pub structured: u32,
  pub chat: u32,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct LlmPackDef {
  pub id: String,
  pub version: String,
  /// The context the worker loads the model with.
  pub context_tokens: u32,
  pub reply_tokens: ReplyTokens,
  /// One file: the model.
  pub models: Vec<ModelDef>,
}

impl LlmPackDef {
  /// The model's file in `dir`.
  pub fn model_in(&self, dir: &Path) -> Option<PathBuf> {
    self.models.first().map(|m| dir.join(&m.file))
  }
}

impl Listed for LlmPackDef {
  fn place(&self) -> &'static Place {
    &LLM
  }
  fn id(&self) -> &str {
    &self.id
  }
  fn version(&self) -> &str {
    &self.version
  }
  fn models(&self) -> &[ModelDef] {
    &self.models
  }
}

/// The list compiled into this build.
pub fn compiled() -> LlmPackDef {
  serde_json::from_str(PACK_JSON).expect("llm-pack/pack.json is checked by cargo test")
}

/// The pack this build was made for, or in a debug build the test list `DESCRIBE_LLM_PACK_TEST_LIST` names.
pub fn definition() -> &'static LlmPackDef {
  static DEF: OnceLock<LlmPackDef> = OnceLock::new();
  DEF.get_or_init(|| super::test_list(&LLM).unwrap_or_else(compiled))
}

/// Whether the test list is in use, which lets the downloader use plain HTTP to 127.0.0.1 (debug builds only).
pub fn is_test_list() -> bool {
  cfg!(debug_assertions) && *definition() != compiled()
}

/// Where Gemma's pack is kept (`packs::root`).
pub fn root() -> Option<PathBuf> {
  super::root(&LLM)
}

/// Checks `<root>/<def.id>/` (`files::check`): `Ready` with the model's file.
pub fn check(root: &Path, def: &LlmPackDef) -> PackState {
  match files::check(root, def) {
    PackState::Ready(dir) if def.models.len() == 1 => match def.model_in(&dir) {
      Some(file) => PackState::Ready(file),
      None => PackState::Unusable(files::Unusable::Damaged),
    },
    PackState::Ready(_) => PackState::Unusable(files::Unusable::Damaged),
    other => other,
  }
}

#[cfg(test)]
mod tests {
  use super::super::testing::*;
  use super::*;

  #[test]
  fn the_builds_pack_is_gemmas_one_file() {
    let def = &compiled();
    assert_eq!(def.models.len(), 1);
    let model = &def.models[0];
    // verify-single-file.mjs keeps this name out of the web build (Task 8).
    assert_eq!(model.file, "gemma-4-26B_q4_0-it.gguf");
    assert!(model.url.starts_with("https://huggingface.co/google/gemma-4-26B-A4B-it-qat-q4_0-gguf/resolve/"));
    assert_eq!(model.role, None);
    assert_eq!((model.licence.as_str(), model.copyright.as_str()), ("Apache-2.0", "© Google LLC"));
    assert_eq!(model.changes, None, "Google's own file, unchanged");
    assert!(model.bytes > 14_000_000_000 && model.bytes < 15_000_000_000, "{}", model.bytes);
    assert!(def.id.starts_with("google-gemma-4-26b-a4b-it-q4_0-"), "{}", def.id);
  }

  #[test]
  fn the_context_holds_the_longest_reply() {
    let def = &compiled();
    let reply = def.reply_tokens;
    assert!(reply.chat > 0 && reply.chat <= reply.structured, "{reply:?}");
    assert!(def.context_tokens > reply.structured, "{} for {reply:?}", def.context_tokens);
    assert_eq!((def.context_tokens, reply.structured, reply.chat), (65_536, 16_384, 8_192), "decision 6");
  }

  #[test]
  fn a_ready_pack_names_its_file() {
    let root = TempDir::new("llm-ready");
    let def = test_llm_def("1.0.0");
    let dir = install_llm(&root.0, &def);
    assert_eq!(check(&root.0, &def), PackState::Ready(dir.join("gemma.gguf")));
    assert_eq!(check(&TempDir::new("llm-missing").0, &def), PackState::Missing);
  }
}
