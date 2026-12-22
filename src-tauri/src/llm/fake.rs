//! A scripted Gemma for debug builds (Phase 40, Task 4), so the desktop flow can be driven without a card or the 14 GB
//! file. It runs inside the real worker process: the `load` request names the script (`fake`, which Task 5's Rust
//! fills from `DESCRIBE_LLM_FAKE`), and the worker plays it instead of loading llama.cpp. Starting it, its events,
//! cancels, a crash and an exit after a card's failure are all real. Scripts live in `fixtures/local-llm/`. Release
//! builds ignore it (`run.rs`).

use super::error::LlmErrorKind;
use super::protocol::{Budget, Device, Event, Placement, Request, Stop, Timings, Usage};
use super::run::{Incoming, Requests, begin, end};
use crate::shared::events::Emitter;
use serde::Deserialize;
use std::io::Write;
use std::path::Path;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::mpsc::Receiver;
use std::sync::{Arc, Mutex};
use std::time::Duration;

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct Script {
  #[serde(default)]
  pub load: Load,
  /// Played in order, one a request; the last is played again once they run out.
  pub replies: Vec<Reply>,
}

#[derive(Debug, Default, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct Load {
  /// How long "Loading Gemma…" lasts.
  #[serde(default)]
  pub delay_ms: u64,
  /// End the load with this failure (`no-card`, `memory`), and exit.
  #[serde(default)]
  pub failure: Option<Failure>,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct Reply {
  /// The prompt's tokens, as reported.
  #[serde(default = "default_prompt_tokens")]
  pub prompt_tokens: u32,
  /// How long reading the prompt takes.
  #[serde(default)]
  pub prompt_ms: u64,
  #[serde(default)]
  pub tokens: Vec<Piece>,
  /// The pause before each token unless it names its own.
  #[serde(default = "default_token_ms")]
  pub token_ms: u64,
  #[serde(default)]
  pub stop: Option<Stop>,
  /// End with this failure instead (after the tokens): `gpu` ends the worker, as the real one does.
  #[serde(default)]
  pub failure: Option<Failure>,
  /// Abort the process after the tokens, as a crash in native code would.
  #[serde(default)]
  pub crash: bool,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct Piece {
  pub text: String,
  #[serde(default)]
  pub special: bool,
  #[serde(default)]
  pub delay_ms: Option<u64>,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct Failure {
  pub kind: LlmErrorKind,
  pub detail: String,
}

fn default_prompt_tokens() -> u32 {
  100
}

fn default_token_ms() -> u64 {
  20
}

/// Sleeps `ms` in short steps; false if cancelled meanwhile.
fn pause(ms: u64, cancel: &AtomicBool) -> bool {
  let mut left = ms;
  while left > 0 {
    if cancel.load(Ordering::SeqCst) {
      return false;
    }
    let step = left.min(10);
    std::thread::sleep(Duration::from_millis(step));
    left -= step;
  }
  !cancel.load(Ordering::SeqCst)
}

/// Plays `script` as the worker would serve the model. Returns the exit code.
pub(super) fn serve<W: Write>(
  script: &Path,
  device: Option<&Device>,
  incoming: &Receiver<Incoming>,
  requests: &Mutex<Requests>,
  cancel: &Arc<AtomicBool>,
  emitter: &mut Emitter<W>,
) -> i32 {
  let script: Script = match std::fs::read(script).ok().and_then(|b| serde_json::from_slice(&b).ok()) {
    Some(script) => script,
    None => {
      emitter.emit(&Event::error(None, LlmErrorKind::Engine, "the fake engine's script is unreadable"));
      return 2;
    }
  };
  emitter.emit(&Event::Loading);
  std::thread::sleep(Duration::from_millis(script.load.delay_ms));
  if let Some(f) = &script.load.failure {
    emitter.emit(&Event::error(None, f.kind, f.detail.clone()));
    return 1;
  }
  let card = device.cloned().unwrap_or(Device { name: "Fake graphics card".into(), nth: 0 });
  emitter.emit(&Event::Ready {
    card,
    placement: Placement::Card,
    budget: Budget::default(),
    load_sec: script.load.delay_ms as f64 / 1000.0,
    n_ctx: crate::packs::llm::compiled().context_tokens,
  });
  let mut played = 0usize;
  loop {
    let request = match incoming.recv() {
      Ok(Incoming::Request(Request::Generate(request))) => request,
      Ok(Incoming::Request(_)) | Ok(Incoming::Unreadable) => continue,
      Ok(Incoming::Gone) | Err(_) => return 3,
    };
    let Some(reply) = script.replies.get(played.min(script.replies.len().saturating_sub(1))) else {
      emitter.emit(&Event::error(Some(&request.id), LlmErrorKind::Engine, "the fake engine's script has no replies"));
      continue;
    };
    played += 1;
    if !begin(requests, cancel, &request.id) {
      emitter.emit(&Event::error(Some(&request.id), LlmErrorKind::Cancelled, "cancelled before it began"));
      continue;
    }
    let outcome = play(reply, &request.id, request.max_tokens, cancel, emitter);
    end(requests);
    if let Some(code) = outcome {
      return code;
    }
  }
}

/// Plays one reply; `Some(code)` if the worker ends after it.
fn play<W: Write>(reply: &Reply, id: &str, max_tokens: u32, cancel: &AtomicBool, emitter: &mut Emitter<W>) -> Option<i32> {
  let cancelled = |emitter: &mut Emitter<W>| emitter.emit(&Event::error(Some(id), LlmErrorKind::Cancelled, "cancelled"));
  // Too long is said before any work, as the real worker says it.
  if let Some(f) = reply.failure.as_ref().filter(|f| f.kind == LlmErrorKind::TooLong) {
    emitter.emit(&Event::error(Some(id), f.kind, f.detail.clone()));
    return None;
  }
  let total = reply.prompt_tokens;
  emitter.emit(&Event::Prompt { id: id.into(), done: 0, total });
  if !pause(reply.prompt_ms, cancel) {
    cancelled(emitter);
    return None;
  }
  emitter.emit(&Event::Prompt { id: id.into(), done: total, total });
  let mut written = 0u32;
  let mut stop = reply.stop.unwrap_or(Stop::End);
  for piece in &reply.tokens {
    if written >= max_tokens {
      stop = Stop::Length;
      break;
    }
    if !pause(piece.delay_ms.unwrap_or(reply.token_ms), cancel) {
      cancelled(emitter);
      return None;
    }
    emitter.emit(&Event::Token { id: id.into(), text: piece.text.clone(), special: piece.special });
    written += 1;
  }
  if reply.crash {
    std::process::abort();
  }
  if let Some(f) = &reply.failure {
    emitter.emit(&Event::error(Some(id), f.kind, f.detail.clone()));
    return (f.kind == LlmErrorKind::Gpu).then_some(5);
  }
  emitter.emit(&Event::Done {
    id: id.into(),
    stop,
    usage: Usage { prompt_tokens: total, cached_tokens: 0, output_tokens: written },
    timings: Timings::default(),
  });
  None
}

#[cfg(test)]
mod tests {
  use super::*;
  use crate::llm::protocol::{GenerateRequest, Sampling, Segment};
  use crate::shared::events::ToApp;
  use std::sync::mpsc::channel;

  fn script(name: &str) -> std::path::PathBuf {
    std::path::PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("../fixtures/local-llm").join(name)
  }

  fn generate(id: &str) -> Incoming {
    Incoming::Request(Request::Generate(GenerateRequest {
      id: id.into(),
      segments: vec![Segment { text: "q".into(), special: false }],
      grammar: None,
      lazy_grammar: None,
      max_tokens: 1000,
      sampling: Sampling::default(),
    }))
  }

  /// Plays `name` for `requests`, then the app goes. Returns the exit code and the events.
  fn events_of(name: &str, requests: Vec<Incoming>) -> (i32, Vec<Event>) {
    let (tx, rx) = channel();
    for r in requests {
      tx.send(r).unwrap();
    }
    tx.send(Incoming::Gone).unwrap();
    let mut emitter = Emitter(ToApp::new(Vec::new(), || panic!("gone")));
    let state = Mutex::new(Requests::default());
    let cancel = Arc::new(AtomicBool::new(false));
    let code = serve(&script(name), None, &rx, &state, &cancel, &mut emitter);
    let out = emitter.0.get_ref().clone();
    let text = String::from_utf8(out).unwrap();
    (code, text.lines().map(|l| Event::from_line(l).expect(l)).collect())
  }

  #[test]
  fn every_script_in_the_fixtures_reads() {
    let mut count = 0;
    for entry in std::fs::read_dir(script("")).unwrap().flatten() {
      let path = entry.path();
      if path.file_name().is_some_and(|n| n.to_string_lossy().starts_with("fake-")) {
        let bytes = std::fs::read(&path).unwrap();
        serde_json::from_slice::<Script>(&bytes).unwrap_or_else(|e| panic!("{}: {e}", path.display()));
        count += 1;
      }
    }
    assert!(count >= 8, "{count} scripts");
  }

  #[test]
  fn a_structured_reply_streams_then_is_done() {
    let (code, events) = events_of("fake-structured.json", vec![generate("a")]);
    assert_eq!(code, 3, "the app went");
    assert!(matches!(events[0], Event::Loading));
    assert!(matches!(events[1], Event::Ready { .. }));
    let text: String =
      events.iter().filter_map(|e| if let Event::Token { text, .. } = e { Some(text.as_str()) } else { None }).collect();
    serde_json::from_str::<serde_json::Value>(&text).unwrap_or_else(|e| panic!("{e}: {text}"));
    assert!(matches!(events.last(), Some(Event::Done { stop: Stop::End, .. })));
  }

  #[test]
  fn a_tool_call_comes_as_special_tokens_then_the_answer() {
    let (_, events) = events_of("fake-chat-tool-call.json", vec![generate("a"), generate("b")]);
    let specials: Vec<&str> = events
      .iter()
      .filter_map(|e| if let Event::Token { text, special: true, id } = e { (id == "a").then_some(text.as_str()) } else { None })
      .collect();
    // A thought first (which the page drops), then the call between its markers.
    assert_eq!(specials, ["<|channel>", "<channel|>", "<|tool_call>", "<|\"|>", "<|\"|>", "<tool_call|>"]);
    assert_eq!(events.iter().filter(|e| matches!(e, Event::Done { .. })).count(), 2);
  }

  #[test]
  fn a_marker_as_text_is_never_special() {
    let (_, events) = events_of("fake-marker-as-text.json", vec![generate("a")]);
    assert!(events.iter().any(|e| matches!(e, Event::Token { text, special: false, .. } if text.contains("<|tool_call>"))));
    assert!(!events.iter().any(|e| matches!(e, Event::Token { special: true, .. })));
  }

  #[test]
  fn failures_end_with_their_kind() {
    let (code, events) = events_of("fake-gpu.json", vec![generate("a"), generate("b")]);
    assert_eq!(code, 5, "a card's failure ends the worker");
    assert!(matches!(events.last(), Some(Event::Error { kind: LlmErrorKind::Gpu, id: Some(_), .. })));
    let (code, events) = events_of("fake-memory.json", vec![generate("a")]);
    assert_eq!(code, 1, "a failed load ends the worker");
    assert!(matches!(events.last(), Some(Event::Error { kind: LlmErrorKind::Memory, id: None, .. })));
    let (code, events) = events_of("fake-no-card.json", vec![]);
    assert_eq!(code, 1);
    assert!(matches!(events.last(), Some(Event::Error { kind: LlmErrorKind::NoCard, .. })));
    let (code, events) = events_of("fake-too-long.json", vec![generate("a"), generate("b")]);
    assert_eq!(code, 3, "too long fails only its request");
    assert!(matches!(&events[2], Event::Error { kind: LlmErrorKind::TooLong, .. }), "before any work: {events:?}");
    assert!(matches!(events.last(), Some(Event::Done { .. })), "the next request works");
  }

  #[test]
  fn an_early_cancel_stops_a_request_before_it_plays() {
    let (tx, rx) = channel();
    tx.send(generate("a")).unwrap();
    tx.send(Incoming::Gone).unwrap();
    let mut emitter = Emitter(ToApp::new(Vec::new(), || panic!("gone")));
    let state = Mutex::new(Requests { current: None, early: ["a".to_string()].into() });
    let code = serve(&script("fake-slow.json"), None, &rx, &state, &Arc::new(AtomicBool::new(false)), &mut emitter);
    assert_eq!(code, 3);
    let out = emitter.0.get_ref().clone();
    let text = String::from_utf8(out).unwrap();
    let last = text.lines().last().map(Event::from_line).unwrap();
    assert!(matches!(last, Some(Event::Error { kind: LlmErrorKind::Cancelled, .. })), "{text}");
  }

  #[test]
  fn a_cancel_mid_reply_is_confirmed_and_the_model_stays() {
    let (tx, rx) = channel();
    tx.send(generate("a")).unwrap();
    let state = Arc::new(Mutex::new(Requests::default()));
    let cancel = Arc::new(AtomicBool::new(false));
    let (s2, c2) = (Arc::clone(&state), Arc::clone(&cancel));
    std::thread::spawn(move || {
      // As the stdin reader does for a cancel naming the running request.
      loop {
        std::thread::sleep(Duration::from_millis(20));
        if s2.lock().unwrap().current.as_deref() == Some("a") {
          c2.store(true, Ordering::SeqCst);
          break;
        }
      }
      std::thread::sleep(Duration::from_millis(100));
      tx.send(generate("b")).unwrap();
      tx.send(Incoming::Gone).unwrap();
    });
    let mut emitter = Emitter(ToApp::new(Vec::new(), || panic!("gone")));
    let code = serve(&script("fake-slow.json"), None, &rx, &state, &cancel, &mut emitter);
    assert_eq!(code, 3);
    let out = emitter.0.get_ref().clone();
    let events: Vec<Event> = String::from_utf8(out).unwrap().lines().filter_map(Event::from_line).collect();
    assert!(events.iter().any(|e| matches!(e, Event::Error { kind: LlmErrorKind::Cancelled, id: Some(id), .. } if id == "a")));
    assert!(events.iter().any(|e| matches!(e, Event::Prompt { id, .. } if id == "b")), "the next request plays");
  }
}
