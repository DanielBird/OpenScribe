//! The user's API keys (DECISIONS.md D67, Phase 43): a remembered one is an entry in Windows Credential Manager, and an
//! unticked one is kept here, in memory, until the app closes.
//!
//! `vault.rs` has the rules, `credentials.rs` the calls to Windows, and `Keys` runs the page's commands in the order
//! they came. A key is never logged and is never part of an error: `Secret` can't be printed.

pub mod commands;
pub mod credentials;
pub mod vault;

use serde::{Deserialize, Serialize};
use std::panic::{AssertUnwindSafe, catch_unwind};
use std::sync::mpsc;
use std::time::Duration;
use tauri::async_runtime;
use vault::Vault;

/// How long closing the window waits for the keys still being saved or deleted.
const CLOSING_WAIT: Duration = Duration::from_secs(2);

/// Whose key it is. The page can name nothing else, so it can't reach other programs' credentials (decision 5).
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, PartialOrd, Ord, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum Provider {
  Elevenlabs,
  Claude,
  Gemini,
  Foundry,
}

impl Provider {
  pub const ALL: [Provider; 4] = [Provider::Elevenlabs, Provider::Claude, Provider::Gemini, Provider::Foundry];

  /// The last part of the entry's name.
  fn id(self) -> &'static str {
    match self {
      Provider::Elevenlabs => "elevenlabs",
      Provider::Claude => "claude",
      Provider::Gemini => "gemini",
      Provider::Foundry => "foundry",
    }
  }

  /// The entry's comment, for someone who finds it in Credential Manager.
  fn comment(self) -> &'static str {
    match self {
      Provider::Elevenlabs => "DeScribe's API key for ElevenLabs",
      Provider::Claude => "DeScribe's API key for Claude",
      Provider::Gemini => "DeScribe's API key for Gemini",
      Provider::Foundry => "DeScribe's API key for Microsoft Foundry",
    }
  }
}

/// The entry's name in Credential Manager. Windows doesn't keep a package's entries apart, so a developer's builds,
/// which have no package identity, use names of their own (decision 4).
pub fn entry_name(packaged: bool, provider: Provider) -> String {
  let app = if packaged { "Dtype.DeScribe" } else { "Dtype.DeScribe.dev" };
  format!("{app}/{}", provider.id())
}

/// A key. It has no `Debug` or `Display`, and neither can anything that holds one, so it can't end up in a log.
#[derive(Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(transparent)]
pub struct Secret(String);

impl Secret {
  pub fn new(key: impl Into<String>) -> Self {
    Self(key.into())
  }

  /// The key itself, for `credentials.rs`.
  fn reveal(&self) -> &str {
    &self.0
  }
}

/// A Windows error code.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(transparent)]
pub struct WindowsError(pub u32);

impl WindowsError {
  /// `ERROR_NO_SUCH_LOGON_SESSION`: the session has no credential set. Taken to be an organisation's policy
  /// (decision 15).
  pub const NO_SUCH_LOGON_SESSION: Self = Self(1312);
  /// `ERROR_INVALID_DATA`: the entry isn't text, or isn't what was just saved.
  pub const INVALID_DATA: Self = Self(13);
  /// `ERROR_GEN_FAILURE`: anything without a code of its own.
  pub const GEN_FAILURE: Self = Self(31);
}

/// Where remembered keys are kept: Credential Manager, or a fake one in tests.
pub trait Credentials: Send {
  /// The entry's secret. `None` if there is no such entry, or its secret is empty.
  fn read(&self, entry: &str) -> Result<Option<Secret>, WindowsError>;
  /// Creates the entry, or replaces it.
  fn write(&self, entry: &str, comment: &str, secret: &Secret) -> Result<(), WindowsError>;
  /// Deletes the entry. One that isn't there is fine.
  fn delete(&self, entry: &str) -> Result<(), WindowsError>;
  /// Whether this session can keep entries on this computer. `None` if Windows didn't say.
  fn can_keep(&self) -> Option<bool>;
}

type Job = Box<dyn FnOnce(&mut Vault) + Send>;

