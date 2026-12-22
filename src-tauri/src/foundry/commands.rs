//! The commands the page may call for Microsoft Foundry (Phase 42, task 6). None takes a path, a URL or a host: the
//! recording is named by its token (`stt/recording.rs`), and a copy by the job id Rust gave it.
//!
//! The page reads the copy here, a range at a time, rather than as a `File` as it gets the recording itself: on the
//! first launch with a new profile, WebView2 won't open a file in the app's folder (reference/desktop.md).

use super::Foundry;
use super::uploads::{self, Upload};
use crate::stt::error::{SttError, SttErrorKind};
use crate::stt::protocol::{ConvertJob, Converted, Event};
use crate::shared::recording::{self, Recordings};
use crate::shared::power;
use crate::shared::runs::CANCELLED_RUN_WAIT;
use crate::stt::{Stt, worker};
use serde::Serialize;
use std::path::Path;
use std::sync::Arc;
use tauri::State;
use tauri::ipc::{Channel, Response};

/// Every command, for `build.rs` and the invoke handler in `lib.rs`. Keep the three lists in step.
pub const COMMANDS: &[&str] = &["foundry_prepare", "foundry_read", "foundry_cancel", "foundry_release"];

/// `TranscriptionProgress`'s phase for the conversion, in seconds of audio. The total only if the file states it.
#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(tag = "phase", rename_all = "lowercase")]
pub enum Progress {
  #[serde(rename_all = "camelCase")]
  Converting { done_sec: f64, total_sec: Option<f64> },
}

/// The converted recording: 16-bit mono samples from `data_start` to the end of the file.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Prepared {
  /// Names the copy, for `foundry_read` and `foundry_release`.
  pub job: String,
  pub bytes: u64,
  pub sample_rate: u32,
  pub data_start: u32,
}

/// Converts the recording chosen under `token` into a copy the page can read, and must release. `run_id` is the
/// page's name for the run, which `foundry_cancel` takes. `ogg-opus` means the page can upload the recording as it is.
#[tauri::command]
pub async fn foundry_prepare(
  token: String,
  run_id: String,
  on_progress: Channel<Progress>,
  stt: State<'_, Arc<Stt>>,
  foundry: State<'_, Arc<Foundry>>,
) -> Result<Prepared, SttError> {
  let (stt, foundry) = (Arc::clone(&stt), Arc::clone(&foundry));
  tauri::async_runtime::spawn_blocking(move || {
    let folder = uploads::folder()
      .ok_or_else(|| SttError::new(SttErrorKind::Engine, "the app has no folder to convert the recording in"))?;
    let place = Place { exe: &worker::this_exe()?, folder: &folder };
    let mut report = |progress: Progress| {
      let _ = on_progress.send(progress);
    };
    prepare(&foundry, &stt.recordings, &place, (&token, &run_id), &mut report)
  })
  .await
  .map_err(|e| SttError::new(SttErrorKind::Engine, e.to_string()))?
}

/// `length` bytes of `job`'s copy from `start`, as an `ArrayBuffer`. At most `uploads::MAX_READ` at once, and never past
/// its end.
#[tauri::command]
pub async fn foundry_read(
  job: String,
  start: u64,
  length: u64,
  foundry: State<'_, Arc<Foundry>>,
) -> Result<Response, SttError> {
  let foundry = Arc::clone(&foundry);
  tauri::async_runtime::spawn_blocking(move || foundry.read(&job, start, length))
    .await
    .map_err(|e| SttError::new(SttErrorKind::Engine, e.to_string()))?
    .map(Response::new)
}

/// Ends the conversion named `run_id`. Its `foundry_prepare` then fails with `cancelled`, even if this came first, and
/// leaves no copy.
#[tauri::command]
pub fn foundry_cancel(run_id: String, foundry: State<'_, Arc<Foundry>>) {
  foundry.cancel(&run_id);
}

/// Deletes the copy named `job`, and lets Windows sleep again. One that is already gone is fine.
#[tauri::command]
pub async fn foundry_release(job: String, foundry: State<'_, Arc<Foundry>>) -> Result<(), SttError> {
  let foundry = Arc::clone(&foundry);
  tauri::async_runtime::spawn_blocking(move || foundry.release(&job))
    .await
    .map_err(|e| SttError::new(SttErrorKind::Engine, e.to_string()))
}

/// What converts, and where.
pub struct Place<'a> {
  /// The app, which is also the worker.
  pub exe: &'a Path,
  pub folder: &'a Path,
}

/// `foundry_prepare` without Tauri. Whatever fails, and on a cancel, the copy is deleted.
pub fn prepare(
  foundry: &Foundry,
  recordings: &Recordings,
  place: &Place,
  (token, run_id): (&str, &str),
  on_progress: &mut dyn FnMut(Progress),
) -> Result<Prepared, SttError> {
  let held = foundry.begin(run_id, CANCELLED_RUN_WAIT)?;
  let recording = recordings
    .path(token)
    .and_then(|p| recording::usable(&p))
    .ok_or_else(|| SttError::new(SttErrorKind::Recording, "the recording isn't there any more"))?;
  let awake = power::KeepAwake::new("DeScribe is converting and uploading a recording");

  let job = recording::new_token();
  let upload = Upload::create(place.folder, &job)?;
  let request = ConvertJob { recording, output: upload.path().to_path_buf() };
  let mut total_sec = None;
  let Converted { bytes, sample_rate, data_start } =
    worker::convert(place.exe, &request, &held.running, |event| match event {
      Event::Started { duration_sec } => {
        total_sec = *duration_sec;
        on_progress(Progress::Converting { done_sec: 0.0, total_sec });
      }
      Event::Progress { done_sec } => on_progress(Progress::Converting { done_sec: *done_sec, total_sec }),
      _ => {}
    })?;

  // Kept before the last look for a cancel, so `page_gone` can't miss it.
  foundry.keep(&job, upload, awake);
  if held.running.is_cancelled() {
    foundry.release(&job);
    return Err(SttError::new(SttErrorKind::Cancelled, "cancelled"));
  }
  Ok(Prepared { job, bytes, sample_rate, data_start })
}

