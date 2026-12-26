//! The place a pack's download or removal holds: one at a time for each pack, whichever feature the pack is for
//! (DECISIONS.md D88). What else a feature must wait for or refuse goes in `begin`'s `allowed`.

use super::download::{DownloadError, DownloadErrorKind, Downloading};
use crate::shared::runs::{Slot, is_usable_id};
use std::sync::{Arc, Mutex, MutexGuard};

/// The download or removal of one pack going now, if any, and the cancels that came before their downloads.
#[derive(Default)]
pub struct DownloadPlace {
  slot: Mutex<Slot<Downloading>>,
}

/// A download's or removal's place, held until this is dropped.
pub struct DownloadHeld<'a> {
  place: &'a DownloadPlace,
  pub state: Arc<Downloading>,
}

impl std::fmt::Debug for DownloadHeld<'_> {
  fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
    f.debug_struct("DownloadHeld").field("state", &self.state).finish_non_exhaustive()
  }
}

impl Drop for DownloadHeld<'_> {
  fn drop(&mut self) {
    self.place.slot().release();
  }
}

impl DownloadPlace {
  fn slot(&self) -> MutexGuard<'_, Slot<Downloading>> {
    self.slot.lock().unwrap_or_else(|e| e.into_inner())
  }

  /// The download (or removal) going now.
  pub fn current(&self) -> Option<Arc<Downloading>> {
    self.slot().current().cloned()
  }

  /// The download going now, if it isn't a removal.
  pub fn downloading(&self) -> Option<Arc<Downloading>> {
    self.current().filter(|d| !d.is_removal())
  }

  /// Takes the place for `next` (named `id` by the page; a removal has none), unless a cancel for it came first,
  /// `allowed` (asked while the place is locked) refuses, or another download or removal holds it.
  pub fn begin(
    &self,
    next: Downloading,
    id: Option<&str>,
    allowed: impl FnOnce() -> Result<(), DownloadError>,
  ) -> Result<DownloadHeld<'_>, DownloadError> {
    if id.is_some_and(|id| !is_usable_id(id)) {
      return Err(DownloadError::new(DownloadErrorKind::Offline, "the download has no usable id"));
    }
    let mut slot = self.slot();
    if id.is_some_and(|id| slot.take_early_cancel(id)) {
      return Err(DownloadError::new(DownloadErrorKind::Cancelled, "cancelled before it started"));
    }
    allowed()?;
    if slot.current().is_some() {
      return Err(DownloadError::new(DownloadErrorKind::InUse, "a download or removal is already going"));
    }
    let state = slot.hold(id, next);
    Ok(DownloadHeld { place: self, state })
  }

  /// Runs `work` while nothing can take the place, or returns `None` if something has it.
  pub fn if_free<T>(&self, work: impl FnOnce() -> T) -> Option<T> {
    let slot = self.slot();
    slot.current().is_none().then(work)
  }

  /// Stops the download the page named `id`, keeping its `.part` file for the next attempt. If it hasn't begun yet,
  /// it's cancelled when it does.
  pub fn cancel(&self, id: &str) {
    if let Some(download) = self.slot().named_or_remember(id) {
      download.cancel();
    }
  }

  /// Stops whatever download is going: the page that owned it is gone (`lib.rs`).
  pub fn cancel_any(&self) {
    if let Some(download) = self.current() {
      download.cancel();
    }
  }
}

#[cfg(test)]
mod tests {
  use super::*;

  fn begin<'a>(place: &'a DownloadPlace, id: &str) -> Result<DownloadHeld<'a>, DownloadErrorKind> {
    place.begin(Downloading::new(10), Some(id), || Ok(())).map_err(|e| e.kind)
  }

  #[test]
  fn one_download_or_removal_holds_the_place_until_it_ends() {
    let place = DownloadPlace::default();
    let held = begin(&place, "a").unwrap();
    assert!(place.downloading().is_some());
    assert_eq!(begin(&place, "b").unwrap_err(), DownloadErrorKind::InUse);
    assert!(place.if_free(|| ()).is_none());
    drop(held);
    assert!(place.current().is_none());

    let removal = place.begin(Downloading::removal(), None, || Ok(())).unwrap();
    assert!(place.current().is_some() && place.downloading().is_none(), "a removal isn't a download");
    assert_eq!(begin(&place, "b").unwrap_err(), DownloadErrorKind::InUse);
    drop(removal);
    assert!(begin(&place, "b").is_ok());
  }

  #[test]
  fn a_cancel_stops_the_download_it_names_even_if_it_comes_first() {
    let place = DownloadPlace::default();
    place.cancel("early");
    let held = begin(&place, "a").unwrap();
    assert!(!held.state.is_cancelled(), "the cancel was for another");
    place.cancel("a");
    assert!(held.state.is_cancelled());
    drop(held);
    assert_eq!(begin(&place, "early").unwrap_err(), DownloadErrorKind::Cancelled);
    assert!(place.current().is_none());
    let held = begin(&place, "early").expect("a cancel counts once");
    place.cancel_any();
    assert!(held.state.is_cancelled());
  }

  #[test]
  fn an_unusable_id_or_a_refusal_leaves_the_place_free() {
    let place = DownloadPlace::default();
    assert_eq!(begin(&place, "").unwrap_err(), DownloadErrorKind::Offline);
    let no = || Err(DownloadError::new(DownloadErrorKind::InUse, "not now"));
    assert_eq!(place.begin(Downloading::new(1), Some("a"), no).unwrap_err().detail, "not now");
    assert!(place.current().is_none());
  }

  #[test]
  fn the_place_stays_locked_while_it_is_asked_about() {
    let place = DownloadPlace::default();
    let locked = || place.slot.try_lock().is_err();
    assert_eq!(place.if_free(locked), Some(true));
    let mut asked = false;
    let held = place.begin(Downloading::new(1), Some("a"), || {
      asked = locked();
      Ok(())
    });
    assert!(held.is_ok() && asked);
  }
}
