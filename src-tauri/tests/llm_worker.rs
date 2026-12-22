//! Gemma's host with real worker processes (Phase 40, Task 5): the built `describe.exe --llm-worker`, playing the
//! scripts in `fixtures/local-llm/` (a debug build's fake engine), through the same driver the commands use.

use describe_lib::llm::error::LlmErrorKind;
use describe_lib::llm::host::{LoadSpec, Outcome, PageEvent};
use describe_lib::llm::protocol::{Device, GenerateRequest, Sampling, Segment};
use describe_lib::llm::worker::LlmHost;
use describe_lib::packs::lock::{self, LockError};
use std::path::PathBuf;
use std::sync::mpsc::Receiver;
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};

const LONG: Duration = Duration::from_secs(30);

fn host(idle: Duration) -> LlmHost {
  LlmHost::start(PathBuf::from(env!("CARGO_BIN_EXE_describe")), idle)
}

fn load(script: &str) -> LoadSpec {
  let fake = PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("../fixtures/local-llm").join(script);
  LoadSpec { model: PathBuf::new(), runtime_dir: PathBuf::new(), device: None, n_ctx: 65_536, fake: Some(fake) }
}

fn request() -> GenerateRequest {
  GenerateRequest {
    id: String::new(),
    segments: vec![Segment { text: "q".into(), special: false }],
    grammar: None,
    lazy_grammar: None,
    max_tokens: 1000,
    sampling: Sampling::default(),
  }
}

type Events = Arc<Mutex<Vec<PageEvent>>>;

fn ask(host: &LlmHost, id: &str, script: &str) -> (Receiver<Outcome>, Events) {
  let events: Events = Arc::default();
  let heard = Arc::clone(&events);
  let outcome = host.generate(id.into(), request(), load(script), None, move |e| heard.lock().unwrap().push(e));
  (outcome, events)
}

fn wait(outcome: &Receiver<Outcome>) -> Outcome {
  outcome.recv_timeout(LONG).expect("an outcome")
}

fn until(what: &str, mut done: impl FnMut() -> bool) {
  let started = Instant::now();
  while !done() {
    assert!(started.elapsed() < LONG, "waited too long for {what}");
    std::thread::sleep(Duration::from_millis(20));
  }
}

fn fake_card() -> Device {
  Device { name: "Fake graphics card".into(), nth: 0 }
}

#[test]
fn a_reply_streams_and_the_next_request_finds_the_model_loaded() {
  let host = host(Duration::from_secs(600));
  let (outcome, events) = ask(&host, "a", "fake-structured.json");
  let result = wait(&outcome).expect("a reply");
  assert_eq!((result.timings.card.clone(), result.timings.loaded_now), (fake_card(), true));
  let events = events.lock().unwrap().clone();
  assert_eq!(events[0], PageEvent::Loading);
  let text: String =
    events.iter().filter_map(|e| if let PageEvent::Token { text, .. } = e { Some(text.as_str()) } else { None }).collect();
  serde_json::from_str::<serde_json::Value>(&text).unwrap_or_else(|e| panic!("{e}: {text}"));
  assert!(!host.is_busy());

  let (outcome, events) = ask(&host, "b", "fake-structured.json");
  assert!(!wait(&outcome).expect("a reply").timings.loaded_now, "the worker stayed");
  assert!(!events.lock().unwrap().contains(&PageEvent::Loading));
}

#[test]
fn a_request_waits_behind_another_and_a_cancel_is_confirmed() {
  let host = host(Duration::from_secs(600));
  let (first, first_events) = ask(&host, "a", "fake-slow.json");
  let (second, second_events) = ask(&host, "b", "fake-slow.json");
  until("the second to wait", || second_events.lock().unwrap().first() == Some(&PageEvent::Waiting));
  assert!(host.is_busy());
  assert!(!host.end_for_removal(), "Remove is refused while Gemma works");
  until("the first to read its prompt", || first_events.lock().unwrap().iter().any(|e| matches!(e, PageEvent::Prompt { .. })));
  let asked = Instant::now();
  host.cancel("a");
  assert_eq!(wait(&first).unwrap_err().kind, LlmErrorKind::Cancelled);
  assert!(asked.elapsed() < Duration::from_secs(2), "confirmed, not ended: {:?}", asked.elapsed());
  let result = wait(&second).expect("the next request plays");
  assert!(!result.timings.loaded_now, "cancel doesn't end the worker");
}

