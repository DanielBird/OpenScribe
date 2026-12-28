//! What a failure's detail may say (D41's Technical details): never where the user's files are.

use std::path::{Path, PathBuf};

/// `text` with `path` (and its parent folders) replaced by `name`, so a detail never shows where files are.
pub fn without_path(text: &str, path: &Path, name: &str) -> String {
  let mut out = text.to_owned();
  for candidate in [path.to_string_lossy().into_owned(), path.to_string_lossy().replace('\\', "/")] {
    if !candidate.is_empty() {
      out = out.replace(&candidate, name);
    }
  }
  if let Some(home) = std::env::var_os("USERPROFILE").map(|h| h.to_string_lossy().into_owned())
    && !home.is_empty()
  {
    out = out.replace(&home, "%USERPROFILE%").replace(&home.replace('\\', "/"), "%USERPROFILE%");
  }
  out
}

/// `text` as `without_path`, with each of `paths` replaced. The longest go first: one can be the start of another, whose
/// rest would then stay.
pub fn without_paths(text: &str, paths: &[PathBuf], name: &str) -> String {
  let mut longest_first: Vec<&PathBuf> = paths.iter().collect();
  longest_first.sort_by_key(|path| std::cmp::Reverse(path.as_os_str().len()));
  longest_first.into_iter().fold(text.to_owned(), |text, path| without_path(&text, path, name))
}

#[cfg(test)]
mod tests {
  use super::*;

  #[test]
  fn details_lose_the_recordings_path() {
    let path = Path::new(r"D:\Interviews\P01 Anna.m4a");
    let text = r"MFCreateSourceReaderFromURL(D:\Interviews\P01 Anna.m4a) failed; also D:/Interviews/P01 Anna.m4a";
    let cleaned = without_path(text, path, "<recording>");
    assert_eq!(cleaned, "MFCreateSourceReaderFromURL(<recording>) failed; also <recording>");
  }

  #[test]
  fn details_lose_every_path_also_when_one_starts_another() {
    let text = r"opening C:\a.wav.mp3 failed, then C:\a.wav and C:/a.wav.mp3";
    let (short, long) = (PathBuf::from(r"C:\a.wav"), PathBuf::from(r"C:\a.wav.mp3"));
    for paths in [[short.clone(), long.clone()], [long, short]] {
      let cleaned = without_paths(text, &paths, "<recording>");
      assert_eq!(cleaned, "opening <recording> failed, then <recording> and <recording>");
    }
  }

  #[test]
  fn details_lose_the_users_folder() {
    let Some(home) = std::env::var_os("USERPROFILE") else { return };
    let home = home.to_string_lossy().into_owned();
    let text = format!(r"opening {home}\AppData\x.gguf");
    assert_eq!(without_path(&text, Path::new("unrelated"), "<x>"), r"opening %USERPROFILE%\AppData\x.gguf");
  }
}
