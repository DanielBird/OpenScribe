//! The check of a pack's folder, and removing it (D50, D54), for either pack.
//!
//! A folder `<root>/<pack id>/` holds the files and `receipt.json`, which remembers each file's hash by its size and
//! modified time, so a gigabyte is hashed once rather than at every start, and names the pack's kind.
//!
//! Every folder under a root that the app made has a receipt, so removing and cleaning up only ever touch files a
//! receipt or the list names. A pack treats as its own leftovers only the folders whose receipt is of its kind: the
//! speech pack never removes Gemma's 14 GB, nor Gemma's pack the speech models, wherever their roots are.

use super::{Listed, ModelDef, Place, is_plain_name};
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use std::io::Read;
use std::path::{Path, PathBuf};
use std::time::UNIX_EPOCH;

const RECEIPT: &str = "receipt.json";
/// A file being downloaded is `<file>.part` until it matches.
pub const PART: &str = ".part";
/// The kind of a receipt that names none: Phase 35's speech receipts.
const KIND_BEFORE_PHASE_40: &str = "speech";

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "lowercase")]
pub enum Unusable {
  /// This build's files are there but wrong or incomplete.
  Damaged,
  /// The files on disk belong to another version of the app.
  Outdated,
}

/// What a pack's folder holds: `Ready` with the folder (or, for the speech pack, its files).
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum PackState<R = PathBuf> {
  Ready(R),
  Missing,
  Unusable(Unusable),
}

#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct Receipt {
  /// The pack's kind (`Place::kind`). Older builds ignore it.
  #[serde(default, skip_serializing_if = "Option::is_none")]
  kind: Option<String>,
  pack_id: String,
  version: String,
  files: Vec<ReceiptFile>,
}

impl Receipt {
  fn is_for(&self, def: &dyn Listed) -> bool {
    self.pack_id == def.id() && self.version == def.version()
  }

  fn is_kind(&self, place: &Place) -> bool {
    self.kind.as_deref().unwrap_or(KIND_BEFORE_PHASE_40) == place.kind
  }

  fn new(def: &dyn Listed, files: Vec<ReceiptFile>) -> Self {
    Receipt { kind: Some(def.place().kind.into()), pack_id: def.id().into(), version: def.version().into(), files }
  }
}

/// One file the app found to match: its hash, remembered by its size and modified time.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct ReceiptFile {
  file: String,
  bytes: u64,
  modified_ms: u128,
  sha256: String,
}

pub(crate) fn read_receipt(dir: &Path) -> Option<Receipt> {
  serde_json::from_slice(&std::fs::read(dir.join(RECEIPT)).ok()?).ok()
}

/// Writes the receipt beside the files, through a temporary name. A failure only means hashing again next time.
fn write_receipt(dir: &Path, receipt: &Receipt) {
  let Ok(json) = serde_json::to_vec_pretty(receipt) else { return };
  let temp = dir.join(format!("{RECEIPT}.tmp"));
  if std::fs::write(&temp, json).is_ok() {
    let _ = std::fs::rename(&temp, dir.join(RECEIPT));
  }
}

fn modified_ms(meta: &std::fs::Metadata) -> u128 {
  meta.modified().ok().and_then(|t| t.duration_since(UNIX_EPOCH).ok()).map(|d| d.as_millis()).unwrap_or(0)
}

/// The SHA-256 of a file, as lower-case hex, read in 1 MB pieces.
pub fn sha256_of(path: &Path) -> std::io::Result<String> {
  sha256_with(path, &mut |_| true)
}

/// `sha256_of`, telling `each` how many bytes are hashed after every piece. Returning false stops it, with an
/// `Interrupted` error: a 14 GB file takes a while, and a cancel shouldn't wait for it.
pub fn sha256_with(path: &Path, each: &mut dyn FnMut(u64) -> bool) -> std::io::Result<String> {
  let mut file = std::fs::File::open(path)?;
  let mut hasher = Sha256::new();
  let mut buffer = vec![0u8; 1 << 20];
  let mut hashed = 0u64;
  loop {
    let n = file.read(&mut buffer)?;
    if n == 0 {
      break;
    }
    hasher.update(&buffer[..n]);
    hashed += n as u64;
    if !each(hashed) {
      return Err(std::io::Error::new(std::io::ErrorKind::Interrupted, "stopped"));
    }
  }
  Ok(hasher.finalize().iter().map(|b| format!("{b:02x}")).collect())
}

