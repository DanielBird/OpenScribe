//! The model packs the desktop app downloads when the user asks (DECISIONS.md D50, D51, D54; Phase 40, Task 3): the
//! speech models (`speech.rs`) and Gemma (`llm.rs`). Each pack's list is a `pack.json` compiled into the exe. Both
//! share the check of a folder (`files.rs`), the download (`download.rs`), the place a download or removal holds
//! (`place.rs`), what their commands do (`lifecycle.rs`) and the lock that keeps two open copies of the app apart
//! (`lock.rs`).
//!
//! Each pack has its own root (`Place`): `<app folder>/speech-pack/` and `<app folder>/llm-pack/`. A folder
//! `<root>/<pack id>/` holds a pack's files and `receipt.json`, which names the pack's kind. A pack cleans up only
//! the folders under its own root whose receipt is of its own kind, so neither pack can remove the other's files.

pub mod download;
#[cfg(all(test, windows))]
mod download_tests;
pub mod files;
pub mod lifecycle;
pub mod llm;
pub mod lock;
pub mod place;
pub mod speech;

use crate::app_folder;
use serde::de::DeserializeOwned;
use serde::{Deserialize, Serialize};
use std::path::{Component, Path, PathBuf};

pub use speech::Role;

/// Why a pack can't be used, as the page is told it: its files, or the processor.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "lowercase")]
pub enum UnusableReason {
  Damaged,
  Outdated,
  Cpu,
}

/// A download's progress: bytes of the whole download (every file), a few times a second at most. `checkedBytes` is
/// there only while a file that has arrived is hashed.
#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DownloadProgress {
  pub received_bytes: u64,
  pub total_bytes: u64,
  #[serde(skip_serializing_if = "Option::is_none")]
  pub checked_bytes: Option<u64>,
}

impl From<download::Report> for DownloadProgress {
  fn from(r: download::Report) -> Self {
    Self { received_bytes: r.received, total_bytes: r.total, checked_bytes: r.checked }
  }
}

/// Where a pack lives, and what it calls itself.
#[derive(Debug, PartialEq, Eq)]
pub struct Place {
  /// Written in each receipt. A receipt without one is the speech pack's (Phase 35 wrote none).
  pub kind: &'static str,
  /// The root's name under the app's folder.
  pub folder: &'static str,
  /// A debug build's root instead of the app's folder.
  pub dir_env: &'static str,
  /// A debug build's list instead of the compiled one, for a stand-in server.
  pub test_list_env: &'static str,
  /// Free space wanted beyond what the files still need.
  pub margin: u64,
}

impl Place {
  /// What a detail says in place of the root's path.
  pub fn stand_in(&self) -> String {
    format!("<{}>", self.folder)
  }
}

/// One file a pack lists.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct ModelDef {
  /// What the speech engine uses the file for. Gemma's single file has none.
  #[serde(default, skip_serializing_if = "Option::is_none")]
  pub role: Option<Role>,
  pub file: String,
  pub bytes: u64,
  pub sha256: String,
  pub url: String,
  pub name: String,
  pub card: String,
  pub licence: String,
  pub copyright: String,
  /// `None` for the publisher's own file; otherwise what was done to it.
  pub changes: Option<String>,
}

/// What the shared check and download need of a pack's list.
pub trait Listed {
  fn place(&self) -> &'static Place;
  fn id(&self) -> &str;
  fn version(&self) -> &str;
  fn models(&self) -> &[ModelDef];

  /// Bytes of every file, as the download's progress counts them.
  fn download_bytes(&self) -> u64 {
    self.models().iter().map(|m| m.bytes).sum()
  }
}

/// A debug build's list for a stand-in server (`scripts/speech-pack-test-server.mjs`), from `place.test_list_env`. A
/// release never reads it.
pub(crate) fn test_list<T: DeserializeOwned + Listed>(place: &Place) -> Option<T> {
  if !cfg!(debug_assertions) {
    return None;
  }
  let env = place.test_list_env;
  let path = std::env::var_os(env).filter(|v| !v.is_empty())?;
  let text = std::fs::read_to_string(&path).ok()?;
  match serde_json::from_str::<T>(&text) {
    Ok(def) if is_plain_name(def.id()) && def.models().iter().all(|m| is_plain_name(&m.file)) => Some(def),
    Ok(_) => {
      eprintln!("{env} has an id or file that isn't a plain name; using the compiled list");
      None
    }
    Err(e) => {
      eprintln!("{env} is unreadable ({e}); using the compiled list");
      None
    }
  }
}

/// Whether `url` is plain HTTP to this computer's loopback address, which only tests and the test lists may use.
pub fn is_loopback_http(url: &str) -> bool {
  tauri::Url::parse(url).is_ok_and(|u| u.scheme() == "http" && u.host_str() == Some("127.0.0.1"))
}

