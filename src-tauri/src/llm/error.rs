//! The kinds of failure Gemma's requests end with (Phase 40, decision 13): the worker's, and the app's own `not-ready`
//! (Task 5). The page maps each to a `ProviderError` (Task 6). A detail never names a path outside the pack, nor any
//! prompt or reply text.

use super::protocol::Device;
use serde::{Deserialize, Serialize};

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "kebab-case")]
pub enum LlmErrorKind {
  /// No graphics card: none listed, the saved one and every other gone, the engine won't load (no Vulkan driver), or
  /// the processor lacks AVX2 (the experts may run on it).
  NoCard,
  /// The model doesn't fit: placement refused it before loading, or loading or a request ran out of memory.
  Memory,
  /// The prompt and the reply cap exceed the context. Said before any work.
  TooLong,
  /// The card failed during a request or a load: a driver reset (TDR), a lost device, a fatal decode error.
  Gpu,
  /// The request was cancelled. The model stays loaded.
  Cancelled,
  /// The app's own: Gemma isn't downloaded and checked, or is being downloaded or removed. The worker never says it.
  NotReady,
  /// Anything else: a grammar that doesn't parse, a request before the model is loaded, an unreadable message, a model
  /// that won't load for another reason, or an engine folder with a file missing while the Vulkan driver is there.
  Engine,
}

/// What `llm_generate` fails with: a kind the page words, and a detail for D41's Technical details.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub struct LlmError {
  pub kind: LlmErrorKind,
  pub detail: String,
  /// The card the worker had loaded the model on, when the failure came after that: the `gpu` message names it
  /// (decision 13), which the saved card may not be (a saved card that's gone runs on the default one).
  #[serde(skip_serializing_if = "Option::is_none")]
  pub card: Option<Device>,
}

impl LlmError {
  pub fn new(kind: LlmErrorKind, detail: impl Into<String>) -> Self {
    Self { kind, detail: detail.into(), card: None }
  }

  pub fn on(self, card: Option<Device>) -> Self {
    Self { card, ..self }
  }
}

impl std::fmt::Display for LlmError {
  fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
    write!(f, "{:?}: {}", self.kind, self.detail)
  }
}

impl std::error::Error for LlmError {}

#[cfg(test)]
mod tests {
  use super::*;

  #[test]
  fn kinds_serialize_as_the_page_expects() {
    let names: Vec<String> = [
      LlmErrorKind::NoCard,
      LlmErrorKind::Memory,
      LlmErrorKind::TooLong,
      LlmErrorKind::Gpu,
      LlmErrorKind::Cancelled,
      LlmErrorKind::NotReady,
      LlmErrorKind::Engine,
    ]
    .iter()
    .map(|k| serde_json::to_string(k).unwrap())
    .collect();
    assert_eq!(
      names,
      [r#""no-card""#, r#""memory""#, r#""too-long""#, r#""gpu""#, r#""cancelled""#, r#""not-ready""#, r#""engine""#]
    );
    assert_eq!(
      serde_json::to_value(LlmError::new(LlmErrorKind::NotReady, "x")).unwrap(),
      serde_json::json!({ "kind": "not-ready", "detail": "x" })
    );
    let card = Device { name: "NVIDIA GeForce RTX 2070 SUPER".into(), nth: 0 };
    assert_eq!(
      serde_json::to_value(LlmError::new(LlmErrorKind::Gpu, "x").on(Some(card))).unwrap(),
      serde_json::json!({ "kind": "gpu", "detail": "x", "card": { "name": "NVIDIA GeForce RTX 2070 SUPER", "nth": 0 } })
    );
  }
}