/// Whether another pack's folder of this kind (a receipt naming another pack or version) sits under `root`.
fn other_pack_under(root: &Path, def: &dyn Listed) -> bool {
  other_pack_dirs(root, def).next().is_some()
}

/// The folders under `root`, other than this pack's, with a receipt of this pack's kind for another pack or version:
/// the app made them for this pack. Another kind's folders are never among them.
fn other_pack_dirs<'a>(root: &Path, def: &'a dyn Listed) -> impl Iterator<Item = PathBuf> + 'a {
  std::fs::read_dir(root)
    .into_iter()
    .flatten()
    .flatten()
    .map(|e| e.path())
    .filter(move |p| p.is_dir() && p.file_name().is_some_and(|n| n != def.id()))
    .filter(move |p| read_receipt(p).is_some_and(|r| r.is_kind(def.place()) && !r.is_for(def)))
}

/// What one listed file is on disk.
#[derive(Debug, Clone, PartialEq, Eq)]
pub(crate) enum FileState {
  /// There, with the listed size and hash.
  Verified(ReceiptFile),
  /// Not there (a `.part` doesn't count).
  Absent,
  /// There, but the size or hash is wrong, or it can't be read.
  Wrong,
}

/// Checks one listed file in `dir`. Hashes it only if the receipt doesn't vouch for its size and modified time.
pub(crate) fn file_state(dir: &Path, model: &ModelDef, receipt: Option<&Receipt>) -> FileState {
  let path = dir.join(&model.file);
  let Ok(meta) = std::fs::metadata(&path) else { return FileState::Absent };
  if !meta.is_file() || meta.len() != model.bytes {
    return FileState::Wrong;
  }
  let modified = modified_ms(&meta);
  let remembered = receipt.and_then(|r| {
    r.files.iter().find(|f| f.file == model.file && f.bytes == meta.len() && f.modified_ms == modified)
  });
  let sha256 = match remembered {
    Some(entry) => entry.sha256.clone(),
    None => match sha256_of(&path) {
      Ok(hash) => hash,
      Err(_) => return FileState::Wrong,
    },
  };
  if !sha256.eq_ignore_ascii_case(&model.sha256) {
    return FileState::Wrong;
  }
  FileState::Verified(ReceiptFile { file: model.file.clone(), bytes: meta.len(), modified_ms: modified, sha256 })
}

/// The receipt entry for a listed file whose hash was just found to be `sha256`.
pub(crate) fn entry_for(dir: &Path, model: &ModelDef, sha256: String) -> Option<ReceiptFile> {
  let meta = std::fs::metadata(dir.join(&model.file)).ok()?;
  Some(ReceiptFile { file: model.file.clone(), bytes: meta.len(), modified_ms: modified_ms(&meta), sha256 })
}

/// The receipt `dir` should have for this pack: its own if it names this pack and version, else one that keeps only
/// the entries for files this list has, unchanged. Either way it names the pack's kind.
fn start_receipt(dir: &Path, def: &dyn Listed) -> Receipt {
  let mut receipt = read_receipt(dir).unwrap_or_default();
  if !receipt.is_for(def) {
    receipt
      .files
      .retain(|f| def.models().iter().any(|m| m.file == f.file && m.bytes == f.bytes && m.sha256 == f.sha256));
    receipt.pack_id = def.id().into();
    receipt.version = def.version().into();
  }
  receipt.kind = Some(def.place().kind.into());
  receipt
}

/// Makes `dir` with a receipt for this pack, so every folder the app downloads into is one it can clean up.
pub(crate) fn claim(dir: &Path, def: &dyn Listed) -> std::io::Result<()> {
  std::fs::create_dir_all(dir)?;
  let receipt = start_receipt(dir, def);
  if read_receipt(dir).as_ref() != Some(&receipt) {
    write_receipt(dir, &receipt);
  }
  Ok(())
}

