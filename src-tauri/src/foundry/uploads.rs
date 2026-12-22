//! The converted copies, in `foundry-uploads/` in the app's folder. Each is a recording in the clear, so each is
//! deleted as soon as its run ends (Phase 42, decision 6).

use super::error::{FoundryError, FoundryErrorKind};
use crate::app_folder;
use std::fs::{File, OpenOptions};
use std::io::{ErrorKind, Read, Seek, SeekFrom};
use std::path::{Path, PathBuf};
use std::time::Duration;

/// The most the page may read at once, so no call puts a whole recording in memory.
pub const MAX_READ: u64 = 16 * 1024 * 1024;
const FOLDER: &str = "foundry-uploads";
/// Deleting is tried this often: another program (a virus scanner) may have the file open for a moment.
const DELETE_TRIES: u32 = 5;
const DELETE_PAUSE: Duration = Duration::from_millis(150);

pub fn folder() -> Option<PathBuf> {
  app_folder::path().map(|app| app.join(FOLDER))
}

/// One copy, deleted when this is dropped.
///
/// It is held open so that nothing else can delete it: DeScribe can be open twice, and the other one's `sweep` mustn't
/// take it. The worker may still write to it, and `read_range` read it.
#[derive(Debug)]
pub struct Upload {
  path: PathBuf,
  held: Option<File>,
}

impl Upload {
  /// An empty file for `job`, which is an id Rust made.
  pub fn create(folder: &Path, job: &str) -> Result<Self, FoundryError> {
    let failed = |e: std::io::Error| io_failure("making the converted file", &e);
    std::fs::create_dir_all(folder).map_err(failed)?;
    let path = folder.join(format!("{job}.wav"));
    let made = undeletable().write(true).create_new(true).open(&path).map_err(failed)?;
    let mut upload = Self { path, held: Some(made) };
    // Held for reading only: a reader that doesn't let others write couldn't open it otherwise.
    upload.held = Some(undeletable().read(true).open(&upload.path).map_err(failed)?);
    Ok(upload)
  }

  pub fn path(&self) -> &Path {
    &self.path
  }
}

impl Drop for Upload {
  fn drop(&mut self) {
    self.held = None;
    for attempt in 1..=DELETE_TRIES {
      match std::fs::remove_file(&self.path) {
        Err(e) if e.kind() != ErrorKind::NotFound && attempt < DELETE_TRIES => std::thread::sleep(DELETE_PAUSE),
        _ => return, // deleted, or left to the next start's sweep
      }
    }
  }
}

/// Opens files that others may read and write but not delete.
fn undeletable() -> OpenOptions {
  let mut options = OpenOptions::new();
  #[cfg(windows)]
  {
    use std::os::windows::fs::OpenOptionsExt;
    use windows::Win32::Storage::FileSystem::{FILE_SHARE_READ, FILE_SHARE_WRITE};
    options.share_mode((FILE_SHARE_READ | FILE_SHARE_WRITE).0);
  }
  options
}

/// `length` bytes of the copy at `path`, from `start`. All of them or an error: a part with bytes missing would shift
/// every word after it.
pub fn read_range(path: &Path, start: u64, length: u64) -> Result<Vec<u8>, FoundryError> {
  if length > MAX_READ {
    return Err(FoundryError::new(FoundryErrorKind::Engine, format!("{length} bytes are too many to read at once")));
  }
  let mut bytes = vec![0; length as usize];
  File::open(path)
    .and_then(|mut file| {
      file.seek(SeekFrom::Start(start))?;
      file.read_exact(&mut bytes)
    })
    .map_err(|e| io_failure("reading the converted recording", &e))?;
  Ok(bytes)
}

/// A failure to write or read a copy: `disk` when the drive is full. `std::io::Error` names no path.
pub fn io_failure(what: &str, e: &std::io::Error) -> FoundryError {
  let kind = if e.kind() == ErrorKind::StorageFull { FoundryErrorKind::Disk } else { FoundryErrorKind::Engine };
  FoundryError::new(kind, format!("{what} failed: {e}"))
}

/// Deletes the copies an earlier run of the app left, such as after a crash. Not those of a DeScribe that is open.
pub fn sweep(folder: &Path) {
  let Ok(entries) = std::fs::read_dir(folder) else { return };
  for entry in entries.flatten() {
    let _ = std::fs::remove_file(entry.path());
  }
}