/// What the commands share. One per app, managed by Tauri. One thread owns the keys and does what it is asked in the
/// order it was asked, so after F5 a load waits for what the old page was still saving (decision 9).
pub struct Keys {
  jobs: mpsc::Sender<Job>,
}

impl Keys {
  pub fn new(credentials: impl Credentials + 'static, packaged: bool) -> Self {
    let (jobs, queue) = mpsc::channel::<Job>();
    std::thread::spawn(move || {
      let mut vault = Vault::new(Box::new(credentials), packaged);
      for job in queue {
        // A job that panics fails its own command: its answer is dropped, unsent.
        let _ = catch_unwind(AssertUnwindSafe(|| job(&mut vault)));
      }
    });
    Self { jobs }
  }

  /// Queues `job`. The answer comes on the channel, which closes without one if the job panicked.
  pub fn ask<T: Send + 'static>(
    &self,
    job: impl FnOnce(&mut Vault) -> T + Send + 'static,
  ) -> async_runtime::Receiver<T> {
    let (done, answer) = async_runtime::channel(1);
    let _ = self.jobs.send(Box::new(move |vault| {
      let _ = done.try_send(job(vault));
    }));
    answer
  }

  /// The window is gone and the app is about to end: waits for what the page has asked for, up to `CLOSING_WAIT`.
  pub fn closing(&self) {
    self.wait_for_queue(CLOSING_WAIT);
  }

  /// Whether everything asked for before this was done within `wait`.
  fn wait_for_queue(&self, wait: Duration) -> bool {
    let (done, reached) = mpsc::channel();
    let _ = self.jobs.send(Box::new(move |_| {
      let _ = done.send(());
    }));
    reached.recv_timeout(wait).is_ok()
  }
}

/// A Credential Manager for tests. Clones share their entries.
#[cfg(test)]
pub mod testing {
  use super::{Credentials, Secret, WindowsError};
  use std::collections::HashMap;
  use std::sync::{Arc, Mutex, MutexGuard, mpsc};

  #[derive(Clone, Copy, PartialEq, Eq, Hash)]
  pub enum Call {
    Read,
    Write,
    Delete,
  }

  #[derive(Default)]
  struct State {
    entries: HashMap<String, Secret>,
    failures: HashMap<(Call, String), WindowsError>,
    can_keep: Option<bool>,
    garbled: bool,
    gate: Option<mpsc::Receiver<()>>,
  }

  #[derive(Clone, Default)]
  pub struct Fake(Arc<Mutex<State>>);

  impl Fake {
    fn state(&self) -> MutexGuard<'_, State> {
      self.0.lock().unwrap_or_else(|e| e.into_inner())
    }

    pub fn put(&self, entry: &str, key: &str) {
      self.state().entries.insert(entry.into(), Secret::new(key));
    }

    /// The entry's secret as text, which a test may print.
    pub fn get(&self, entry: &str) -> Option<String> {
      self.state().entries.get(entry).map(|secret| secret.reveal().to_owned())
    }

    /// Makes `call` fail for `entry`, until `works`.
    pub fn fails(&self, call: Call, entry: &str, code: WindowsError) {
      self.state().failures.insert((call, entry.into()), code);
    }

    pub fn works(&self) {
      self.state().failures.clear();
    }

    pub fn set_can_keep(&self, can_keep: Option<bool>) {
      self.state().can_keep = can_keep;
    }

    /// Entries are written as something else than was asked for.
    pub fn garble(&self) {
      self.state().garbled = true;
    }

    /// The next write waits until the sender sends, or is dropped.
    pub fn hold_next_write(&self) -> mpsc::Sender<()> {
      let (open, gate) = mpsc::channel();
      self.state().gate = Some(gate);
      open
    }