/// Records `file`, just found to match, in the receipt of `dir`, so the next check doesn't hash it again.
pub(crate) fn record_verified(dir: &Path, def: &dyn Listed, file: ReceiptFile) {
  let mut receipt = start_receipt(dir, def);
  receipt.files.retain(|f| f.file != file.file);
  receipt.files.push(file);
  write_receipt(dir, &receipt);
}

/// Checks `<root>/<id>/` against `def`. Hashes only files whose size or modified time differ from the receipt.
///
/// A file that is there but wrong makes the pack damaged (or outdated, under another version's receipt). Otherwise a
/// file that isn't there makes it missing, so a download cancelled half-way is offered again rather than reported as
/// damaged (D54); outdated instead if another version's files (of this kind) are about.
pub fn check(root: &Path, def: &dyn Listed) -> PackState {
  let dir = root.join(def.id());
  let receipt = read_receipt(&dir);
  let other_version = receipt.as_ref().is_some_and(|r| !r.is_for(def));
  let mut checked = Vec::with_capacity(def.models().len());
  let mut absent = false;
  for model in def.models() {
    match file_state(&dir, model, receipt.as_ref()) {
      FileState::Verified(entry) => checked.push(entry),
      FileState::Absent => absent = true,
      FileState::Wrong => {
        return PackState::Unusable(if other_version { Unusable::Outdated } else { Unusable::Damaged });
      }
    }
  }
  if absent {
    // Remember what did match, so neither the next check nor the download hashes it again.
    if !other_version && !checked.is_empty() {
      let partial = Receipt::new(def, checked);
      if receipt.as_ref() != Some(&partial) {
        write_receipt(&dir, &partial);
      }
    }
    return if other_version || other_pack_under(root, def) {
      PackState::Unusable(Unusable::Outdated)
    } else {
      PackState::Missing
    };
  }

  let fresh = Receipt::new(def, checked);
  if receipt.as_ref() != Some(&fresh) {
    write_receipt(&dir, &fresh);
  }
  PackState::Ready(dir)
}

/// Deletes `path` if it is there. Only a failure other than "not found" counts.
pub(crate) fn delete(path: &Path) -> std::io::Result<()> {
  match std::fs::remove_file(path) {
    Err(e) if e.kind() != std::io::ErrorKind::NotFound => Err(e),
    _ => Ok(()),
  }
}

fn is_part(path: &Path) -> bool {
  path.is_file() && path.file_name().and_then(|n| n.to_str()).is_some_and(|n| n.ends_with(PART))
}

/// Empties a folder the app made: the files `names` lists, their `.part`s, every other `.part`, and the receipt. The
/// folder goes too if nothing else is in it. A name that isn't a plain file name (an edited or damaged receipt) is
/// skipped, so nothing outside `dir` is deleted.
fn empty_pack_dir(dir: &Path, names: &[String]) -> std::io::Result<()> {
  for name in names.iter().filter(|n| is_plain_name(n)) {
    delete(&dir.join(name))?;
    delete(&dir.join(format!("{name}{PART}")))?;
  }
  for entry in std::fs::read_dir(dir).into_iter().flatten().flatten() {
    if is_part(&entry.path()) {
      delete(&entry.path())?;
    }
  }
  delete(&dir.join(format!("{RECEIPT}.tmp")))?;
  delete(&dir.join(RECEIPT))?;
  let _ = std::fs::remove_dir(dir);
  Ok(())
}

/// Deletes the folders other packs or versions of this kind left under `root` (once the new files are in).
pub fn remove_other_packs(root: &Path, def: &dyn Listed) -> std::io::Result<()> {
  for dir in other_pack_dirs(root, def).collect::<Vec<_>>() {
    let names: Vec<String> =
      read_receipt(&dir).map(|r| r.files.into_iter().map(|f| f.file).collect()).unwrap_or_default();
    empty_pack_dir(&dir, &names)?;
  }
  Ok(())
}

/// **Remove** in Settings: this pack's files, its partial files and receipt, and other packs' folders of its kind.
/// Nothing that neither the list nor such a receipt names is touched, and the root goes too if it is then empty.
pub fn remove(root: &Path, def: &dyn Listed) -> std::io::Result<()> {
  let dir = root.join(def.id());
  if dir.is_dir() {
    let mut names: Vec<String> = def.models().iter().map(|m| m.file.clone()).collect();
    if let Some(receipt) = read_receipt(&dir) {
      names.extend(receipt.files.into_iter().map(|f| f.file));
    }
    empty_pack_dir(&dir, &names)?;
  }
  remove_other_packs(root, def)?;
  let _ = std::fs::remove_dir(root);
  Ok(())
}