#[cfg(test)]
mod tests {
  use super::super::uploads::testing::Scratch;
  use super::*;
  use std::time::Duration;

  fn refused(foundry: &Foundry, recordings: &Recordings, folder: &Path, token: &str, run_id: &str) -> SttErrorKind {
    let place = Place { exe: Path::new("no-such-worker.exe"), folder };
    prepare(foundry, recordings, &place, (token, run_id), &mut |_| {}).unwrap_err().kind
  }

  fn files_in(folder: &Path) -> usize {
    std::fs::read_dir(folder).unwrap().count()
  }

  #[test]
  fn the_page_gets_the_shapes_it_reads() {
    let prepared = Prepared { job: "j".into(), bytes: 144, sample_rate: 16_000, data_start: 44 };
    assert_eq!(
      serde_json::to_value(prepared).unwrap(),
      serde_json::json!({ "job": "j", "bytes": 144, "sampleRate": 16000, "dataStart": 44 })
    );
    assert_eq!(
      serde_json::to_value(Progress::Converting { done_sec: 1.5, total_sec: None }).unwrap(),
      serde_json::json!({ "phase": "converting", "doneSec": 1.5, "totalSec": null })
    );
  }

  #[test]
  fn a_token_that_names_no_recording_is_refused() {
    let scratch = Scratch::new();
    let foundry = Foundry::default();
    let kind = refused(&foundry, &Recordings::default(), &scratch.0, r"C:\Windows\win.ini", "r");
    assert_eq!(kind, SttErrorKind::Recording);
    assert!(!foundry.is_converting(), "the place is free again");
    assert_eq!(files_in(&scratch.0), 0);
  }

  #[test]
  fn a_cancel_that_came_first_counts_and_one_conversion_runs_at_a_time() {
    let scratch = Scratch::new();
    let (foundry, recordings) = (Foundry::default(), Recordings::default());
    foundry.cancel("a");
    assert_eq!(refused(&foundry, &recordings, &scratch.0, "t", "a"), SttErrorKind::Cancelled);
    let _held = foundry.begin("b", Duration::ZERO).unwrap();
    assert!(foundry.is_converting());
    assert_eq!(refused(&foundry, &recordings, &scratch.0, "t", "c"), SttErrorKind::Busy);
  }

  #[test]
  fn a_worker_that_wont_start_leaves_no_copy() {
    let scratch = Scratch::new();
    let recordings = Recordings::default();
    let token = recordings.add(std::env::current_exe().unwrap());
    assert_eq!(refused(&Foundry::default(), &recordings, &scratch.0, &token, "r"), SttErrorKind::Engine);
    assert_eq!(files_in(&scratch.0), 0);
  }

  #[test]
  fn releasing_deletes_the_copy_it_names_and_nothing_else() {
    let scratch = Scratch::new();
    let foundry = Foundry::default();
    for job in ["a", "b"] {
      foundry.keep(job, Upload::create(&scratch.0, job).unwrap(), None);
    }
    for unknown in ["c", "../a", r"..\b.wav", ""] {
      foundry.release(unknown);
    }
    assert_eq!(files_in(&scratch.0), 2);
    foundry.release("a");
    foundry.release("a");
    assert!(!scratch.0.join("a.wav").exists() && scratch.0.join("b.wav").is_file());
    foundry.closing();
    assert_eq!(files_in(&scratch.0), 0, "closing the window deletes the rest");
  }

  #[test]
  fn the_page_reads_only_a_copy_it_has() {
    let scratch = Scratch::new();
    let foundry = Foundry::default();
    foundry.keep("a", Upload::create(&scratch.0, "a").unwrap(), None);
    std::fs::write(scratch.0.join("a.wav"), b"0123456789").unwrap();
    std::fs::write(scratch.0.join("b.wav"), b"not kept").unwrap();
    assert_eq!(foundry.read("a", 2, 3).unwrap(), b"234");
    for unknown in ["b", "../a", r"..\a.wav", ""] {
      assert_eq!(foundry.read(unknown, 0, 1).unwrap_err().kind, SttErrorKind::Recording, "{unknown}");
    }
    foundry.release("a");
    assert_eq!(foundry.read("a", 0, 1).unwrap_err().kind, SttErrorKind::Recording);
  }

  #[test]
  fn the_command_lists_match_and_the_capability_grants_nothing_else() {
    let build = include_str!("../../build.rs");
    let lib = include_str!("../lib.rs");
    for command in COMMANDS {
      assert!(build.contains(&format!("\"{command}\"")), "build.rs doesn't list {command}");
      assert!(lib.contains(&format!("foundry::commands::{command},")), "lib.rs doesn't register {command}");
    }
    let capability: serde_json::Value = serde_json::from_str(include_str!("../../capabilities/default.json")).unwrap();
    let mut granted: Vec<String> = serde_json::from_value(capability["permissions"].clone()).unwrap();
    let lists =
      [COMMANDS, crate::stt::commands::COMMANDS, crate::llm::commands::COMMANDS, crate::keys::commands::COMMANDS];
    let mut all: Vec<String> = lists
      .concat()
      .iter()
      .map(|command| format!("allow-{}", command.replace('_', "-")))
      .collect();
    all.sort();
    granted.sort();
    assert_eq!(granted, all);
  }
}
