//! The features know what they share, never each other (audit DES-1 of 21 December 2026). Only `lib.rs` and `main.rs`,
//! which put the app together, know them all.

use std::path::{Path, PathBuf};

/// Each folder of `src/`, and those it must not name.
const FORBIDDEN: &[(&str, &[&str])] = &[
  ("shared", &["stt", "llm", "foundry", "packs", "keys"]),
  ("packs", &["stt", "llm", "foundry", "keys"]),
  ("stt", &["llm", "foundry", "keys"]),
  ("llm", &["stt", "foundry", "keys"]),
  ("foundry", &["stt", "llm", "packs", "keys"]),
  ("keys", &["stt", "llm", "foundry", "packs"]),
];

fn rust_files(folder: &Path, found: &mut Vec<PathBuf>) {
  for entry in std::fs::read_dir(folder).unwrap() {
    let path = entry.unwrap().path();
    if path.is_dir() {
      rust_files(&path, found);
    } else if path.extension().is_some_and(|e| e == "rs") {
      found.push(path);
    }
  }
}

/// The modules at the crate's root that `code` names: `crate::a::…`, and each in `crate::{a::…, b}`. Comments don't count.
fn named(code: &str) -> Vec<String> {
  let code: String = code.lines().map(|line| line.split("//").next().unwrap_or_default()).collect::<Vec<_>>().join("\n");
  let word = |text: &str| text.trim_start().chars().take_while(|c| c.is_alphanumeric() || *c == '_').collect::<String>();
  let mut names = Vec::new();
  for after in code.split("crate::").skip(1) {
    let Some(list) = after.strip_prefix('{') else {
      names.push(word(after));
      continue;
    };
    let mut depth = 0;
    let mut item = String::new();
    for c in list.chars() {
      match c {
        '}' if depth == 0 => break,
        ',' if depth == 0 => names.push(word(&std::mem::take(&mut item))),
        _ => {
          depth += i32::from(c == '{') - i32::from(c == '}');
          item.push(c);
        }
      }
    }
    names.push(word(&item));
  }
  names
}

#[test]
fn no_feature_names_another() {
  let src = Path::new(env!("CARGO_MANIFEST_DIR")).join("src");
  let mut wrong = Vec::new();
  for (folder, forbidden) in FORBIDDEN {
    let mut files = Vec::new();
    rust_files(&src.join(folder), &mut files);
    assert!(!files.is_empty(), "no code in src/{folder}");
    for file in files {
      for name in named(&std::fs::read_to_string(&file).unwrap()) {
        if forbidden.contains(&name.as_str()) {
          wrong.push(format!("{} uses {name}", file.strip_prefix(&src).unwrap().display()));
        }
      }
    }
  }
  assert!(wrong.is_empty(), "move what they share to src/shared, or join them in lib.rs:\n{}", wrong.join("\n"));
}

#[test]
fn every_way_of_naming_a_module_is_seen() {
  let code = "use crate::stt::run;\n// crate::keys\nuse crate::{llm::{a, b}, packs};\nlet x = crate::foundry::y();";
  assert_eq!(named(code), ["stt", "llm", "packs", "foundry"]);
}
