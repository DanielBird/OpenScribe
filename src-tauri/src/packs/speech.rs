//! The speech pack (DECISIONS.md D50, D51): the model files this build transcribes with, listed in
//! `speech-pack/pack.json` and compiled into the exe. The root is `<app folder>/speech-pack/` (D54); a debug build can
//! point it elsewhere with `DESCRIBE_SPEECH_PACK_DIR`, and read a stand-in list from `DESCRIBE_SPEECH_PACK_TEST_LIST`.

use super::files;
use super::{Listed, ModelDef, Place};
use serde::{Deserialize, Serialize};
use std::path::{Path, PathBuf};
use std::sync::OnceLock;

pub use super::download::io_error;
pub use super::files::Unusable;
pub use super::{is_loopback_http, is_pinned};

const PACK_JSON: &str = include_str!("../../speech-pack/pack.json");

pub static SPEECH: Place = Place {
  kind: "speech",
  folder: "speech-pack",
  dir_env: "DESCRIBE_SPEECH_PACK_DIR",
  test_list_env: "DESCRIBE_SPEECH_PACK_TEST_LIST",
  margin: 100 * 1_000_000,
};

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum Role {
  Words,
  Speakers,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct PackDef {
  pub id: String,
  pub version: String,
  pub languages: Vec<String>,
  pub max_speakers: u32,
  pub models: Vec<ModelDef>,
}

impl PackDef {
  pub fn model(&self, role: Role) -> Option<&ModelDef> {
    self.models.iter().find(|m| m.role == Some(role))
  }

  /// What the page is told about the pack (`SpeechPackInfo` in `bridge.ts`).
  pub fn info(&self) -> SpeechPackInfo {
    SpeechPackInfo {
      id: self.id.clone(),
      version: self.version.clone(),
      languages: self.languages.clone(),
      max_speakers: self.max_speakers,
      download_bytes: self.download_bytes(),
    }
  }
}

impl Listed for PackDef {
  fn place(&self) -> &'static Place {
    &SPEECH
  }
  fn id(&self) -> &str {
    &self.id
  }
  fn version(&self) -> &str {
    &self.version
  }
  fn models(&self) -> &[ModelDef] {
    &self.models
  }
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SpeechPackInfo {
  pub id: String,
  pub version: String,
  pub languages: Vec<String>,
  pub max_speakers: u32,
  pub download_bytes: u64,
}

/// The list compiled into this build.
pub fn compiled() -> PackDef {
  serde_json::from_str(PACK_JSON).expect("speech-pack/pack.json is checked by cargo test")
}

/// The pack this build was made for, or in a debug build the test list `DESCRIBE_SPEECH_PACK_TEST_LIST` names.
pub fn definition() -> &'static PackDef {
  static DEF: OnceLock<PackDef> = OnceLock::new();
  DEF.get_or_init(|| super::test_list(&SPEECH).unwrap_or_else(compiled))
}

/// Whether the test list is in use, which lets the downloader use plain HTTP to 127.0.0.1 (debug builds only).
pub fn is_test_list() -> bool {
  cfg!(debug_assertions) && *definition() != compiled()
}

/// Where the speech pack is kept (`packs::root`).
pub fn root() -> Option<PathBuf> {
  super::root(&SPEECH)
}

/// The files of a pack that checked out.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct ReadyPack {
  pub dir: PathBuf,
  pub words: PathBuf,
  pub speakers: PathBuf,
}

pub type PackState = files::PackState<ReadyPack>;

/// Checks `<root>/<def.id>/` (`files::check`), and names the two models of a ready pack.
pub fn check(root: &Path, def: &PackDef) -> PackState {
  match files::check(root, def) {
    files::PackState::Ready(dir) => {
      let path_of = |role| def.model(role).map(|m| dir.join(&m.file));
      match (path_of(Role::Words), path_of(Role::Speakers)) {
        (Some(words), Some(speakers)) => PackState::Ready(ReadyPack { dir, words, speakers }),
        _ => PackState::Unusable(Unusable::Damaged),
      }
    }
    files::PackState::Missing => PackState::Missing,
    files::PackState::Unusable(why) => PackState::Unusable(why),
  }
}

/// **Remove** in Settings (`files::remove`).
pub fn remove(root: &Path, def: &PackDef) -> std::io::Result<()> {
  files::remove(root, def)
}

#[cfg(test)]
mod tests {
  use super::super::testing::*;
  use super::*;

  #[test]
  fn the_builds_pack_is_valid() {
    let def = &compiled();
    assert!(def.model(Role::Words).is_some() && def.model(Role::Speakers).is_some());
    assert_eq!(def.models.len(), 2);
    assert!(def.models.iter().all(|m| m.role.is_some()), "every speech model has a role");
    assert!(def.languages.contains(&"en".to_string()));
    assert_eq!(def.info().download_bytes, def.models.iter().map(|m| m.bytes).sum::<u64>());
  }

  #[test]
  fn a_valid_folder_is_ready_with_both_models() {
    let root = TempDir::new("speech-valid");
    let def = test_def("1.0.0");
    let dir = install(&root.0, &def);
    assert_eq!(
      check(&root.0, &def),
      PackState::Ready(ReadyPack { dir: dir.clone(), words: dir.join("words.gguf"), speakers: dir.join("speakers.gguf") })
    );
  }

  #[test]
  fn a_list_without_one_of_the_roles_is_damaged() {
    let root = TempDir::new("speech-no-role");
    let mut def = test_def("1.0.0");
    install(&root.0, &def);
    def.models[1].role = None;
    assert_eq!(check(&root.0, &def), PackState::Unusable(Unusable::Damaged));
  }
}
