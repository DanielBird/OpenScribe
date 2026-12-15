//! The app's own folder for files that aren't the web view's: the model packs (`packs`) and the converted recordings
//! (`foundry`). The web view's data is in `lib.rs` (DECISIONS.md T17).

use std::path::PathBuf;
use std::sync::OnceLock;

/// `identifier` in tauri.conf.json: the unpackaged app's folder under `%LOCALAPPDATA%`, as the web view's (T17).
const IDENTIFIER: &str = "io.github.danielbird.describe";

/// The installed app's LocalCache (kept across updates, removed on uninstall: Phase 33's D7), or
/// `%LOCALAPPDATA%\<identifier>` unpackaged.
pub fn path() -> Option<PathBuf> {
  static APP: OnceLock<Option<PathBuf>> = OnceLock::new();
  APP
    .get_or_init(|| {
      package_cache_dir()
        .or_else(|| std::env::var_os("LOCALAPPDATA").filter(|v| !v.is_empty()).map(|d| PathBuf::from(d).join(IDENTIFIER)))
    })
    .clone()
}

/// The installed app's `LocalCache`, or `None` without package identity.
#[cfg(windows)]
fn package_cache_dir() -> Option<PathBuf> {
  let folder = windows::Storage::ApplicationData::Current().ok()?.LocalCacheFolder().ok()?;
  Some(PathBuf::from(folder.Path().ok()?.to_os_string()))
}

#[cfg(not(windows))]
fn package_cache_dir() -> Option<PathBuf> {
  None
}