/// Whether `url` names exactly `file` at a fixed commit on Hugging Face, so nothing unpinned can be downloaded.
pub fn is_pinned(url: &str, file: &str) -> bool {
  let Ok(url) = tauri::Url::parse(url) else { return false };
  if url.scheme() != "https" || url.host_str() != Some("huggingface.co") || url.port().is_some() {
    return false;
  }
  if url.query().is_some() || url.fragment().is_some() || !url.username().is_empty() {
    return false;
  }
  let segments: Vec<&str> = url.path_segments().map(|s| s.collect()).unwrap_or_default();
  matches!(
    segments.as_slice(),
    [org, repo, "resolve", commit, name]
      if !org.is_empty() && !repo.is_empty() && commit.len() == 40
        && commit.bytes().all(|b| b.is_ascii_digit() || (b'a'..=b'f').contains(&b))
        && *name == file
  )
}

/// Where a pack is kept: its `dir_env` in a debug build if it is set; otherwise `<folder>` in the app's folder.
pub fn root(place: &Place) -> Option<PathBuf> {
  if cfg!(debug_assertions)
    && let Some(dir) = std::env::var_os(place.dir_env).filter(|v| !v.is_empty())
  {
    return Some(PathBuf::from(dir));
  }
  app_folder::path().map(|dir| dir.join(place.folder))
}

/// Whether `name` is one plain file name, so joining it onto a folder stays in that folder: not empty, `.` or `..`,
/// and with no drive, root or separator.
pub(crate) fn is_plain_name(name: &str) -> bool {
  let mut parts = Path::new(name).components();
  matches!((parts.next(), parts.next()), (Some(Component::Normal(part)), None) if part == name)
}

/// At start, off the main thread: each pack's partial files this build won't finish (D54). Not those of a pack that
/// another open copy of the app has: the next start cleans up.
pub fn clean_stale_parts_at_start() {
  let packs: [(Option<PathBuf>, &dyn Listed); 2] =
    [(root(&speech::SPEECH), speech::definition()), (root(&llm::LLM), llm::definition())];
  for (root, def) in packs {
    if let Some(root) = root.filter(|root| root.is_dir())
      && let Ok(_lock) = lock::to_change_now(&root)
    {
      files::clean_stale_parts(&root, def);
    }
  }
}

#[cfg(test)]
pub mod testing {
  //! Helpers for the packs' tests and the download's.
  use super::*;
  use sha2::{Digest, Sha256};
  use std::sync::atomic::{AtomicU32, Ordering};

  /// A fresh, empty folder under the system's temporary folder, deleted when dropped.
  pub struct TempDir(pub PathBuf);
  impl TempDir {
    pub fn new(name: &str) -> Self {
      static N: AtomicU32 = AtomicU32::new(0);
      let dir = std::env::temp_dir()
        .join(format!("describe-test-{name}-{}-{}", std::process::id(), N.fetch_add(1, Ordering::Relaxed)));
      let _ = std::fs::remove_dir_all(&dir);
      std::fs::create_dir_all(&dir).unwrap();
      Self(dir)
    }
  }
  impl Drop for TempDir {
    fn drop(&mut self) {
      let _ = std::fs::remove_dir_all(&self.0);
      let _ = std::fs::remove_file(lock::path(&self.0));
    }
  }

  pub fn hash(bytes: &[u8]) -> String {
    Sha256::digest(bytes).iter().map(|b| format!("{b:02x}")).collect()
  }

  pub const WORDS: &[u8] = b"pretend words model";
  pub const SPEAKERS: &[u8] = b"pretend speakers model, a little longer";
  pub const GEMMA: &[u8] = b"pretend language model, the longest of the three";

  fn file_def(role: Option<Role>, file: &str, content: &[u8], licence: &str) -> ModelDef {
    ModelDef {
      role,
      file: file.into(),
      bytes: content.len() as u64,
      sha256: hash(content),
      url: format!("https://huggingface.co/org/repo/resolve/{}/{file}", "a".repeat(40)),
      name: file.into(),
      card: "https://huggingface.co/org/repo".into(),
      licence: licence.into(),
      copyright: "© Someone".into(),
      changes: None,
    }
  }

  pub fn model(role: Role, file: &str, content: &[u8]) -> ModelDef {
    file_def(Some(role), file, content, "CC-BY-4.0")
  }

  /// A speech pack of two made-up files.
  pub fn test_def(version: &str) -> speech::PackDef {
    speech::PackDef {
      id: "test-pack".into(),
      version: version.into(),
      languages: vec!["en".into()],
      max_speakers: 8,
      models: vec![model(Role::Words, "words.gguf", WORDS), model(Role::Speakers, "speakers.gguf", SPEAKERS)],
    }
  }

