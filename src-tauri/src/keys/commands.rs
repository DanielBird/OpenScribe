//! The commands the page may call for the API keys (Phase 43). None takes an entry's name, only one of the four
//! providers: any other name is refused before the command runs.
//!
//! Each queues its job before it waits for anything, so they are done in the order they came (`Keys`).

use super::vault::{KeyError, KeyErrorKind, LoadedKeys};
use super::{Keys, Provider, Secret, WindowsError};
use std::sync::Arc;
use tauri::State;

/// Every command, for `build.rs` and the invoke handler in `lib.rs`. Keep the three lists in step.
pub const COMMANDS: &[&str] = &["keys_load", "keys_save", "keys_forget"];

/// Every provider's key, and whether the user's organisation blocks Credential Manager. Fails only if the app itself
/// did: an entry that can't be read is part of the answer.
#[tauri::command]
pub async fn keys_load(keys: State<'_, Arc<Keys>>) -> Result<LoadedKeys, &'static str> {
  keys.ask(|vault| vault.load()).recv().await.ok_or("the keys couldn't be read")
}

/// Keeps `provider`'s key: in Credential Manager if `remember`, and otherwise in memory until the app closes.
#[tauri::command]
pub async fn keys_save(
  provider: Provider,
  key: Secret,
  remember: bool,
  keys: State<'_, Arc<Keys>>,
) -> Result<(), KeyError> {
  let saved = keys.ask(move |vault| vault.save(provider, key, remember)).recv().await;
  saved.unwrap_or(Err(KeyError::new(KeyErrorKind::Save, WindowsError::GEN_FAILURE)))
}

/// Deletes `provider`'s key from both. One that isn't there is fine.
#[tauri::command]
pub async fn keys_forget(provider: Provider, keys: State<'_, Arc<Keys>>) -> Result<(), KeyError> {
  let forgotten = keys.ask(move |vault| vault.forget(provider)).recv().await;
  forgotten.unwrap_or(Err(KeyError::new(KeyErrorKind::Forget, WindowsError::GEN_FAILURE)))
}

#[cfg(test)]
mod tests {
  use super::*;

  /// That the capability grants nothing else is checked in `foundry/commands.rs`.
  #[test]
  fn the_command_lists_match() {
    let build = include_str!("../../build.rs");
    let lib = include_str!("../lib.rs");
    for command in COMMANDS {
      assert!(build.contains(&format!("\"{command}\"")), "build.rs doesn't list {command}");
      assert!(lib.contains(&format!("keys::commands::{command},")), "lib.rs doesn't register {command}");
    }
  }
}
