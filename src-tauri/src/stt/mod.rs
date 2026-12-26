//! Transcription on this computer (DECISIONS.md D50, D51, D53, D54): the recording Rust chooses and hands to the page,
//! the speech commands, and the worker process that runs the engine. The speech pack and its download are in
//! `crate::packs` (shared with Gemma's since Phase 40).

pub mod chunks;
pub mod commands;
pub mod error;
pub mod fake;
pub mod nemo;
pub mod protocol;
pub mod run;
pub mod worker;

use crate::packs::download::{DownloadError, DownloadErrorKind, Downloading};
use crate::packs::place::{DownloadHeld, DownloadPlace};
use crate::shared::runs::{RunHeld, Runs};
use error::{SttError, SttErrorKind};
use std::time::Duration;

/// What the commands share. One per app, managed by Tauri.
///
/// A run, a download and a removal exclude each other. The locks are always taken `running` first, then `download`.
#[derive(Default)]
pub struct Stt {
  /// The run going now, if any: one at a time.
  running: Runs,
  /// The download or removal going now, if any.
  pub download: DownloadPlace,
  /// Listing the graphics cards hung, in the probe or a run on a card (audit GPU-2). Until the app restarts, runs are
  /// on the processor and Settings lists no cards, so only the first run pays `worker::LISTING_TIMEOUT`.
  pub listing_hung: std::sync::atomic::AtomicBool,
}

impl Stt {
  /// Whether a local run is going.
  pub fn is_running(&self) -> bool {
    self.running.is_running()
  }

  /// Whether a run or a download is going: closing the window asks first (`close_guard.rs`).
  pub fn is_busy(&self) -> bool {
    self.is_running() || self.download.downloading().is_some()
  }

  /// Takes the run's place for the run the page named `id`, unless a cancel for it came first, or a run, a download or
  /// a removal holds it. A run that was cancelled is waited for, up to `wait`.
  pub fn begin_run(&self, id: &str, wait: Duration) -> Result<RunHeld<'_>, SttError> {
    self.running.begin(id, wait, || match self.download.current() {
      Some(_) => Err(SttError::new(SttErrorKind::Downloading, "the speech models are being downloaded or removed")),
      None => Ok(()),
    })
  }

  /// Ends the run the page named `id`. If it hasn't begun yet, it's cancelled when it does.
  pub fn cancel_run(&self, id: &str) {
    self.running.cancel(id);
  }

  /// Ends whatever run is going: the page that owned it is gone (`lib.rs`).
  pub fn cancel_any_run(&self) {
    self.running.cancel_any();
  }

  /// Takes the download's place for `next` (named `id` by the page; a removal has none), unless a cancel for it came
  /// first, or a run, a download or a removal holds it. A run that was cancelled is waited for, up to `wait`.
  pub fn begin_download(
    &self,
    next: Downloading,
    id: Option<&str>,
    wait: Duration,
  ) -> Result<DownloadHeld<'_>, DownloadError> {
    // Held until the place is taken, so that a run can't start in between.
    let runs = self.running.after_cancelled(wait);
    self.download.begin(next, id, || match runs.current() {
      Some(_) => Err(DownloadError::new(DownloadErrorKind::InUse, "a transcription is running")),
      None => Ok(()),
    })
  }
}