/// At start: partial files this build won't finish. In this pack's folder, a `.part` of a file the list doesn't have,
/// or longer than the list says; in other packs' folders of this kind, every `.part`.
pub fn clean_stale_parts(root: &Path, def: &dyn Listed) {
  for entry in std::fs::read_dir(root.join(def.id())).into_iter().flatten().flatten() {
    let path = entry.path();
    if !is_part(&path) {
      continue;
    }
    let name = path.file_name().and_then(|n| n.to_str()).unwrap_or_default().to_owned();
    let listed = def.models().iter().find(|m| format!("{}{PART}", m.file) == name);
    let keep = listed.is_some_and(|m| std::fs::metadata(&path).is_ok_and(|meta| meta.len() <= m.bytes));
    if !keep {
      let _ = delete(&path);
    }
  }
  for other in other_pack_dirs(root, def).collect::<Vec<_>>() {
    for entry in std::fs::read_dir(&other).into_iter().flatten().flatten() {
      if is_part(&entry.path()) {
        let _ = delete(&entry.path());
      }
    }
  }
}

#[cfg(test)]
mod tests {
  use super::super::Role;
  use super::super::testing::*;
  use super::*;

  #[test]
  fn nothing_there_is_missing() {
    let root = TempDir::new("pack-missing");
    assert_eq!(check(&root.0, &test_def("1.0.0")), PackState::Missing);
    assert_eq!(check(&root.0.join("does-not-exist"), &test_def("1.0.0")), PackState::Missing);
  }

  #[test]
  fn a_wrong_size_or_a_wrong_hash_is_damaged() {
    let def = test_def("1.0.0");

    let root = TempDir::new("pack-size");
    let dir = install(&root.0, &def);
    std::fs::write(dir.join("words.gguf"), b"short").unwrap();
    assert_eq!(check(&root.0, &def), PackState::Unusable(Unusable::Damaged));

    let root = TempDir::new("pack-hash");
    let dir = install(&root.0, &def);
    let mut altered = WORDS.to_vec();
    altered[0] ^= 1;
    std::fs::write(dir.join("words.gguf"), altered).unwrap();
    assert_eq!(check(&root.0, &def), PackState::Unusable(Unusable::Damaged));
  }

  #[test]
  fn the_receipt_is_reused_and_invalidated_by_a_change() {
    let def = test_def("1.0.0");
    let root = TempDir::new("pack-receipt");
    let dir = install(&root.0, &def);
    assert!(matches!(check(&root.0, &def), PackState::Ready(_)));

    // A receipt that vouches for a hash is believed while size and modified time match: proof that no hashing ran.
    let mut receipt = read_receipt(&dir).unwrap();
    receipt.files[0].sha256 = "0".repeat(64);
    write_receipt(&dir, &receipt);
    assert_eq!(check(&root.0, &def), PackState::Unusable(Unusable::Damaged));

    // Touching the file changes its modified time, so it is hashed again, found right, and the receipt fixed.
    std::thread::sleep(std::time::Duration::from_millis(20));
    std::fs::write(dir.join("words.gguf"), WORDS).unwrap();
    assert!(matches!(check(&root.0, &def), PackState::Ready(_)));
    assert_eq!(read_receipt(&dir).unwrap().files[0].sha256, hash(WORDS));
  }

  #[test]
  fn another_versions_files_are_outdated() {
    let root = TempDir::new("pack-outdated");
    let old = test_def("0.9.0");
    let dir = install(&root.0, &old);
    assert!(matches!(check(&root.0, &old), PackState::Ready(_)));
    // The next version lists other files: the old ones are there, under a receipt for 0.9.0.
    let mut new = test_def("1.0.0");
    new.models[0] = model(Role::Words, "words.gguf", b"the new words model");
    assert_eq!(check(&root.0, &new), PackState::Unusable(Unusable::Outdated));
    // Only another pack's folder, nothing of this one's.
    std::fs::rename(&dir, root.0.join("an-older-pack")).unwrap();
    assert_eq!(check(&root.0, &new), PackState::Unusable(Unusable::Outdated));
  }

