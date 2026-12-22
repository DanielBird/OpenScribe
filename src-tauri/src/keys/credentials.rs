//! Windows Credential Manager (DECISIONS.md D67). An entry is a generic credential on this computer only, which doesn't
//! roam. Its secret is UTF-16LE text without an end mark, as `cmdkey` saves it, so the user can edit it in Windows.

#[cfg(not(windows))]
pub use other::{CredentialManager, is_packaged};
#[cfg(windows)]
pub use win::{CredentialManager, is_packaged};

#[cfg(windows)]
mod win {
  use super::super::{Credentials, Secret, WindowsError};
  use windows::Win32::Foundation::{APPMODEL_ERROR_NO_PACKAGE, ERROR_NOT_FOUND, WIN32_ERROR};
  use windows::Win32::Security::Credentials::{
    CRED_PERSIST_LOCAL_MACHINE, CRED_TYPE_GENERIC, CRED_TYPE_MAXIMUM, CREDENTIALW, CredDeleteW, CredFree,
    CredGetSessionTypes, CredReadW, CredWriteW,
  };
  use windows::Win32::Storage::Packaging::Appx::GetCurrentPackageFullName;
  use windows::core::{Error, HSTRING, PWSTR};

  const NOT_FOUND: WindowsError = WindowsError(ERROR_NOT_FOUND.0);

  impl From<Error> for WindowsError {
    fn from(error: Error) -> Self {
      WIN32_ERROR::from_error(&error).map_or(WindowsError::GEN_FAILURE, |code| WindowsError(code.0))
    }
  }

  /// Whether the app was installed as a package. Only Windows' own "no package" counts as no: another failure must not
  /// send the installed app to a developer's entries, where its keys would seem to be gone.
  pub fn is_packaged() -> bool {
    let mut length = 0;
    // SAFETY: without a buffer it only says how long the name is.
    unsafe { GetCurrentPackageFullName(&mut length, None) != APPMODEL_ERROR_NO_PACKAGE }
  }

  /// What `CredReadW` returned, freed when this is dropped.
  struct Read(*mut CREDENTIALW);

  impl Read {
    fn secret(&self) -> Result<Option<Secret>, WindowsError> {
      // SAFETY: CredReadW succeeded, so this points to a credential until `drop`.
      let credential = unsafe { &*self.0 };
      if credential.CredentialBlob.is_null() || credential.CredentialBlobSize == 0 {
        return Ok(None);
      }
      // SAFETY: the credential's own pointer and size, not null, and valid until `drop`.
      let bytes =
        unsafe { std::slice::from_raw_parts(credential.CredentialBlob, credential.CredentialBlobSize as usize) };
      decode(bytes).map(Some)
    }
  }

  impl Drop for Read {
    fn drop(&mut self) {
      // SAFETY: CredReadW allocated it, and nothing borrowed from it outlives `self`.
      unsafe { CredFree(self.0 as *const _) };
    }
  }

  fn encode(secret: &Secret) -> Vec<u8> {
    secret.reveal().encode_utf16().flat_map(u16::to_le_bytes).collect()
  }

  fn decode(bytes: &[u8]) -> Result<Secret, WindowsError> {
    let (units, rest) = bytes.as_chunks::<2>();
    if !rest.is_empty() {
      return Err(WindowsError::INVALID_DATA);
    }
    let units: Vec<u16> = units.iter().map(|unit| u16::from_le_bytes(*unit)).collect();
    String::from_utf16(&units).map(Secret::new).map_err(|_| WindowsError::INVALID_DATA)
  }

