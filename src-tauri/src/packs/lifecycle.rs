//! What the commands of every pack do (DECISIONS.md D88): say its status, download it and remove it. Each feature has
//! its own commands, since each needs a name and a permission, and adds what only it must do around these.

use super::download::{self, DownloadError, DownloadErrorKind, Downloading};
use super::files::{PackState, Unusable};
use super::place::DownloadPlace;
use super::{DownloadProgress, Listed, UnusableReason};
use crate::shared::{cpu, disk, power};
use serde::Serialize;
use tauri::ipc::Channel;
use tauri::{AppHandle, Runtime};

/// A pack's status as the page is told it, with `I`, what the page is told about the pack.
#[derive(Debug, Clone, Serialize)]
#[serde(tag = "state", rename_all = "lowercase")]
pub enum PackStatus<I> {
  Ready { pack: I },
  Missing { pack: I },
  Unusable { pack: I, reason: UnusableReason },
  #[serde(rename_all = "camelCase")]
  Downloading { pack: I, received_bytes: u64, total_bytes: u64 },
}

/// The status now. `check` looks at the pack's folder: only when nothing is downloading and the processor can run the
/// engine, since it may hash the files.
pub fn status<I, R>(pack: I, place: &DownloadPlace, check: impl FnOnce() -> PackState<R>) -> PackStatus<I> {
  if let Some(download) = place.downloading() {
    let (received_bytes, total_bytes) = download.progress();
    return PackStatus::Downloading { pack, received_bytes, total_bytes };
  }
  if !cpu::can_run_engine() {
    return PackStatus::Unusable { pack, reason: UnusableReason::Cpu };
  }
  match check() {
    PackState::Ready(_) => PackStatus::Ready { pack },
    PackState::Missing => PackStatus::Missing { pack },
    PackState::Unusable(Unusable::Damaged) => PackStatus::Unusable { pack, reason: UnusableReason::Damaged },
    PackState::Unusable(Unusable::Outdated) => PackStatus::Unusable { pack, reason: UnusableReason::Outdated },
  }
}

/// How a download introduces itself to Hugging Face: the app and its version, nothing about the user.
pub fn user_agent<R: Runtime>(app: &AppHandle<R>) -> String {
  format!("DeScribe/{}", app.package_info().version)
}

/// What a pack's download needs besides its list.
pub struct Download<'a> {
  pub user_agent: String,
  /// Whether a debug build's test list is in use, which allows plain HTTP to 127.0.0.1.
  pub is_test_list: bool,
  /// Why the computer stays awake, as Windows shows it.
  pub reason: &'a str,
}

/// Downloads `def` into its root, for the place whose `state` this is, with progress on `progress`.
pub fn download(
  def: &dyn Listed,
  state: &Downloading,
  with: Download<'_>,
  progress: &Channel<DownloadProgress>,
) -> Result<(), DownloadError> {
  let root = super::root(def.place())
    .ok_or_else(|| DownloadError::new(DownloadErrorKind::Write, "the app has no folder to keep the models in"))?;
  let _awake = power::KeepAwake::new(with.reason);
  let free = disk::free_bytes;
  let opts =
    download::Options { user_agent: with.user_agent, allow_loopback_http: with.is_test_list, free_bytes: &free };
  download::download(def, &root, state, &opts, &mut |report| {
    let _ = progress.send(DownloadProgress::from(report));
  })
}

/// Deletes `def`'s files and anything a download left. The caller holds the pack's place.
pub fn remove(def: &dyn Listed) -> Result<(), DownloadError> {
  match super::root(def.place()) {
    Some(root) => download::remove(def, &root),
    None => Ok(()),
  }
}