  #[test]
  fn a_new_version_with_the_same_files_stays_ready() {
    let root = TempDir::new("pack-same-files");
    install(&root.0, &test_def("1.0.0"));
    assert!(matches!(check(&root.0, &test_def("1.0.0")), PackState::Ready(_)));
    assert!(matches!(check(&root.0, &test_def("1.1.0")), PackState::Ready(_)));
  }

  #[test]
  fn a_partly_downloaded_pack_is_missing_not_damaged() {
    let def = test_def("1.0.0");
    let root = TempDir::new("pack-partial");
    let dir = install(&root.0, &def);
    std::fs::remove_file(dir.join("speakers.gguf")).unwrap();
    std::fs::write(dir.join("speakers.gguf.part"), &SPEAKERS[..5]).unwrap();
    assert_eq!(check(&root.0, &def), PackState::Missing);
    // The file that is there was checked and remembered, so a download needn't hash it again.
    assert_eq!(read_receipt(&dir).unwrap().files.len(), 1);
    // A wrong file beside a missing one is still damaged.
    std::fs::write(dir.join("words.gguf"), b"short").unwrap();
    assert_eq!(check(&root.0, &def), PackState::Unusable(Unusable::Damaged));
  }

  #[test]
  fn record_verified_keeps_one_entry_per_file_and_takes_the_new_version() {
    let def = test_def("1.0.0");
    let root = TempDir::new("pack-record");
    let dir = install(&root.0, &def);
    let FileState::Verified(entry) = file_state(&dir, &def.models[0], None) else { panic!("not verified") };
    record_verified(&dir, &def, entry.clone());
    record_verified(&dir, &def, entry);
    let receipt = read_receipt(&dir).unwrap();
    assert_eq!((receipt.files.len(), receipt.version.as_str()), (1, "1.0.0"));
    let newer = test_def("1.1.0");
    claim(&dir, &newer).unwrap();
    assert_eq!(read_receipt(&dir).unwrap().version, "1.1.0");
    assert_eq!(read_receipt(&dir).unwrap().files.len(), 1, "the unchanged file's entry is kept");
  }

