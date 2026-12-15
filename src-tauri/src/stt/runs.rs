//! The place of a run that uses a worker process: one at a time, named by the page, cancelled by that name. A local
//! transcription has one (`Stt`), and so does Microsoft Foundry's conversion (`crate::foundry`).

use super::error::{SttError, SttErrorKind};
use super::{Slot, is_usable_id, worker};
use std::sync::{Arc, Condvar, Mutex, MutexGuard};
use std::time::Duration;

#[derive(Default)]
pub struct Runs {
  slot: Mutex<Slot<worker::Running>>,
  /// Told, with `slot`, when the run's place is free again.
  ended: Condvar,
}

/// A run's place, held until this is dropped, however the run ends (a panic included).
pub struct RunHeld<'a> {
  runs: &'a Runs,
  pub running: Arc<worker::Running>,
}

impl Drop for RunHeld<'_> {
  fn drop(&mut self) {
    self.runs.slot().release();
    self.runs.ended.notify_all();
  }
}

impl Runs {
  pub(super) fn slot(&self) -> MutexGuard<'_, Slot<worker::Running>> {
    self.slot.lock().unwrap_or_else(|e| e.into_inner())
  }

  /// The run's place, once a run that was cancelled has left it, or `wait` has passed.
  pub(super) fn after_cancelled(&self, wait: Duration) -> MutexGuard<'_, Slot<worker::Running>> {
    let ending = |slot: &mut Slot<worker::Running>| slot.current().is_some_and(|r| r.is_cancelled());
    match self.ended.wait_timeout_while(self.slot(), wait, ending) {
      Ok((slot, _)) => slot,
      Err(poisoned) => poisoned.into_inner().0,
    }
  }

  pub fn is_running(&self) -> bool {
    self.slot().current().is_some()
  }

  /// Takes the place for the run the page named `id`, unless a cancel for it came first, another run holds it, or
  /// `allowed` (asked while the place is locked) refuses. A run that was cancelled is waited for, up to `wait`.
  pub fn begin(
    &self,
    id: &str,
    wait: Duration,
    allowed: impl FnOnce() -> Result<(), SttError>,
  ) -> Result<RunHeld<'_>, SttError> {
    if !is_usable_id(id) {
      return Err(SttError::new(SttErrorKind::Engine, "the run has no usable id"));
    }
    let mut slot = self.after_cancelled(wait);
    if slot.take_early_cancel(id) {
      return Err(SttError::new(SttErrorKind::Cancelled, "cancelled before it started"));
    }
    if slot.current().is_some() {
      return Err(SttError::new(SttErrorKind::Busy, "a transcription is already running"));
    }
    allowed()?;
    let running = slot.hold(Some(id), worker::Running::default());
    Ok(RunHeld { runs: self, running })
  }

  /// Ends the run the page named `id`. If it hasn't begun yet, it's cancelled when it does.
  pub fn cancel(&self, id: &str) {
    if let Some(running) = self.slot().named_or_remember(id) {
      running.cancel();
    }
  }

  /// Ends whatever run is going: the page that owned it is gone (`lib.rs`).
  pub fn cancel_any(&self) {
    if let Some(running) = self.slot().current() {
      running.cancel();
    }
  }

  /// Waits for a cancelled run to have ended, up to `wait`.
  pub fn wait_for_cancelled(&self, wait: Duration) {
    drop(self.after_cancelled(wait));
  }
}
