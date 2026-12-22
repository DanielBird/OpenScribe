//! What the app and Gemma's worker say to each other (Phase 40, decision 3): one JSON message per line each way. The
//! worker stays: it takes a `load`, then any number of `generate`s one at a time, and a `cancel` at any moment. It
//! writes nothing else to stdout. Prompt and reply text pass only through this pipe (decision 3), never stderr.

use super::error::LlmErrorKind;
pub use crate::stt::protocol::Device;
use serde::{Deserialize, Serialize};
use std::path::PathBuf;

/// The worker's first argument.
pub const WORKER_FLAG: &str = "--llm-worker";
/// After `WORKER_FLAG`, with a GGUF file: print its chat template and exit (decision 7).
pub const TEMPLATE_FLAG: &str = "--template";
/// After `WORKER_FLAG`, with a GGUF file: load it, write 16 tokens, print the placement and timings, and exit (LM6).
pub const PROBE_FLAG: &str = "--probe";

/// What the app asks.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(tag = "type", rename_all = "kebab-case")]
pub enum Request {
  /// Load the model, once. The worker answers `Loading`, then `Ready` or `Error`.
  #[serde(rename_all = "camelCase")]
  Load {
    model: PathBuf,
    /// Holds `llama.dll` and its dependencies (the `llm\` folder).
    runtime_dir: PathBuf,
    /// The saved card; none, or one that's gone, is the default card (decision 5).
    #[serde(default)]
    device: Option<Device>,
    n_ctx: u32,
    /// A debug build's scripted worker (`fake.rs`) instead of the engine.
    #[serde(default)]
    fake: Option<PathBuf>,
  },
  #[serde(rename_all = "camelCase")]
  Generate(GenerateRequest),
  /// Cancel the request with this id, if it's the one running. A cancel for any other id is ignored.
  Cancel { id: String },
}

/// A piece of the prompt (decision 7): the template's own markers are `special`, and are tokenised with special tokens
/// on; everything else, transcripts above all, with them off.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Segment {
  pub text: String,
  #[serde(default)]
  pub special: bool,
}

/// A grammar that starts only at one of its triggers (decision 9: a tool call's opening marker).
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct LazyGrammar {
  pub grammar: String,
  /// Each a special token's text, such as `<|tool_call>`.
  pub triggers: Vec<String>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Sampling {
  pub temperature: f32,
  pub top_p: f32,
  pub top_k: i32,
  #[serde(default)]
  pub seed: Option<u32>,
}

impl Default for Sampling {
  /// The model card's one setting "across all use cases".
  fn default() -> Self {
    Self { temperature: 1.0, top_p: 0.95, top_k: 64, seed: None }
  }
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct GenerateRequest {
  pub id: String,
  pub segments: Vec<Segment>,
  /// GBNF that holds the whole reply (structured output, decision 8).
  #[serde(default)]
  pub grammar: Option<String>,
  #[serde(default)]
  pub lazy_grammar: Option<LazyGrammar>,
  pub max_tokens: u32,
  #[serde(default)]
  pub sampling: Sampling,
}

/// Where the weights went (decision 5).
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "kebab-case")]
pub enum Placement {
  /// Everything on the card.
  Card,
  /// The experts' tensors on the processor (memory-mapped), the rest on the card.
  ExpertsOnProcessor,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "kebab-case")]
pub enum Stop {
  /// The model ended its turn.
  End,
  /// The reply reached `maxTokens`.
  Length,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Usage {
  pub prompt_tokens: u32,
  /// Of `prompt_tokens`, those already in the cache from an earlier request (decision 9's prefix reuse).
  pub cached_tokens: u32,
  pub output_tokens: u32,
}

/// One request's timings, for Settings' Timings (decision 12).
#[derive(Debug, Clone, PartialEq, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Timings {
  pub prompt_sec: f64,
  pub output_sec: f64,
  /// Prompt tokens read (not cached) a second.
  pub prompt_per_sec: f64,
  pub output_per_sec: f64,
  /// Tokens the grammar refused and the worker drew again over the whole vocabulary (`llama.rs`, `sample`).
  #[serde(default)]
  pub grammar_refusals: u64,
}

/// What the card could give and what loading needed (decision 5), in bytes, for `Ready` and the probe.
#[derive(Debug, Clone, PartialEq, Eq, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Budget {
  /// What placement may use on the card.
  pub card_bytes: u64,
  /// What ggml reported for it.
  pub reported_free_bytes: u64,
  pub reported_total_bytes: u64,
  /// The RAM available when the model was placed.
  pub ram_available_bytes: u64,
  /// What placement counted for the card, for the processor (the experts), and the KV cache within the card's.
  pub card_needed_bytes: u64,
  pub processor_needed_bytes: u64,
  pub kv_bytes: u64,
  /// With the experts on the processor, the last layers whose experts (all but `ffn_down_exps`) went on the card.
  #[serde(default)]
  pub card_expert_layers: u32,
  /// Every program's use of a dedicated card when it was placed (`card_use.rs`); none when Windows couldn't say.
  #[serde(default)]
  pub card_in_use_bytes: Option<u64>,
}

