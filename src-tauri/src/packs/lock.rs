//! One lock for each pack, between every open copy of the app: DeScribe can be open twice, and the places in `Stt` and
//! `Llm` only count within one copy (audit BUG-3 of 21 December 2026). A download or a removal has the pack to itself;
//! any number of copies may use its models at once.
//!
//! The lock is Windows' own lock on an empty file beside the pack's root, `<root>.lock`. Windows lets go of it when the
//! file is closed, however the app ends. The file stays, since deleting it could split the lock in two.

use std::fs::{File, OpenOptions, TryLockError};
use std::path::{Path, PathBuf};
use std::time::{Duration, Instant};

/// How long taking the lock waits for another copy to let go: Windows may take a moment after one closes, and a copy that
/// starts holds it while it cleans up.
const WAIT: Duration = Duration::from_secs(1);
const RETRY: Duration = Duration::from_millis(50);

/// The pack is held until this is dropped.
#[derive(Debug)]
pub struct PackLock {
  _file: File,
}

#[derive(Debug)]
pub enum LockError {
  /// Another copy of the app has the pack.
  Held,
  /// The lock's file couldn't be made or locked.
  Io(std::io::Error),
}

pub(crate) fn path(root: &Path) -> PathBuf {
  let mut name = root.as_os_str().to_owned();
  name.push(".lock");
  name.into()
}

/// The pack under `root` to itself, to change its files.
pub fn to_change(root: &Path) -> Result<PackLock, LockError> {
  take(root, WAIT, File::try_lock)
}

/// As `to_change`, but only if no copy has the pack now.
pub fn to_change_now(root: &Path) -> Result<PackLock, LockError> {
  take(root, Duration::ZERO, File::try_lock)
}

/// The pack under `root` as it is, to use its models: no copy changes it meanwhile.
pub fn to_use(root: &Path) -> Result<PackLock, LockError> {
  take(root, WAIT, File::try_lock_shared)
}

fn take(root: &Path, wait: Duration, lock: fn(&File) -> Result<(), TryLockError>) -> Result<PackLock, LockError> {
  let path = path(root);
  if let Some(folder) = path.parent() {
    std::fs::create_dir_all(folder).map_err(LockError::Io)?;
  }
  let file = OpenOptions::new().read(true).write(true).create(true).truncate(false).open(path).map_err(LockError::Io)?;
  let until = Instant::now() + wait;
  loop {
    match lock(&file) {
      Ok(()) => return Ok(PackLock { _file: file }),
      Err(TryLockError::WouldBlock) if Instant::now() < until => std::thread::sleep(RETRY),
      Err(TryLockError::WouldBlock) => return Err(LockError::Held),
      Err(TryLockError::Error(e)) => return Err(LockError::Io(e)),
    }
  }
}

#[cfg(test)]
mod tests {
  use super::super::testing::TempDir;
  use super::*;
  use std::io::{BufRead, BufReader};
  use std::process::{Command, Stdio};

  #[test]
  fn many_may_use_a_pack_and_only_one_change_it() {
    let root = TempDir::new("lock");
    let (a, b) = (to_use(&root.0).unwrap(), to_use(&root.0).unwrap());
    assert!(matches!(to_change_now(&root.0), Err(LockError::Held)));
    drop(a);
    assert!(matches!(to_change_now(&root.0), Err(LockError::Held)));
    drop(b);
    let changing = to_change_now(&root.0).unwrap();
    assert!(matches!(to_use(&root.0), Err(LockError::Held)));
    assert!(matches!(to_change(&root.0), Err(LockError::Held)));
    drop(changing);
    assert!(to_use(&root.0).is_ok());
  }

  #[test]
  fn each_pack_has_a_lock_of_its_own() {
    let root = TempDir::new("locks");
    let _speech = to_change_now(&root.0.join("speech-pack")).unwrap();
    assert!(to_change_now(&root.0.join("llm-pack")).is_ok());
  }

  #[test]
  fn a_lock_let_go_of_within_the_wait_is_taken() {
    let root = TempDir::new("lock-wait");
    let held = to_change_now(&root.0).unwrap();
    std::thread::spawn(move || {
      std::thread::sleep(Duration::from_millis(100));
      drop(held);
    });
    assert!(to_change(&root.0).is_ok());
  }

  const ROOT_ENV: &str = "DESCRIBE_TEST_LOCK_ROOT";
  const HOLDING: &str = "holding the lock";

  /// The other copy of the app in the test below, which starts this test in a process of its own.
  #[test]
  #[ignore = "run by another_process_holds_the_lock_until_it_ends"]
  fn hold_the_lock() {
    let Some(root) = std::env::var_os(ROOT_ENV) else { return };
    let _held = to_change_now(Path::new(&root)).unwrap();
    println!("{HOLDING}");
    std::thread::sleep(Duration::from_secs(30));
  }

  #[test]
  fn another_process_holds_the_lock_until_it_ends() {
    let root = TempDir::new("lock-process");
    let mut other = Command::new(std::env::current_exe().unwrap())
      .args(["--exact", "packs::lock::tests::hold_the_lock", "--ignored", "--nocapture"])
      .env(ROOT_ENV, &root.0)
      .stdout(Stdio::piped())
      .spawn()
      .unwrap();
    let mut lines = BufReader::new(other.stdout.take().unwrap()).lines().map_while(Result::ok);
    let holding = lines.any(|line| line.contains(HOLDING));
    let (using, changing) = (to_use(&root.0), to_change_now(&root.0));
    // Ended as Windows ends an app that crashes: it lets go of nothing itself.
    other.kill().unwrap();
    other.wait().unwrap();
    assert!(holding);
    assert!(matches!((using, changing), (Err(LockError::Held), Err(LockError::Held))));
    assert!(to_change(&root.0).is_ok());
  }
}