/// At start, off the main thread.
pub fn sweep_at_start() {
  if let Some(folder) = folder() {
    sweep(&folder);
  }
}

#[cfg(test)]
pub mod testing {
  use std::path::PathBuf;
  use std::sync::atomic::{AtomicU32, Ordering};

  /// A folder of its own under the temp folder, removed at the end even when the test panics.
  pub struct Scratch(pub PathBuf);

  impl Scratch {
    pub fn new() -> Self {
      static COUNT: AtomicU32 = AtomicU32::new(0);
      let n = COUNT.fetch_add(1, Ordering::Relaxed);
      let dir = std::env::temp_dir().join(format!("describe-foundry-{}-{n}", std::process::id()));
      let _ = std::fs::remove_dir_all(&dir);
      std::fs::create_dir_all(&dir).unwrap();
      Self(dir)
    }
  }

  impl Drop for Scratch {
    fn drop(&mut self) {
      let _ = std::fs::remove_dir_all(&self.0);
    }
  }
}

#[cfg(all(test, windows))]
mod tests {
  use super::testing::Scratch;
  use super::*;

  #[test]
  fn a_copy_is_deleted_when_it_is_let_go() {
    let scratch = Scratch::new();
    let folder = scratch.0.join("made-when-needed");
    let upload = Upload::create(&folder, "a").unwrap();
    let path = upload.path().to_path_buf();
    assert_eq!(path, folder.join("a.wav"));
    std::fs::write(&path, b"audio").expect("the worker can write to it");
    assert_eq!(std::fs::read(&path).unwrap(), b"audio", "and it can be read");
    assert!(Upload::create(&folder, "a").is_err(), "never another run's file");
    assert!(path.is_file());
    drop(upload);
    assert!(!path.exists());
  }

  #[test]
  fn a_copy_that_is_in_use_is_tried_again() {
    let scratch = Scratch::new();
    let upload = Upload::create(&scratch.0, "a").unwrap();
    let path = upload.path().to_path_buf();
    let scanner = undeletable().read(true).open(&path).unwrap();
    std::thread::spawn(move || {
      std::thread::sleep(Duration::from_millis(200));
      drop(scanner);
    });
    drop(upload);
    assert!(!path.exists());
  }

  #[test]
  fn the_sweep_takes_what_was_left_but_not_what_is_held() {
    let scratch = Scratch::new();
    std::fs::write(scratch.0.join("left.wav"), b"x").unwrap();
    let other_window = Upload::create(&scratch.0, "held").unwrap();
    sweep(&scratch.0);
    assert!(!scratch.0.join("left.wav").exists());
    assert!(other_window.path().is_file());
    drop(other_window);
    sweep(&scratch.0.join("no-such-folder"));
    assert_eq!(std::fs::read_dir(&scratch.0).unwrap().count(), 0);
  }

  #[test]
  fn a_range_is_read_whole_or_not_at_all() {
    let scratch = Scratch::new();
    let path = scratch.0.join("a.wav");
    std::fs::write(&path, b"0123456789").unwrap();
    assert_eq!(read_range(&path, 0, 10).unwrap(), b"0123456789");
    assert_eq!(read_range(&path, 7, 3).unwrap(), b"789");
    assert_eq!(read_range(&path, 10, 0).unwrap(), b"");
    for (start, length) in [(8, 3), (11, 1), (u64::MAX, 1), (0, MAX_READ + 1), (0, u64::MAX)] {
      let error = read_range(&path, start, length).unwrap_err();
      assert_eq!(error.kind, FoundryErrorKind::Engine, "{start}, {length}");
      assert!(!error.detail.contains("a.wav"), "{}", error.detail);
    }
  }

  #[test]
  fn a_full_drive_has_its_own_kind() {
    let full = io_failure("writing", &std::io::Error::from_raw_os_error(112)); // ERROR_DISK_FULL
    assert_eq!(full.kind, FoundryErrorKind::Disk);
    let denied = io_failure("writing", &std::io::Error::from_raw_os_error(5));
    assert_eq!(denied.kind, FoundryErrorKind::Engine);
    assert!(denied.detail.starts_with("writing failed: "));
  }
}
