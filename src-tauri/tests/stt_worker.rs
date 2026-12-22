//! The speech worker as a real process: the built `describe.exe --stt-worker`, playing a debug build's scripted engine
//! (`stt/fake.rs`), through the same function `stt_start` uses.
#![cfg(all(windows, debug_assertions))]

use describe_lib::shared::worker::Running;
use describe_lib::stt::error::{SttError, SttErrorKind};
use describe_lib::stt::protocol::{Event, Job};
use describe_lib::stt::worker::{Finished, run};
use std::path::{Path, PathBuf};
use std::time::{Duration, Instant};

/// Far less than the scripts below linger, and more than a slow computer needs to start a process.
const SOON: Duration = Duration::from_secs(15);

/// Runs `script`, and returns how it ended and how long that took.
fn play(
  name: &str,
  script: &str,
  running: &Running,
  on_event: impl FnMut(&Event),
) -> (Result<Finished, SttError>, Duration) {
  let path = std::env::temp_dir().join(format!("describe-stt-{name}-{}.json", std::process::id()));
  std::fs::write(&path, script).unwrap();
  let job = Job {
    recording: "a.wav".into(),
    runtime_dir: PathBuf::new(),
    words_model: PathBuf::new(),
    speakers_model: PathBuf::new(),
    fake: Some(path.clone()),
    device: None,
  };
  let started = Instant::now();
  let finished = run(Path::new(env!("CARGO_BIN_EXE_describe")), &job, running, on_event);
  let _ = std::fs::remove_file(&path);
  (finished, started.elapsed())
}

#[test]
fn a_run_gives_its_result_and_peak_memory() {
  let (finished, _) = play("done", r#"{ "durationSec": 5 }"#, &Running::default(), |_| {});
  let Ok(Finished::Done(outcome)) = finished else { panic!("{finished:?}") };
  assert_eq!(outcome.result.duration_sec, 5.0);
  assert!(outcome.peak_memory_bytes.is_some_and(|b| b > 0));
}

/// Audit BUG-2 of 21 December 2026: a worker that hangs once it has its result doesn't withhold it.
#[test]
fn a_worker_that_wont_exit_still_gives_its_result() {
  let script = r#"{ "durationSec": 5, "lingerMs": 60000 }"#;
  let (finished, took) = play("lingers", script, &Running::default(), |_| {});
  let Ok(Finished::Done(outcome)) = finished else { panic!("{finished:?}") };
  assert!(outcome.peak_memory_bytes.is_some_and(|b| b > 0));
  assert!(took < SOON, "{took:?}");
}

/// Audit BUG-1 of 21 December 2026.
#[test]
fn a_failure_is_given_though_the_worker_goes_on() {
  let script = r#"{ "durationSec": 5, "lingerMs": 60000, "failure": { "kind": "unreadable", "detail": "x" } }"#;
  let (finished, took) = play("fails", script, &Running::default(), |_| {});
  assert_eq!(finished.unwrap_err(), SttError::new(SttErrorKind::Unreadable, "x"));
  assert!(took < SOON, "{took:?}");
}

#[test]
fn a_cancel_ends_a_run() {
  let running = Running::default();
  let script = r#"{ "durationSec": 5, "steps": [{ "afterMs": 60000, "doneSec": 1 }] }"#;
  let (finished, took) = play("cancelled", script, &running, |_| running.cancel());
  assert_eq!(finished.unwrap_err().kind, SttErrorKind::Cancelled);
  assert!(took < SOON, "{took:?}");
}

#[test]
fn a_crash_is_reported_with_its_exit_code() {
  let (finished, _) = play("crash", r#"{ "durationSec": 5, "crash": true }"#, &Running::default(), |_| {});
  let error = finished.unwrap_err();
  assert_eq!(error.kind, SttErrorKind::Engine);
  assert!(error.detail.contains("exit code 0x"), "{}", error.detail);
}