  fn write_bytes(entry: &str, comment: &str, secret: &mut [u8]) -> Result<(), WindowsError> {
    let (entry, comment) = (HSTRING::from(entry), HSTRING::from(comment));
    let credential = CREDENTIALW {
      Type: CRED_TYPE_GENERIC,
      TargetName: PWSTR(entry.as_ptr() as *mut _),
      Comment: PWSTR(comment.as_ptr() as *mut _),
      CredentialBlobSize: secret.len() as u32,
      CredentialBlob: secret.as_mut_ptr(),
      Persist: CRED_PERSIST_LOCAL_MACHINE,
      ..Default::default()
    };
    // SAFETY: every pointer is valid during the call, which only reads through them.
    unsafe { CredWriteW(&credential, 0) }.map_err(Into::into)
  }

  pub struct CredentialManager;

  impl Credentials for CredentialManager {
    fn read(&self, entry: &str) -> Result<Option<Secret>, WindowsError> {
      let mut credential = std::ptr::null_mut();
      // SAFETY: the name and the pointer to fill are valid during the call.
      let found = unsafe { CredReadW(&HSTRING::from(entry), CRED_TYPE_GENERIC, None, &mut credential) };
      match found.map_err(WindowsError::from) {
        Ok(()) => Read(credential).secret(),
        Err(NOT_FOUND) => Ok(None),
        Err(code) => Err(code),
      }
    }

    fn write(&self, entry: &str, comment: &str, secret: &Secret) -> Result<(), WindowsError> {
      write_bytes(entry, comment, &mut encode(secret))
    }

    fn delete(&self, entry: &str) -> Result<(), WindowsError> {
      // SAFETY: the name is valid during the call.
      let deleted = unsafe { CredDeleteW(&HSTRING::from(entry), CRED_TYPE_GENERIC, None) };
      match deleted.map_err(WindowsError::from) {
        Err(NOT_FOUND) => Ok(()),
        result => result,
      }
    }

    fn can_keep(&self) -> Option<bool> {
      let mut longest = [0u32; CRED_TYPE_MAXIMUM.0 as usize];
      // SAFETY: Windows fills at most as many slots as the array has.
      unsafe { CredGetSessionTypes(&mut longest) }.ok()?;
      Some(longest[CRED_TYPE_GENERIC.0 as usize] >= CRED_PERSIST_LOCAL_MACHINE.0)
    }
  }

  /// The real Credential Manager, under names no DeScribe uses.
  #[cfg(test)]
  mod tests {
    use super::*;
    use crate::keys::Provider;
    use crate::keys::vault::{LoadedKey, Vault};
    use crate::shared::recording::new_token;

    const COMMENT: &str = "DeScribe's tests. Safe to delete.";

    /// An entry that is deleted however the test ends.
    struct Scratch(String);

    impl Scratch {
      fn new() -> Self {
        Self(format!("Dtype.DeScribe.test/{}", new_token()))
      }

      fn read(&self) -> Result<Option<String>, WindowsError> {
        Ok(CredentialManager.read(&self.0)?.map(|secret| secret.reveal().to_owned()))
      }

      fn write(&self, key: &str) -> Result<(), WindowsError> {
        CredentialManager.write(&self.0, COMMENT, &Secret::new(key))
      }
    }

    impl Drop for Scratch {
      fn drop(&mut self) {
        let _ = CredentialManager.delete(&self.0);
      }
    }

    #[test]
    fn an_entry_is_written_read_replaced_and_deleted() {
      let entry = Scratch::new();
      assert_eq!(entry.read(), Ok(None));
      for key in ["test-key-1", "test-key-2", "test-key-æøå-鍵-🔑"] {
        entry.write(key).unwrap();
        assert_eq!(entry.read(), Ok(Some(key.into())));
      }
      assert_eq!(CredentialManager.delete(&entry.0), Ok(()));
      assert_eq!(entry.read(), Ok(None));
      assert_eq!(CredentialManager.delete(&entry.0), Ok(()), "one that isn't there is fine");
    }

    #[test]
    fn a_key_that_is_too_long_fails_and_leaves_what_was_there() {
      let entry = Scratch::new();
      let longest = "k".repeat(1280);
      entry.write(&longest).unwrap();
      assert!(entry.write(&"x".repeat(1281)).is_err());
      assert_eq!(entry.read(), Ok(Some(longest)));
    }

