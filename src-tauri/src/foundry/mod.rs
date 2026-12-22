//! Microsoft Foundry's half in Rust (DECISIONS.md D66, Phase 42): the recording, converted to one mono WAV that
//! MAI-Transcribe takes, which the page reads a range at a time. Rust makes no request to Foundry: the page uploads the
//! copy, or its parts.
//!
//! The conversion (`convert.rs`) runs in a worker process (`worker.rs`), so a codec that crashes can't take the window
//! down. The copy is deleted when the run ends, when the page that had it is gone, and at the next start (`uploads.rs`).

pub mod commands;
pub mod convert;
pub mod error;
pub mod protocol;
pub mod uploads;
pub mod worker;

use crate::shared::power::KeepAwake;
use crate::shared::runs::{RunHeld, Runs};
use error::{FoundryError, FoundryErrorKind};
use std::collections::HashMap;
use std::sync::{Mutex, MutexGuard};
use std::time::Duration;
use uploads::Upload;

/// How long closing the window waits for a cancelled conversion to end, so its copy can be deleted.
const CLOSING_WAIT: Duration = Duration::from_secs(1);

/// A copy the page has. Windows is kept awake as long, since the page uploads it meanwhile: a run that sleep breaks
/// starts again from the beginning, and is billed again.
struct Kept {
  upload: Upload,
  _awake: Option<KeepAwake>,
}

/// What the commands share. One per app, managed by Tauri.
#[derive(Default)]
pub struct Foundry {
  /// The conversion going now, if any. It needs no speech models, so it has a place of its own beside `Stt`'s.
  conversion: Runs,
  /// The copies the page has, by job id.
  uploads: Mutex<HashMap<String, Kept>>,
}

impl Foundry {
  fn uploads(&self) -> MutexGuard<'_, HashMap<String, Kept>> {
    self.uploads.lock().unwrap_or_else(|e| e.into_inner())
  }

  /// Takes the conversion's place for the run the page named `id`.
  pub fn begin(&self, id: &str, wait: Duration) -> Result<RunHeld<'_>, FoundryError> {
    self.conversion.begin(id, wait, || Ok(()))
  }

  /// Ends the conversion the page named `id`. If it hasn't begun yet, it's cancelled when it does.
  pub fn cancel(&self, id: &str) {
    self.conversion.cancel(id);
  }

  /// Whether a conversion is going: closing the window asks first. An upload is the page's to report.
  pub fn is_converting(&self) -> bool {
    self.conversion.is_running()
  }

  /// Keeps `upload`, and Windows awake, until the page releases `job`.
  fn keep(&self, job: &str, upload: Upload, awake: Option<KeepAwake>) {
    self.uploads().insert(job.to_owned(), Kept { upload, _awake: awake });
  }

  /// A range of `job`'s copy. The id is only looked up, never made into a path.
  pub fn read(&self, job: &str, start: u64, length: u64) -> Result<Vec<u8>, FoundryError> {
    // The path, and not the lock, is kept while reading, so a release needn't wait.
    let path = self.uploads().get(job).map(|kept| kept.upload.path().to_path_buf());
    let path = path.ok_or_else(|| FoundryError::new(FoundryErrorKind::Recording, "the converted recording isn't there any more"))?;
    uploads::read_range(&path, start, length)
  }

  /// Deletes `job`'s copy. One that is gone, or never was, is fine. The id is only looked up, never made into a path.
  pub fn release(&self, job: &str) {
    let upload = self.uploads().remove(job);
    drop(upload); // after the lock, since deleting may take a few tries
  }

  /// The page that owned the conversion and the copies is gone (a reload): ends the one and deletes the others.
  /// Cancelled first: `commands::prepare` keeps a copy before it looks for a cancel, so none can slip between the two.
  pub fn page_gone(&self) {
    self.conversion.cancel_any();
    let uploads = std::mem::take(&mut *self.uploads());
    if !uploads.is_empty() {
      // This is the main thread, and deleting may take a few tries.
      std::thread::spawn(move || drop(uploads));
    }
  }

  /// The window is gone and the app is about to end: as `page_gone`, but done before this returns. What can't be
  /// deleted now is deleted at the next start.
  pub fn closing(&self) {
    self.conversion.cancel_any();
    self.conversion.wait_for_cancelled(CLOSING_WAIT);
    self.uploads().clear();
  }
}