    fn check(&self, call: Call, entry: &str) -> Result<(), WindowsError> {
      self.state().failures.get(&(call, entry.to_owned())).map_or(Ok(()), |code| Err(*code))
    }
  }

  impl Credentials for Fake {
    fn read(&self, entry: &str) -> Result<Option<Secret>, WindowsError> {
      self.check(Call::Read, entry)?;
      Ok(self.state().entries.get(entry).cloned())
    }

    fn write(&self, entry: &str, _comment: &str, secret: &Secret) -> Result<(), WindowsError> {
      let gate = self.state().gate.take();
      if let Some(gate) = gate {
        let _ = gate.recv();
      }
      self.check(Call::Write, entry)?;
      let garbled = self.state().garbled;
      let written = if garbled { Secret::new("something else") } else { secret.clone() };
      self.state().entries.insert(entry.into(), written);
      Ok(())
    }

    fn delete(&self, entry: &str) -> Result<(), WindowsError> {
      self.check(Call::Delete, entry)?;
      self.state().entries.remove(entry);
      Ok(())
    }

    fn can_keep(&self) -> Option<bool> {
      self.state().can_keep
    }
  }
}

#[cfg(test)]
mod tests {
  use super::testing::Fake;
  use super::vault::LoadedKey;
  use super::*;

  const FOUNDRY: &str = "Dtype.DeScribe.dev/foundry";

  fn answer<T>(mut answer: async_runtime::Receiver<T>) -> Option<T> {
    async_runtime::block_on(answer.recv())
  }

  #[test]
  fn each_provider_has_one_entry_and_a_developers_builds_have_their_own() {
    let names = |packaged| Provider::ALL.map(|provider| entry_name(packaged, provider));
    assert_eq!(
      names(true),
      ["Dtype.DeScribe/elevenlabs", "Dtype.DeScribe/claude", "Dtype.DeScribe/gemini", "Dtype.DeScribe/foundry"]
    );
    assert_eq!(
      names(false),
      [
        "Dtype.DeScribe.dev/elevenlabs",
        "Dtype.DeScribe.dev/claude",
        "Dtype.DeScribe.dev/gemini",
        "Dtype.DeScribe.dev/foundry"
      ]
    );
  }

  #[test]
  fn the_page_can_name_only_the_four_providers() {
    for provider in Provider::ALL {
      assert_eq!(serde_json::to_value(provider).unwrap(), provider.id());
      assert_eq!(serde_json::from_value::<Provider>(provider.id().into()).unwrap(), provider);
    }
    for unknown in ["", "Foundry", "foundry/", "../foundry", "Dtype.DeScribe/foundry", "git:https://github.com"] {
      assert!(serde_json::from_value::<Provider>(unknown.into()).is_err(), "{unknown}");
    }
  }

  #[test]
  fn a_load_waits_for_a_save_that_came_first() {
    let store = Fake::default();
    store.put(FOUNDRY, "test-key-old");
    let keys = Keys::new(store.clone(), false);
    let open = store.hold_next_write();
    let saved = keys.ask(|vault| vault.save(Provider::Foundry, Secret::new("test-key-new"), true).is_ok());
    let mut loaded = keys.ask(|vault| vault.load());
    std::thread::sleep(Duration::from_millis(50));
    assert!(loaded.try_recv().is_err(), "the load didn't wait");
    open.send(()).unwrap();
    assert_eq!(answer(saved), Some(true));
    let expected = LoadedKey::Known { key: Secret::new("test-key-new"), remember: true, saved: true };
    assert!(answer(loaded).unwrap().keys[&Provider::Foundry] == expected);
  }

  #[test]
  fn closing_waits_for_a_save_but_not_for_ever() {
    let store = Fake::default();
    let keys = Keys::new(store.clone(), false);
    let open = store.hold_next_write();
    let _saved = keys.ask(|vault| vault.save(Provider::Foundry, Secret::new("test-key"), true).is_ok());
    assert!(!keys.wait_for_queue(Duration::from_millis(50)), "the save was still held");
    assert_eq!(store.get(FOUNDRY), None);
    std::thread::spawn(move || {
      std::thread::sleep(Duration::from_millis(50));
      drop(open);
    });
    keys.closing();
    assert_eq!(store.get(FOUNDRY).as_deref(), Some("test-key"));
  }

  #[test]
  fn a_job_that_panics_fails_alone() {
    let keys = Keys::new(Fake::default(), false);
    let failed: async_runtime::Receiver<()> = keys.ask(|_| panic!("expected by this test"));
    assert!(answer(failed).is_none());
    assert_eq!(answer(keys.ask(|_| 1)), Some(1));
  }
}
