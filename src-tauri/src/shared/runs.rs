//! The place of a piece of work the page names, starts and cancels: one at a time, and a cancel may come first. A model
//! download has a `Slot`; a run that uses a worker process has a `Runs`.

use super::worker::Running;
use std::collections::VecDeque;
use std::sync::{Arc, Condvar, Mutex, MutexGuard};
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

/// What is going now, if anything, and the cancels that came before what they named.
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
  pub fn current(&self) -> Option<&Arc<T>> {
    self.current.as_ref().map(|(_, work)| work)
  }

  /// The work going now, if the page gave it this id. Otherwise remembers the id for when its work begins.
  pub fn named_or_remember(&mut self, id: &str) -> Option<&Arc<T>> {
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
  pub fn take_early_cancel(&mut self, id: &str) -> bool {
    let at = self.early_cancels.iter().position(|cancelled| cancelled == id);
    at.and_then(|at| self.early_cancels.remove(at)).is_some()
  }

  pub fn hold(&mut self, id: Option<&str>, work: T) -> Arc<T> {
    let work = Arc::new(work);
    self.current = Some((id.map(str::to_owned), Arc::clone(&work)));
    work
  }

  /// Frees the place, however the work ended.
  pub fn release(&mut self) {
    self.current = None;
  }
}

/// Why a run didn't get its place. Each feature says it in its own error's kinds.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Refused {
  UnusableId,
  /// A cancel for it came first.
  Cancelled,
  /// Another run holds the place.
  Busy,
}

impl std::fmt::Display for Refused {
  fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
    f.write_str(match self {
      Self::UnusableId => "the run has no usable id",
      Self::Cancelled => "cancelled before it started",
      Self::Busy => "a transcription is already running",
    })
  }
}

#[derive(Default)]
pub struct Runs {
  slot: Mutex<Slot<Running>>,
  /// Told, with `slot`, when the run's place is free again.
  ended: Condvar,
}

/// A run's place, held until this is dropped, however the run ends (a panic included).
pub struct RunHeld<'a> {
  runs: &'a Runs,
  pub running: Arc<Running>,
}

impl Drop for RunHeld<'_> {
  fn drop(&mut self) {
    self.runs.slot().release();
    self.runs.ended.notify_all();
  }
}

impl Runs {
  fn slot(&self) -> MutexGuard<'_, Slot<Running>> {
    self.slot.lock().unwrap_or_else(|e| e.into_inner())
  }

  /// The run's place, once a run that was cancelled has left it, or `wait` has passed.
  pub fn after_cancelled(&self, wait: Duration) -> MutexGuard<'_, Slot<Running>> {
    let ending = |slot: &mut Slot<Running>| slot.current().is_some_and(|r| r.is_cancelled());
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
  pub fn begin<E: From<Refused>>(
    &self,
    id: &str,
    wait: Duration,
    allowed: impl FnOnce() -> Result<(), E>,
  ) -> Result<RunHeld<'_>, E> {
    if !is_usable_id(id) {
      return Err(Refused::UnusableId.into());
    }
    let mut slot = self.after_cancelled(wait);
    if slot.take_early_cancel(id) {
      return Err(Refused::Cancelled.into());
    }
    if slot.current().is_some() {
      return Err(Refused::Busy.into());
    }
    allowed()?;
    let running = slot.hold(Some(id), Running::default());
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
