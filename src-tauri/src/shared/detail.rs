//! What a failure's detail may say (D41's Technical details): never where the user's files are.

use std::path::Path;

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
  fn details_lose_the_users_folder() {
    let Some(home) = std::env::var_os("USERPROFILE") else { return };
    let home = home.to_string_lossy().into_owned();
    let text = format!(r"opening {home}\AppData\x.gguf");
    assert_eq!(without_path(&text, Path::new("unrelated"), "<x>"), r"opening %USERPROFILE%\AppData\x.gguf");
  }
}
