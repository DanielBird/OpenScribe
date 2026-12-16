//! The rules for the API keys, without Tauri or Windows: which key is in memory, which is in Credential Manager, and what
//! the page is told (Phase 43's decisions 7, 8 and 15, and its *Contracts*).

use super::{Credentials, Provider, Secret, WindowsError, entry_name};
use serde::Serialize;
use std::collections::{BTreeMap, HashMap};

/// `keys_load`'s reply.
#[derive(Serialize)]
pub struct LoadedKeys {
  /// The user's organisation blocks Credential Manager.
  pub blocked: bool,
  /// All four providers.
  pub keys: BTreeMap<Provider, LoadedKey>,
}

#[derive(PartialEq, Eq, Serialize)]
#[serde(tag = "state", rename_all = "lowercase")]
pub enum LoadedKey {
  None,
  /// `remember` is what the user asked for. `saved` is whether Credential Manager agrees: an entry with this key if
  /// `remember`, none if not.
  Known { key: Secret, remember: bool, saved: bool },
  /// There may be a key, but Windows couldn't read it. Never taken for `None`.
  Unread { code: WindowsError },
  /// The user forgot the key, but Windows couldn't delete its entry, which is still there.
  Undeleted { code: WindowsError },
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "lowercase")]
pub enum KeyErrorKind {
  /// The key couldn't be saved. It stays in memory.
  Save,
  /// The entry couldn't be deleted.
  Forget,
  /// The user's organisation blocks Credential Manager. The key stays in memory until the page has stored it itself and
  /// forgets it here.
  Blocked,
}

/// Why `keys_save` or `keys_forget` failed. The code is 0 if `CredGetSessionTypes` gave the answer.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
pub struct KeyError {
  pub kind: KeyErrorKind,
  pub code: WindowsError,
}

impl KeyError {
  pub fn new(kind: KeyErrorKind, code: WindowsError) -> Self {
    Self { kind, code }
  }
}

/// What is in memory for a provider. It is newer than the entry, so it wins.
enum Held {
  /// An unticked key, or one that couldn't be saved.
  Key { key: Secret, remember: bool },
  /// The user forgot the key, but its entry couldn't be deleted. Without this, F5 would bring the key back.
  Forgotten { code: WindowsError },
}

pub struct Vault {
  credentials: Box<dyn Credentials>,
  /// Whether the app has package identity, for the entries' names.
  packaged: bool,
  memory: HashMap<Provider, Held>,
}

impl Vault {
  pub fn new(credentials: Box<dyn Credentials>, packaged: bool) -> Self {
    Self { credentials, packaged, memory: HashMap::new() }
  }

  /// Every key. One that can't be read is that provider's alone.
  pub fn load(&self) -> LoadedKeys {
    let mut blocked = self.credentials.can_keep() == Some(false);
    let mut keys = BTreeMap::new();
    for provider in Provider::ALL {
      let entry = self.credentials.read(&self.entry(provider));
      blocked |= matches!(entry, Err(WindowsError::NO_SUCH_LOGON_SESSION));
      keys.insert(provider, self.loaded(provider, entry));
    }
    LoadedKeys { blocked, keys }
  }

  /// What is in memory wins over the entry.
  fn loaded(&self, provider: Provider, entry: Result<Option<Secret>, WindowsError>) -> LoadedKey {
    match (self.memory.get(&provider), entry) {
      (Some(Held::Key { key, remember }), entry) => {
        let wanted = remember.then_some(key);
        let saved = entry.is_ok_and(|entry| entry.as_ref() == wanted);
        LoadedKey::Known { key: key.clone(), remember: *remember, saved }
      }
      // Also when a forgotten key's entry has gone since, such as in Windows' own window.
      (_, Ok(None)) => LoadedKey::None,
      (Some(Held::Forgotten { code }), _) => LoadedKey::Undeleted { code: *code },
      (None, Ok(Some(key))) => LoadedKey::Known { key, remember: true, saved: true },
      (None, Err(code)) => LoadedKey::Unread { code },
    }
  }