    #[test]
    fn a_secret_that_isnt_text_is_an_error_and_an_empty_one_is_none() {
      let entry = Scratch::new();
      let lone_surrogate = 0xD800u16.to_le_bytes();
      for bytes in [&mut [b'k', 0, b'e'][..], &mut lone_surrogate.clone()[..]] {
        write_bytes(&entry.0, COMMENT, bytes).unwrap();
        assert_eq!(entry.read(), Err(WindowsError::INVALID_DATA));
      }
      write_bytes(&entry.0, COMMENT, &mut []).unwrap();
      assert_eq!(entry.read(), Ok(None));
    }

    /// The real Credential Manager, with every entry under a scratch name, so a whole `Vault` can run on it without
    /// touching the keys of a DeScribe on this computer.
    #[derive(Clone)]
    struct Under(String);

    impl Under {
      fn name(&self, entry: &str) -> String {
        format!("{}/{entry}", self.0)
      }
    }

    impl Credentials for Under {
      fn read(&self, entry: &str) -> Result<Option<Secret>, WindowsError> {
        CredentialManager.read(&self.name(entry))
      }
      fn write(&self, entry: &str, comment: &str, secret: &Secret) -> Result<(), WindowsError> {
        CredentialManager.write(&self.name(entry), comment, secret)
      }
      fn delete(&self, entry: &str) -> Result<(), WindowsError> {
        CredentialManager.delete(&self.name(entry))
      }
      fn can_keep(&self) -> Option<bool> {
        CredentialManager.can_keep()
      }
    }

    #[test]
    fn only_a_ticked_key_is_in_windows_after_a_restart() {
      let windows = Under(format!("Dtype.DeScribe.test/{}", new_token()));
      let entry = Scratch(windows.name("Dtype.DeScribe/foundry"));
      // A new vault has nothing in memory, as when the app starts.
      let start = || Vault::new(Box::new(windows.clone()), true);
      let foundry = |vault: &Vault| vault.load().keys.remove(&Provider::Foundry).unwrap();
      let known = |remember| LoadedKey::Known { key: Secret::new("test-key"), remember, saved: true };

      let mut app = start();
      app.save(Provider::Foundry, Secret::new("test-key"), false).unwrap();
      assert_eq!(entry.read(), Ok(None), "unticked: Windows never gets it");
      assert!(foundry(&app) == known(false), "it works until the app closes");
      assert!(foundry(&start()) == LoadedKey::None, "and is gone after that");

      app.save(Provider::Foundry, Secret::new("test-key"), true).unwrap();
      assert_eq!(entry.read(), Ok(Some("test-key".into())), "ticked: Windows has it");
      assert!(foundry(&start()) == known(true), "and the next start finds it");
    }

    #[test]
    fn the_tests_have_no_package_identity() {
      assert!(!is_packaged());
    }
  }
}

#[cfg(not(windows))]
mod other {
  use super::super::{Credentials, Secret, WindowsError};

  /// `ERROR_NOT_SUPPORTED`
  const NOT_SUPPORTED: WindowsError = WindowsError(50);

  pub fn is_packaged() -> bool {
    false
  }

  pub struct CredentialManager;

  impl Credentials for CredentialManager {
    fn read(&self, _entry: &str) -> Result<Option<Secret>, WindowsError> {
      Err(NOT_SUPPORTED)
    }

    fn write(&self, _entry: &str, _comment: &str, _secret: &Secret) -> Result<(), WindowsError> {
      Err(NOT_SUPPORTED)
    }

    fn delete(&self, _entry: &str) -> Result<(), WindowsError> {
      Err(NOT_SUPPORTED)
    }

    fn can_keep(&self) -> Option<bool> {
      None
    }
  }
}
