//! Transcription on this computer (DECISIONS.md D50, D51, D53, D54): the recording Rust chooses and hands to the page,
//! the speech commands, and the worker process that runs the engine. The speech pack and its download are in
//! `crate::packs` (shared with Gemma's since Phase 40).

pub mod chunks;
pub mod commands;
pub mod cpu;
pub mod decode;
pub mod error;
pub mod fake;
pub mod mp4;
pub mod nemo;
pub mod power;
pub mod protocol;
pub mod recording;
pub mod run;
pub mod runs;
pub mod worker;

use crate::packs::download::{DownloadError, DownloadErrorKind, Downloading};
use error::{SttError, SttErrorKind};
use runs::{RunHeld, Runs};
use std::collections::VecDeque;
use std::sync::{Arc, Mutex, MutexGuard};
use std::time::Duration;

/// How many cancels that came before their run or download are remembered. Each names one, and only that one can use
/// it, so a cancel that comes after its run has ended can't stop the next one.
pub const EARLY_CANCELS: usize = 8;

/// How long a new run or download waits for a cancelled run to finish ending. Killing the worker and closing its pipes
/// takes tens of milliseconds, and Start again sits where Cancel was, so a double-click lands in that time.
pub const CANCELLED_RUN_WAIT: Duration = Duration::from_secs(3);

/// The page names each run and download with a `crypto.randomUUID()`. Anything else isn't one of its ids.
pub fn is_usable_id(id: &str) -> bool {
  !id.is_empty() && id.len() <= 64
}

/// What is going now, if anything, and the cancels that came before what they named. Gemma's download uses one too
/// (`llm/commands.rs`).
pub struct Slot<T> {
  /// The id the page gave it (none for a removal, which can't be cancelled), and the work itself.
  current: Option<(Option<String>, Arc<T>)>,
  early_cancels: VecDeque<String>,
}

impl<T> Default for Slot<T> {
  fn default() -> Self {
    Self { current: None, early_cancels: VecDeque::new() }
  }
}

impl<T> Slot<T> {
  pub(crate) fn current(&self) -> Option<&Arc<T>> {
    self.current.as_ref().map(|(_, work)| work)
  }

  /// The work going now, if the page gave it this id. Otherwise remembers the id for when its work begins.
  pub(crate) fn named_or_remember(&mut self, id: &str) -> Option<&Arc<T>> {
    if !is_usable_id(id) {
      return None;
    }
    if self.current.as_ref().is_some_and(|(named, _)| named.as_deref() == Some(id)) {
      return self.current();
    }
    if self.early_cancels.len() == EARLY_CANCELS {
      self.early_cancels.pop_front();
    }
    self.early_cancels.push_back(id.to_owned());
    None
  }

  /// Whether a cancel came for `id` before it began. It counts once.
  pub(crate) fn take_early_cancel(&mut self, id: &str) -> bool {
    let at = self.early_cancels.iter().position(|cancelled| cancelled == id);
    at.and_then(|at| self.early_cancels.remove(at)).is_some()
  }

  pub(crate) fn hold(&mut self, id: Option<&str>, work: T) -> Arc<T> {
    let work = Arc::new(work);
    self.current = Some((id.map(str::to_owned), Arc::clone(&work)));
    work
  }

  /// Frees the place, however the work ended.
  pub(crate) fn release(&mut self) {
    self.current = None;
  }
}

/// What the commands share. One per app, managed by Tauri.
///
/// A run, a download and a removal exclude each other. The locks are always taken `running` first, then `download`.
#[derive(Default)]
pub struct Stt {
  pub recordings: recording::Recordings,
  /// The run going now, if any: one at a time.
  running: Runs,
  /// The download or removal going now, if any.
  download: Mutex<Slot<Downloading>>,
  /// Listing the graphics cards hung, in the probe or a run on a card (audit GPU-2). Until the app restarts, runs are
  /// on the processor and Settings lists no cards, so only the first run pays `worker::LISTING_TIMEOUT`.
  pub listing_hung: std::sync::atomic::AtomicBool,
}

/// A download's or removal's place, held until this is dropped.
pub struct DownloadHeld<'a> {
  stt: &'a Stt,
  pub state: Arc<Downloading>,
}

impl std::fmt::Debug for DownloadHeld<'_> {
  fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
    f.debug_struct("DownloadHeld").field("state", &self.state).finish_non_exhaustive()
  }
}

impl Drop for DownloadHeld<'_> {
  fn drop(&mut self) {
    self.stt.downloads().current = None;
  }
}

impl Stt {
  fn downloads(&self) -> MutexGuard<'_, Slot<Downloading>> {
    self.download.lock().unwrap_or_else(|e| e.into_inner())
  }

  /// Whether a local run is going.
  pub fn is_running(&self) -> bool {
    self.running.is_running()
  }

  /// Whether a run or a download is going: closing the window asks first (`close_guard.rs`).
  pub fn is_busy(&self) -> bool {
    self.is_running() || self.current_download().is_some_and(|d| !d.is_removal())
  }

  /// Takes the run's place for the run the page named `id`, unless a cancel for it came first, or a run, a download or
  /// a removal holds it. A run that was cancelled is waited for, up to `wait`.
  pub fn begin_run(&self, id: &str, wait: Duration) -> Result<RunHeld<'_>, SttError> {
    self.running.begin(id, wait, || match self.current_download() {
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

  /// The download (or removal) going now.
  pub fn current_download(&self) -> Option<Arc<Downloading>> {
    self.downloads().current().cloned()
  }

  /// Stops the download the page named `id`, keeping its `.part` file for the next attempt. If it hasn't begun yet,
  /// it's cancelled when it does.
  pub fn cancel_download(&self, id: &str) {
    if let Some(download) = self.downloads().named_or_remember(id) {
      download.cancel();
    }
  }

  /// Stops whatever download is going: the page that owned it is gone (`lib.rs`).
  pub fn cancel_any_download(&self) {
    if let Some(download) = self.current_download() {
      download.cancel();
    }
  }

  /// Takes the download's place for `next` (named `id` by the page; a removal has none), unless a cancel for it came
  /// first, or a run, a download or a removal holds it. A run that was cancelled is waited for, up to `wait`.
  pub fn begin_download(
    &self,
    next: Downloading,
    id: Option<&str>,
    wait: Duration,
  ) -> Result<DownloadHeld<'_>, DownloadError> {
    if id.is_some_and(|id| !is_usable_id(id)) {
      return Err(DownloadError::new(DownloadErrorKind::Offline, "the download has no usable id"));
    }
    let runs = self.running.after_cancelled(wait);
    let mut downloads = self.downloads();
    if id.is_some_and(|id| downloads.take_early_cancel(id)) {
      return Err(DownloadError::new(DownloadErrorKind::Cancelled, "cancelled before it started"));
    }
    if runs.current().is_some() {
      return Err(DownloadError::new(DownloadErrorKind::InUse, "a transcription is running"));
    }
    if downloads.current.is_some() {
      return Err(DownloadError::new(DownloadErrorKind::InUse, "a download or removal is already going"));
    }
    let state = downloads.hold(id, next);
    Ok(DownloadHeld { stt: self, state })
  }
}