  /// Keeps the key in memory first, so a failure never loses it. Then saves it, or deletes its entry if the user doesn't
  /// want it remembered. Only a key that was saved leaves memory. Where Credential Manager is blocked the page stores it
  /// and then calls `forget`, so F5 in between doesn't lose it.
  pub fn save(&mut self, provider: Provider, key: Secret, remember: bool) -> Result<(), KeyError> {
    self.memory.insert(provider, Held::Key { key: key.clone(), remember });
    if !remember {
      return self.delete(provider);
    }
    let result = if self.credentials.can_keep() == Some(false) {
      Err(KeyError::new(KeyErrorKind::Blocked, WindowsError(0)))
    } else {
      self.write(provider, &key).map_err(|code| match code {
        WindowsError::NO_SUCH_LOGON_SESSION => KeyError::new(KeyErrorKind::Blocked, code),
        _ => KeyError::new(KeyErrorKind::Save, code),
      })
    };
    if result.is_ok() {
      self.memory.remove(&provider);
    }
    result
  }

  /// Deletes the key from memory and its entry. If the entry can't be deleted, that is remembered for `load`.
  pub fn forget(&mut self, provider: Provider) -> Result<(), KeyError> {
    self.memory.remove(&provider);
    let result = self.delete(provider);
    if let Err(KeyError { code, .. }) = result {
      self.memory.insert(provider, Held::Forgotten { code });
    }
    result
  }

  /// Writes the entry, and reads it back to see that it's there. One that holds something else is deleted: the next
  /// start would take it for the user's key, and the page would delete the old copy it was moving (decision 11).
  fn write(&self, provider: Provider, key: &Secret) -> Result<(), WindowsError> {
    let entry = self.entry(provider);
    self.credentials.write(&entry, provider.comment(), key)?;
    match self.credentials.read(&entry)? {
      Some(written) if written == *key => Ok(()),
      _ => {
        // The save has failed whatever this gives.
        let _ = self.credentials.delete(&entry);
        Err(WindowsError::INVALID_DATA)
      }
    }
  }

  /// Deletes the entry. Where Credential Manager is blocked a refusal is no error: the user can do nothing about it.
  fn delete(&self, provider: Provider) -> Result<(), KeyError> {
    match self.credentials.delete(&self.entry(provider)) {
      Err(code) if code != WindowsError::NO_SUCH_LOGON_SESSION && self.credentials.can_keep() != Some(false) => {
        Err(KeyError::new(KeyErrorKind::Forget, code))
      }
      _ => Ok(()),
    }
  }

  fn entry(&self, provider: Provider) -> String {
    entry_name(self.packaged, provider)
  }
}

#[cfg(test)]
mod tests {
  use super::super::testing::{Call, Fake};
  use super::*;
  use serde_json::{Value, json};

  const FOUNDRY: &str = "Dtype.DeScribe/foundry";
  const CLAUDE: &str = "Dtype.DeScribe/claude";
  const ACCESS_DENIED: WindowsError = WindowsError(5);

  fn vault(store: &Fake) -> Vault {
    Vault::new(Box::new(store.clone()), true)
  }

  fn key(text: &str) -> Secret {
    Secret::new(text)
  }

  fn loaded(vault: &Vault) -> Value {
    serde_json::to_value(vault.load()).unwrap()
  }

  fn foundry(vault: &Vault) -> Value {
    loaded(vault)["keys"]["foundry"].clone()
  }

  fn known(key: &str, remember: bool, saved: bool) -> Value {
    json!({ "state": "known", "key": key, "remember": remember, "saved": saved })
  }

  fn none() -> Value {
    json!({ "state": "none" })
  }

  fn error(kind: KeyErrorKind, code: WindowsError) -> Result<(), KeyError> {
    Err(KeyError { kind, code })
  }

  #[test]
  fn the_page_gets_the_shapes_it_reads() {
    let store = Fake::default();
    store.put(CLAUDE, "test-key-c");
    store.fails(Call::Read, "Dtype.DeScribe/gemini", WindowsError::INVALID_DATA);
    let mut vault = vault(&store);
    vault.save(Provider::Foundry, key("test-key-f"), false).unwrap();
    assert_eq!(
      loaded(&vault),
      json!({
        "blocked": false,
        "keys": {
          "elevenlabs": { "state": "none" },
          "claude": { "state": "known", "key": "test-key-c", "remember": true, "saved": true },
          "gemini": { "state": "unread", "code": 13 },
          "foundry": { "state": "known", "key": "test-key-f", "remember": false, "saved": true },
        }
      })
    );
    store.put(CLAUDE, "test-key-c");
    store.fails(Call::Delete, CLAUDE, ACCESS_DENIED);
    vault.forget(Provider::Claude).unwrap_err();
    assert_eq!(loaded(&vault)["keys"]["claude"], json!({ "state": "undeleted", "code": 5 }));
    let shape = |kind| serde_json::to_value(KeyError::new(kind, ACCESS_DENIED)).unwrap();
    assert_eq!(shape(KeyErrorKind::Save), json!({ "kind": "save", "code": 5 }));
    assert_eq!(shape(KeyErrorKind::Forget), json!({ "kind": "forget", "code": 5 }));
    assert_eq!(shape(KeyErrorKind::Blocked), json!({ "kind": "blocked", "code": 5 }));
  }