  /// A Gemma pack of one made-up file.
  pub fn test_llm_def(version: &str) -> llm::LlmPackDef {
    llm::LlmPackDef {
      id: "test-llm-pack".into(),
      version: version.into(),
      context_tokens: 4096,
      reply_tokens: llm::ReplyTokens { structured: 1024, chat: 512 },
      models: vec![file_def(None, "gemma.gguf", GEMMA, "Apache-2.0")],
    }
  }

  /// Writes the speech test pack's files into `<root>/<id>/`.
  pub fn install(root: &Path, def: &speech::PackDef) -> PathBuf {
    let dir = root.join(&def.id);
    std::fs::create_dir_all(&dir).unwrap();
    std::fs::write(dir.join("words.gguf"), WORDS).unwrap();
    std::fs::write(dir.join("speakers.gguf"), SPEAKERS).unwrap();
    dir
  }

  /// Writes the Gemma test pack's file into `<root>/<id>/`.
  pub fn install_llm(root: &Path, def: &llm::LlmPackDef) -> PathBuf {
    let dir = root.join(&def.id);
    std::fs::create_dir_all(&dir).unwrap();
    std::fs::write(dir.join("gemma.gguf"), GEMMA).unwrap();
    dir
  }
}

#[cfg(test)]
mod tests {
  use super::*;

  #[test]
  fn only_a_url_at_a_commit_counts_as_pinned() {
    let commit = "541d1f99c6b0c3cd0b11a95167540bb8edefd82b";
    let ok = format!("https://huggingface.co/nvidia/m/resolve/{commit}/f.gguf");
    assert!(is_pinned(&ok, "f.gguf"));
    assert!(!is_pinned(&ok, "other.gguf"));
    assert!(!is_pinned("https://huggingface.co/nvidia/m/resolve/main/f.gguf", "f.gguf"));
    assert!(!is_pinned(&ok.replace("https:", "http:"), "f.gguf"));
    assert!(!is_pinned(&ok.replace("huggingface.co", "huggingface.co.evil.example"), "f.gguf"));
    assert!(!is_pinned(&format!("{ok}?download=true"), "f.gguf"));
    assert!(!is_pinned(&ok.replace("resolve", "blob"), "f.gguf"));
    assert!(!is_pinned(&ok.replace(commit, &commit.to_uppercase()), "f.gguf"));
  }

  #[test]
  fn only_one_plain_file_name_counts_as_plain() {
    for ok in ["words.gguf", "a", "with space.gguf", "..gguf", "words.gguf.part"] {
      assert!(is_plain_name(ok), "{ok:?} should be plain");
    }
    for bad in ["", ".", "..", "../x", "..\\x", "sub/x", "x/", "/x", "\\x", "C:x", "C:\\x", "./x"] {
      if bad.contains('\\') && !cfg!(windows) {
        continue; // A backslash is an ordinary character elsewhere.
      }
      assert!(!is_plain_name(bad), "{bad:?} shouldn't be plain");
    }
  }

  #[test]
  fn loopback_http_is_recognised_and_nothing_else() {
    assert!(is_loopback_http("http://127.0.0.1:8765/words.gguf"));
    assert!(!is_loopback_http("https://127.0.0.1:8765/words.gguf"));
    assert!(!is_loopback_http("http://localhost:8765/words.gguf"));
    assert!(!is_loopback_http("http://127.0.0.1.example.com/words.gguf"));
  }

  #[test]
  fn the_two_packs_have_their_own_roots_kinds_and_switches() {
    let (s, l) = (&speech::SPEECH, &llm::LLM);
    assert_ne!(s.folder, l.folder);
    assert_ne!(s.kind, l.kind);
    assert_ne!(s.dir_env, l.dir_env);
    assert_ne!(s.test_list_env, l.test_list_env);
    assert_eq!(l.margin, 1_000_000_000, "Gemma's download needs 1 GB beyond the file (Phase 40, Task 3)");
    assert_eq!((s.stand_in(), l.stand_in()), ("<speech-pack>".to_string(), "<llm-pack>".to_string()));
  }

  #[test]
  fn every_compiled_url_is_pinned_and_every_name_plain() {
    let lists: [&dyn Listed; 2] = [&speech::compiled(), &llm::compiled()];
    for def in lists {
      assert!(is_plain_name(def.id()) && !def.version().is_empty(), "{}", def.id());
      for m in def.models() {
        assert!(is_plain_name(&m.file), "not a plain file name: {}", m.file);
        assert!(is_pinned(&m.url, &m.file), "not pinned: {}", m.url);
        assert_eq!(m.sha256.len(), 64);
        assert!(m.sha256.bytes().all(|b| b.is_ascii_digit() || (b'a'..=b'f').contains(&b)), "{}", m.sha256);
        assert!(m.bytes > 0);
        assert!(m.card.starts_with("https://huggingface.co/"));
        assert!(!m.licence.is_empty() && !m.copyright.is_empty() && !m.name.is_empty());
      }
    }
  }
}