#[test]
fn a_cards_failure_ends_the_worker_and_the_next_request_loads_again() {
  let host = host(Duration::from_secs(600));
  let (first, _) = ask(&host, "a", "fake-gpu.json");
  let (second, second_events) = ask(&host, "b", "fake-gpu.json");
  assert_eq!(wait(&first).unwrap_err().kind, LlmErrorKind::Gpu);
  assert_eq!(wait(&second).unwrap_err().kind, LlmErrorKind::Gpu);
  let events = second_events.lock().unwrap().clone();
  assert_eq!(&events[..2], [PageEvent::Waiting, PageEvent::Loading], "a new worker loaded for it");
}

#[test]
fn a_failed_load_fails_the_requests_waiting_for_it() {
  let host = host(Duration::from_secs(600));
  let (first, _) = ask(&host, "a", "fake-memory.json");
  let (second, _) = ask(&host, "b", "fake-memory.json");
  assert_eq!(wait(&first).unwrap_err().kind, LlmErrorKind::Memory);
  assert_eq!(wait(&second).unwrap_err().kind, LlmErrorKind::Memory);
  let (third, _) = ask(&host, "c", "fake-no-card.json");
  assert_eq!(wait(&third).unwrap_err().kind, LlmErrorKind::NoCard);
}

#[test]
fn an_idle_worker_ends_and_the_next_request_loads_again() {
  let host = host(Duration::from_millis(300));
  let (outcome, _) = ask(&host, "a", "fake-structured.json");
  assert!(wait(&outcome).is_ok());
  std::thread::sleep(Duration::from_millis(800));
  let (outcome, _) = ask(&host, "b", "fake-structured.json");
  assert!(wait(&outcome).expect("a reply").timings.loaded_now, "the idle worker had ended");
}

#[test]
fn a_transcription_on_its_card_ends_an_idle_worker() {
  let host = host(Duration::from_secs(600));
  let (outcome, _) = ask(&host, "a", "fake-structured.json");
  assert!(wait(&outcome).is_ok());
  assert!(!host.make_way_for(&Device { name: "Another card".into(), nth: 0 }));
  assert!(host.make_way_for(&fake_card()));
  let (outcome, _) = ask(&host, "b", "fake-structured.json");
  assert!(wait(&outcome).expect("a reply").timings.loaded_now);
  assert!(host.end_for_removal(), "idle: Remove may go on");
}

/// Audit BUG-3 of 21 December 2026: the model's file is mapped as long as the worker lives, so another open copy of the app
/// can't change it until then. The lock is per file handle, so this process can stand in for the other copy.
#[test]
fn a_loaded_model_keeps_its_pack_locked_until_the_worker_ends() {
  let root = std::env::temp_dir().join(format!("describe-llm-lock-{}", std::process::id()));
  let host = host(Duration::from_secs(600));
  let model = lock::to_use(&root).unwrap();
  let outcome = host.generate("a".into(), request(), load("fake-structured.json"), Some(Arc::new(model)), |_| {});
  wait(&outcome).expect("a reply");
  assert!(!host.is_busy());
  let held = lock::to_change(&root);
  let ended = host.end_for_removal();
  let free = lock::to_change(&root);
  let ok = free.is_ok();
  drop(free);
  let _ = std::fs::remove_file(root.with_extension("lock"));
  assert!(matches!(held, Err(LockError::Held)), "the idle worker has the file");
  assert!(ended && ok);
}