  #[test]
  fn a_remembered_key_is_in_credential_manager_and_not_in_memory() {
    let store = Fake::default();
    let mut first = vault(&store);
    first.save(Provider::Foundry, key("test-key-1"), true).unwrap();
    first.save(Provider::Foundry, key("test-key-2"), true).unwrap();
    assert_eq!(store.get(FOUNDRY).as_deref(), Some("test-key-2"));
    assert!(first.memory.is_empty());
    assert_eq!(foundry(&vault(&store)), known("test-key-2", true, true), "after a restart");
  }

  #[test]
  fn an_unticked_key_is_only_in_memory() {
    let store = Fake::default();
    store.put(FOUNDRY, "test-key");
    store.put(CLAUDE, "test-key-c");
    let mut first = vault(&store);
    first.save(Provider::Foundry, key("test-key"), false).unwrap();
    assert_eq!(store.get(FOUNDRY), None);
    assert_eq!(foundry(&first), known("test-key", false, true), "after F5");
    assert_eq!(foundry(&vault(&store)), none(), "after a restart");
    assert!(store.get(CLAUDE).is_some(), "another provider's key is left alone");
  }

  #[test]
  fn a_save_that_fails_keeps_the_key_and_the_choice_until_it_works() {
    let store = Fake::default();
    store.put(FOUNDRY, "test-key-old");
    store.fails(Call::Write, FOUNDRY, ACCESS_DENIED);
    let mut vault = vault(&store);
    let result = vault.save(Provider::Foundry, key("test-key-new"), true);
    assert_eq!(result, error(KeyErrorKind::Save, ACCESS_DENIED));
    assert_eq!(foundry(&vault), known("test-key-new", true, false));
    store.works();
    vault.save(Provider::Foundry, key("test-key-new"), true).unwrap();
    assert_eq!(foundry(&vault), known("test-key-new", true, true));
    assert!(vault.memory.is_empty());
  }

  #[test]
  fn a_key_that_reads_back_differently_isnt_saved() {
    let store = Fake::default();
    store.garble();
    let mut first = vault(&store);
    let result = first.save(Provider::Foundry, key("test-key"), true);
    assert_eq!(result, error(KeyErrorKind::Save, WindowsError::INVALID_DATA));
    assert_eq!(foundry(&first), known("test-key", true, false));
    assert_eq!(foundry(&vault(&store)), none(), "a restart doesn't take what was written for the key");
  }

  #[test]
  fn an_entry_that_cant_be_deleted_is_reported_and_tried_again() {
    let store = Fake::default();
    store.put(FOUNDRY, "test-key");
    store.fails(Call::Delete, FOUNDRY, ACCESS_DENIED);
    let mut vault = vault(&store);
    let failed = error(KeyErrorKind::Forget, ACCESS_DENIED);
    assert_eq!(vault.save(Provider::Foundry, key("test-key"), false), failed);
    assert_eq!(foundry(&vault), known("test-key", false, false), "unticked, but the entry is still there");
    assert_eq!(vault.forget(Provider::Foundry), failed);
    store.works();
    assert_eq!(vault.forget(Provider::Foundry), Ok(()));
    assert_eq!(vault.forget(Provider::Foundry), Ok(()), "one that is gone is fine");
    assert_eq!(foundry(&vault), none());
    assert!(vault.memory.is_empty());
  }