/// What the worker says.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(tag = "event", rename_all = "kebab-case")]
pub enum Event {
  /// Loading has begun (seconds to a minute: decision 13's "Loading Gemma…").
  Loading,
  /// The model is loaded on `card`.
  #[serde(rename_all = "camelCase")]
  Ready { card: Device, placement: Placement, budget: Budget, load_sec: f64, n_ctx: u32 },
  /// Prompt tokens read so far, of `total` to read (cached tokens not counted).
  Prompt { id: String, done: u32, total: u32 },
  /// A piece of the reply. `special` only for the vocabulary's control tokens (decision 7): a call marker's text written
  /// as ordinary tokens stays `false`.
  Token { id: String, text: String, special: bool },
  Done { id: String, stop: Stop, usage: Usage, timings: Timings },
  /// A request's failure (`id`), or the load's (no id). After a load's failure the worker exits.
  Error {
    #[serde(default, skip_serializing_if = "Option::is_none")]
    id: Option<String>,
    kind: LlmErrorKind,
    detail: String,
  },
}

impl Event {
  pub fn to_line(&self) -> String {
    serde_json::to_string(self).unwrap_or_else(|_| r#"{"event":"error","kind":"engine","detail":"unwritable event"}"#.into())
  }

  pub fn from_line(line: &str) -> Option<Self> {
    serde_json::from_str(line.trim()).ok()
  }

  pub fn error(id: Option<&str>, kind: LlmErrorKind, detail: impl Into<String>) -> Self {
    Self::Error { id: id.map(str::to_owned), kind, detail: detail.into() }
  }
}

impl crate::shared::events::Line for Event {
  fn to_line(&self) -> String {
    Event::to_line(self)
  }
}

impl Request {
  pub fn to_line(&self) -> String {
    serde_json::to_string(self).unwrap_or_default()
  }

  pub fn from_line(line: &str) -> Option<Self> {
    serde_json::from_str(line.trim()).ok()
  }
}

#[cfg(test)]
mod tests {
  use super::*;

  fn card() -> Device {
    Device { name: "NVIDIA GeForce RTX 2070 SUPER".into(), nth: 0 }
  }

  #[test]
  fn requests_round_trip_one_per_line() {
    let requests = [
      Request::Load { model: "C:\\m.gguf".into(), runtime_dir: "C:\\llm".into(), device: Some(card()), n_ctx: 65_536, fake: None },
      Request::Load { model: "m.gguf".into(), runtime_dir: "llm".into(), device: None, n_ctx: 1024, fake: Some("f.json".into()) },
      Request::Generate(GenerateRequest {
        id: "a".into(),
        segments: vec![Segment { text: "<|turn>user\n".into(), special: true }, Segment { text: "Hej\n".into(), special: false }],
        grammar: Some("root ::= \"{}\"".into()),
        lazy_grammar: Some(LazyGrammar { grammar: "root ::= x".into(), triggers: vec!["<|tool_call>".into()] }),
        max_tokens: 16_384,
        sampling: Sampling { seed: Some(0), ..Sampling::default() },
      }),
      Request::Cancel { id: "a".into() },
    ];
    for request in requests {
      let line = request.to_line();
      assert!(!line.contains('\n'));
      assert_eq!(Request::from_line(&line), Some(request));
    }
    assert_eq!(Request::Cancel { id: "x".into() }.to_line(), r#"{"type":"cancel","id":"x"}"#);
  }

  #[test]
  fn a_generate_reads_with_the_defaults() {
    let line = r#"{"type":"generate","id":"b","segments":[{"text":"hi"}],"maxTokens":8}"#;
    let Some(Request::Generate(request)) = Request::from_line(line) else { panic!("not a generate") };
    assert_eq!(request.segments, [Segment { text: "hi".into(), special: false }], "text is never special by default");
    assert_eq!((request.grammar, request.lazy_grammar), (None, None));
    assert_eq!(request.sampling, Sampling { temperature: 1.0, top_p: 0.95, top_k: 64, seed: None });
  }

  #[test]
  fn events_round_trip_one_per_line() {
    let events = [
      Event::Loading,
      Event::Ready { card: card(), placement: Placement::ExpertsOnProcessor, budget: Budget::default(), load_sec: 12.5, n_ctx: 65_536 },
      Event::Prompt { id: "a".into(), done: 512, total: 1200 },
      Event::Token { id: "a".into(), text: "<|tool_call>".into(), special: true },
      Event::Done {
        id: "a".into(),
        stop: Stop::Length,
        usage: Usage { prompt_tokens: 1200, cached_tokens: 900, output_tokens: 16 },
        timings: Timings {
          prompt_sec: 1.0,
          output_sec: 2.0,
          prompt_per_sec: 300.0,
          output_per_sec: 8.0,
          grammar_refusals: 0,
        },
      },
      Event::error(Some("a"), LlmErrorKind::TooLong, "70000 tokens for a context of 65536"),
      Event::error(None, LlmErrorKind::NoCard, "the Vulkan engine found no graphics card"),
    ];
    for event in events {
      let line = event.to_line();
      assert!(!line.contains('\n'));
      assert_eq!(Event::from_line(&line), Some(event));
    }
    assert_eq!(Event::Loading.to_line(), r#"{"event":"loading"}"#);
    assert_eq!(
      Event::error(None, LlmErrorKind::Memory, "x").to_line(),
      r#"{"event":"error","kind":"memory","detail":"x"}"#,
      "a load's error has no id"
    );
    assert!(Event::Ready { card: card(), placement: Placement::Card, budget: Budget::default(), load_sec: 0.0, n_ctx: 1 }
      .to_line()
      .contains(r#""placement":"card""#));
  }

  #[test]
  fn anything_else_is_not_a_message() {
    assert_eq!(Event::from_line("llama_model_loader: loaded meta data"), None);
    assert_eq!(Event::from_line(r#"{"event":"surprise"}"#), None);
    assert_eq!(Request::from_line(r#"{"type":"generate","id":"a"}"#), None, "a generate needs its segments and cap");
    assert_eq!(Request::from_line(""), None);
  }
}