  #[test]
  fn remove_deletes_only_what_it_named() {
    let def = test_def("1.0.0");
    let root = TempDir::new("pack-remove");
    let dir = install(&root.0, &def);
    assert!(matches!(check(&root.0, &def), PackState::Ready(_)));
    std::fs::write(dir.join("words.gguf.part"), b"partial").unwrap();
    std::fs::write(dir.join("notes.txt"), b"not ours").unwrap();
    let old = root.0.join("old-pack");
    std::fs::create_dir_all(&old).unwrap();
    std::fs::write(old.join("receipt.json"), r#"{"packId":"old-pack","version":"0.1.0","files":[{"file":"a.gguf","bytes":1,"modifiedMs":0,"sha256":"x"}]}"#).unwrap();
    std::fs::write(old.join("a.gguf"), b"a").unwrap();
    let stranger = root.0.join("someone-elses");
    std::fs::create_dir_all(&stranger).unwrap();
    std::fs::write(stranger.join("b.gguf"), b"b").unwrap();

    remove(&root.0, &def).unwrap();
    assert!(!dir.join("words.gguf").exists() && !dir.join("speakers.gguf").exists());
    assert!(!dir.join("words.gguf.part").exists() && !dir.join("receipt.json").exists());
    assert!(dir.join("notes.txt").exists(), "a file nothing names is left");
    assert!(!old.exists(), "another version's folder goes (a receipt without a kind is the speech pack's)");
    assert!(stranger.join("b.gguf").exists(), "a folder without a receipt isn't touched");
    assert_eq!(check(&root.0, &def), PackState::Missing);
  }

  #[test]
  fn a_receipt_cannot_name_a_file_outside_its_folder() {
    let def = test_def("1.0.0");
    let parent = TempDir::new("pack-escape");
    let root = parent.0.join("speech-pack");
    let outside = parent.0.join("outside.txt");
    std::fs::create_dir_all(&root).unwrap();
    std::fs::write(&outside, b"not ours").unwrap();
    std::fs::write(root.join("beside.txt"), b"not ours either").unwrap();
    let names = [
      outside.to_string_lossy().into_owned(),
      "../../outside.txt".into(),
      "..\\..\\outside.txt".into(),
      "../beside.txt".into(),
      "\\outside.txt".into(),
      "sub/x".into(),
      String::new(),
      "..".into(),
    ];
    let files: Vec<_> = names
      .iter()
      .map(|f| serde_json::json!({ "file": f, "bytes": 1, "modifiedMs": 0, "sha256": "x" }))
      .collect();
    let receipt = |id: &str| serde_json::json!({ "packId": id, "version": "0.1.0", "files": files }).to_string();
    // This pack's folder, under an older version's receipt, and another pack's folder.
    let dir = install(&root, &def);
    std::fs::write(dir.join("receipt.json"), receipt(&def.id)).unwrap();
    let old = root.join("old-pack");
    std::fs::create_dir_all(old.join("sub")).unwrap();
    std::fs::write(old.join("sub").join("x"), b"x").unwrap();
    std::fs::write(old.join("receipt.json"), receipt("old-pack")).unwrap();

    remove(&root, &def).unwrap();
    assert!(outside.exists(), "a file outside the speech pack is left");
    assert!(root.join("beside.txt").exists(), "a file beside the packs' folders is left");
    assert!(old.join("sub").join("x").exists(), "a file in a subfolder isn't named by a plain name");
    assert!(!dir.join("words.gguf").exists() && !dir.join("receipt.json").exists());
    assert!(!old.join("receipt.json").exists());
  }

  #[test]
  fn remove_with_nothing_there_is_fine() {
    let root = TempDir::new("pack-remove-empty");
    remove(&root.0.join("never-made"), &test_def("1.0.0")).unwrap();
  }

  #[test]
  fn stale_parts_are_cleaned_at_start() {
    let def = test_def("1.0.0");
    let root = TempDir::new("pack-stale");
    let dir = root.0.join(&def.id);
    claim(&dir, &def).unwrap();
    std::fs::write(dir.join("words.gguf.part"), &WORDS[..4]).unwrap();
    std::fs::write(dir.join("speakers.gguf.part"), [SPEAKERS, b"too long"].concat()).unwrap();
    std::fs::write(dir.join("unlisted.gguf.part"), b"x").unwrap();
    let old = root.0.join("old-pack");
    claim(&old, &test_def("0.9.0")).unwrap();
    std::fs::write(old.join("words.gguf.part"), b"x").unwrap();

    clean_stale_parts(&root.0, &def);
    assert!(dir.join("words.gguf.part").exists(), "a part this build can finish is kept");
    assert!(!dir.join("speakers.gguf.part").exists());
    assert!(!dir.join("unlisted.gguf.part").exists());
    assert!(!old.join("words.gguf.part").exists());
  }

  #[test]
  fn every_receipt_names_its_kind() {
    let root = TempDir::new("pack-kind");
    let speech = test_def("1.0.0");
    let llm = test_llm_def("1.0.0");
    let speech_dir = install(&root.0, &speech);
    let llm_dir = install_llm(&root.0, &llm);
    assert!(matches!(check(&root.0, &speech), PackState::Ready(_)));
    assert!(matches!(check(&root.0, &llm), PackState::Ready(_)));
    assert_eq!(read_receipt(&speech_dir).unwrap().kind.as_deref(), Some("speech"));
    assert_eq!(read_receipt(&llm_dir).unwrap().kind.as_deref(), Some("llm"));
    // A receipt Phase 35 wrote, with no kind, is rewritten with one at the next check.
    let mut old = read_receipt(&speech_dir).unwrap();
    old.kind = None;
    write_receipt(&speech_dir, &old);
    assert!(!std::fs::read_to_string(speech_dir.join(RECEIPT)).unwrap().contains("kind"));
    assert!(matches!(check(&root.0, &speech), PackState::Ready(_)));
    assert_eq!(read_receipt(&speech_dir).unwrap().kind.as_deref(), Some("speech"));
  }

  /// Gemma's folder, with its file and a `.part`, under `root`: what another pack must leave alone.
  fn llm_leftovers(root: &Path) -> PathBuf {
    let other = test_llm_def("0.1.0");
    let dir = install_llm(root, &other);
    assert!(matches!(check(root, &other), PackState::Ready(_)));
    std::fs::write(dir.join("next.gguf.part"), b"partial").unwrap();
    dir
  }

  /// The speech pack's folder, with its files and a `.part`, under `root`.
  fn speech_leftovers(root: &Path) -> PathBuf {
    let other = test_def("0.1.0");
    let mut renamed = other.clone();
    renamed.id = "older-speech-pack".into();
    let dir = install(root, &renamed);
    assert!(matches!(check(root, &renamed), PackState::Ready(_)));
    std::fs::write(dir.join("next.gguf.part"), b"partial").unwrap();
    dir
  }

  fn untouched(dir: &Path, files: &[&str]) {
    for file in files.iter().copied().chain(["next.gguf.part", RECEIPT]) {
      assert!(dir.join(file).exists(), "{file} in {} was touched", dir.display());
    }
  }

  #[test]
  fn the_speech_pack_leaves_gemmas_folder_alone() {
    let root = TempDir::new("pack-speech-vs-llm");
    let gemma = llm_leftovers(&root.0);
    let speech = test_def("1.0.0");
    assert_eq!(check(&root.0, &speech), PackState::Missing, "Gemma's folder doesn't make the speech pack outdated");
    clean_stale_parts(&root.0, &speech);
    untouched(&gemma, &["gemma.gguf"]);
    install(&root.0, &speech);
    remove_other_packs(&root.0, &speech).unwrap();
    untouched(&gemma, &["gemma.gguf"]);
    remove(&root.0, &speech).unwrap();
    untouched(&gemma, &["gemma.gguf"]);
  }

  #[test]
  fn gemmas_pack_leaves_the_speech_folder_alone() {
    let root = TempDir::new("pack-llm-vs-speech");
    let speech = speech_leftovers(&root.0);
    let gemma = test_llm_def("1.0.0");
    assert_eq!(check(&root.0, &gemma), PackState::Missing, "the speech folder doesn't make Gemma outdated");
    clean_stale_parts(&root.0, &gemma);
    untouched(&speech, &["words.gguf", "speakers.gguf"]);
    install_llm(&root.0, &gemma);
    remove_other_packs(&root.0, &gemma).unwrap();
    untouched(&speech, &["words.gguf", "speakers.gguf"]);
    remove(&root.0, &gemma).unwrap();
    untouched(&speech, &["words.gguf", "speakers.gguf"]);
  }

  #[test]
  fn a_receipt_without_a_kind_is_never_gemmas() {
    let root = TempDir::new("pack-no-kind");
    let old = root.0.join("phase-35-pack");
    std::fs::create_dir_all(&old).unwrap();
    std::fs::write(old.join("receipt.json"), r#"{"packId":"phase-35-pack","version":"1.0.0","files":[{"file":"a.gguf","bytes":1,"modifiedMs":0,"sha256":"x"}]}"#).unwrap();
    std::fs::write(old.join("a.gguf"), b"a").unwrap();
    remove(&root.0, &test_llm_def("1.0.0")).unwrap();
    assert!(old.join("a.gguf").exists(), "Gemma's Remove leaves a speech folder");
    remove(&root.0, &test_def("1.0.0")).unwrap();
    assert!(!old.exists(), "the speech pack's Remove takes it");
  }

  #[test]
  fn gemmas_own_older_version_is_outdated_and_goes() {
    let root = TempDir::new("pack-llm-outdated");
    let old = test_llm_def("0.9.0");
    let mut renamed = old.clone();
    renamed.id = "older-llm-pack".into();
    install_llm(&root.0, &renamed);
    assert!(matches!(check(&root.0, &renamed), PackState::Ready(_)));
    let new = test_llm_def("1.0.0");
    assert_eq!(check(&root.0, &new), PackState::Unusable(Unusable::Outdated));
    install_llm(&root.0, &new);
    remove_other_packs(&root.0, &new).unwrap();
    assert!(!root.0.join("older-llm-pack").exists());
    assert!(matches!(check(&root.0, &new), PackState::Ready(_)));
  }
}