  #[test]
  fn a_forgotten_key_that_cant_be_deleted_doesnt_come_back_after_f5() {
    let store = Fake::default();
    store.put(FOUNDRY, "test-key");
    store.fails(Call::Delete, FOUNDRY, ACCESS_DENIED);
    let mut vault = vault(&store);
    let undeleted = json!({ "state": "undeleted", "code": 5 });
    vault.forget(Provider::Foundry).unwrap_err();
    assert_eq!(foundry(&vault), undeleted);
    store.fails(Call::Read, FOUNDRY, ACCESS_DENIED);
    assert_eq!(foundry(&vault), undeleted, "also if it can't be read");
    store.works();
    assert_eq!(foundry(&vault), undeleted, "loading deletes nothing");
    assert!(store.get(FOUNDRY).is_some());
    store.delete(FOUNDRY).unwrap();
    assert_eq!(foundry(&vault), none(), "the user deleted it in Windows");
    vault.save(Provider::Foundry, key("test-key-new"), true).unwrap();
    assert_eq!(foundry(&vault), known("test-key-new", true, true), "a new key replaces it");
  }

  #[test]
  fn an_unread_entry_stays_until_the_user_replaces_or_forgets_it() {
    let store = Fake::default();
    store.put(FOUNDRY, "test-key");
    store.fails(Call::Read, FOUNDRY, ACCESS_DENIED);
    let mut vault = vault(&store);
    assert_eq!(foundry(&vault), json!({ "state": "unread", "code": 5 }));
    assert!(store.get(FOUNDRY).is_some(), "loading deletes nothing");
    vault.forget(Provider::Foundry).unwrap();
    assert_eq!(store.get(FOUNDRY), None);
  }

  #[test]
  fn blocked_is_either_sign() {
    let store = Fake::default();
    assert_eq!(loaded(&vault(&store))["blocked"], false, "Windows didn't say");
    store.set_can_keep(Some(true));
    assert_eq!(loaded(&vault(&store))["blocked"], false);
    store.set_can_keep(Some(false));
    assert_eq!(loaded(&vault(&store))["blocked"], true);
    store.set_can_keep(Some(true));
    store.fails(Call::Read, CLAUDE, WindowsError::NO_SUCH_LOGON_SESSION);
    assert_eq!(loaded(&vault(&store))["blocked"], true);
    store.fails(Call::Read, CLAUDE, ACCESS_DENIED);
    assert_eq!(loaded(&vault(&store))["blocked"], false, "any other failure is decision 10's");
  }

  #[test]
  fn where_its_blocked_a_remembered_key_is_kept_until_the_page_has_stored_it() {
    let blocked = |store: &Fake, code| {
      let mut vault = vault(store);
      vault.save(Provider::Foundry, key("test-key-old"), false).unwrap();
      let result = vault.save(Provider::Foundry, key("test-key"), true);
      assert_eq!(result, error(KeyErrorKind::Blocked, code));
      assert_eq!(foundry(&vault), known("test-key", true, false), "F5 before the page stored it");
      assert_eq!(vault.forget(Provider::Foundry), Ok(()));
      assert!(vault.memory.is_empty(), "nor is an older one left");
    };
    let store = Fake::default();
    store.set_can_keep(Some(false));
    blocked(&store, WindowsError(0));
    assert_eq!(store.get(FOUNDRY), None, "nothing was written");
    for call in [Call::Write, Call::Read] {
      let store = Fake::default();
      store.fails(call, FOUNDRY, WindowsError::NO_SUCH_LOGON_SESSION);
      blocked(&store, WindowsError::NO_SUCH_LOGON_SESSION);
    }
  }

  #[test]
  fn where_its_blocked_an_entry_is_deleted_if_windows_allows_it() {
    let unticked_and_forgotten = |store: &Fake| {
      store.put(FOUNDRY, "test-key");
      store.put(CLAUDE, "test-key-c");
      let mut vault = vault(store);
      assert_eq!(vault.save(Provider::Foundry, key("test-key"), false), Ok(()));
      assert_eq!(vault.forget(Provider::Claude), Ok(()));
      assert_eq!(vault.memory.len(), 1, "the unticked key is kept");
      (store.get(FOUNDRY).is_some(), store.get(CLAUDE).is_some())
    };
    let store = Fake::default();
    store.set_can_keep(Some(false));
    assert_eq!(unticked_and_forgotten(&store), (false, false));
    for code in [ACCESS_DENIED, WindowsError::NO_SUCH_LOGON_SESSION] {
      store.fails(Call::Delete, FOUNDRY, code);
      store.fails(Call::Delete, CLAUDE, code);
      assert_eq!(unticked_and_forgotten(&store), (true, true), "a refusal is no error");
    }
    store.set_can_keep(None);
    assert_eq!(unticked_and_forgotten(&store), (true, true), "1312 alone says it's blocked");
  }
}
