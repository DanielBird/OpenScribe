//! Converting a recording for Microsoft Foundry with a real worker process (Phase 42, task 6): the built
//! `describe.exe --convert-worker`, through the same function `foundry_prepare` uses.
#![cfg(windows)]

use describe_lib::foundry::commands::{Place, Prepared, Progress, prepare};
use describe_lib::foundry::error::{FoundryError, FoundryErrorKind};
use describe_lib::foundry::Foundry;
use describe_lib::shared::recording::{Chosen, Recordings};
use std::path::{Path, PathBuf};

/// A folder of its own under the temp folder, removed at the end even when the test panics.
struct Scratch(PathBuf);

impl Scratch {
  fn new(name: &str) -> Self {
    let dir = std::env::temp_dir().join(format!("describe-convert-æøå-{name}-{}", std::process::id()));
    let _ = std::fs::remove_dir_all(&dir);
    std::fs::create_dir_all(&dir).unwrap();
    Self(dir)
  }

  fn files(&self) -> usize {
    std::fs::read_dir(&self.0).unwrap().count()
  }
}

impl Drop for Scratch {
  fn drop(&mut self) {
    let _ = std::fs::remove_dir_all(&self.0);
  }
}

fn tone() -> PathBuf {
  PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("..").join("fixtures").join("audio").join("tone-5s.wav")
}

fn convert(
  foundry: &Foundry,
  folder: &Path,
  recording: PathBuf,
  on_progress: &mut dyn FnMut(Progress),
) -> Result<Prepared, FoundryError> {
  let recordings = Recordings::default();
  let chosen = Chosen::new(recording);
  let token = chosen.token.clone();
  recordings.remember(vec![chosen]);
  let place = Place { exe: Path::new(env!("CARGO_BIN_EXE_describe")), folder };
  prepare(foundry, &recordings, &place, (&token, "run"), on_progress)
}

#[test]
fn a_recording_is_converted_read_and_deleted_on_release() {
  let scratch = Scratch::new("done");
  let foundry = Foundry::default();
  let mut progress = Vec::new();
  let prepared = convert(&foundry, &scratch.0, tone(), &mut |p| progress.push(p)).unwrap();

  assert_eq!((prepared.sample_rate, prepared.data_start), (16_000, 44));
  assert_eq!(prepared.bytes, 44 + 5 * 32_000);
  // Already 16 kHz mono 16-bit, so the copy is the recording, whole and in pieces.
  let source = std::fs::read(tone()).unwrap();
  assert!(foundry.read(&prepared.job, 0, prepared.bytes).unwrap() == source);
  assert!(foundry.read(&prepared.job, 100_000, 1000).unwrap() == source[100_000..101_000]);
  assert!(matches!(progress[0], Progress::Converting { done_sec: 0.0, total_sec: Some(t) } if (t - 5.0).abs() < 0.05));
  assert!(!foundry.is_converting());

  assert_eq!(scratch.files(), 1, "the page still has it");
  foundry.release(&prepared.job);
  assert_eq!(scratch.files(), 0);
}

#[test]
fn a_cancel_while_converting_leaves_no_file() {
  let scratch = Scratch::new("cancelled");
  let foundry = Foundry::default();
  // On the worker's first word, when it has opened the file. It may finish before it is ended: that's cancelled too.
  let mut cancel = |_| foundry.cancel("run");
  let error = convert(&foundry, &scratch.0, tone(), &mut cancel).unwrap_err();
  assert_eq!(error.kind, FoundryErrorKind::Cancelled);
  assert_eq!(scratch.files(), 0);
}

#[test]
fn a_file_that_isnt_audio_fails_without_naming_it() {
  let scratch = Scratch::new("unreadable");
  let recording = PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("Cargo.toml");
  let error = convert(&Foundry::default(), &scratch.0, recording, &mut |_| {}).unwrap_err();
  assert_eq!(error.kind, FoundryErrorKind::Unreadable);
  assert!(!error.detail.contains("Cargo.toml"), "{}", error.detail);
  assert_eq!(scratch.files(), 0);
}
