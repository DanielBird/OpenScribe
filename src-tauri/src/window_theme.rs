//! The window's theme (Phase 52): the title bar, the colour behind the page, and the page's `prefers-color-scheme`, which
//! follows the window's theme. The page says which it is (`set_window_theme`) whenever it loads and on every change. The
//! window starts light, with a white background (tauri.conf.json).

use crate::launch::Launch;
use serde::Deserialize;
use std::sync::Arc;
use tauri::window::Color;
use tauri::{Runtime, State, Theme, WebviewWindow};

/// Its command, which `lib.rs` checks is listed everywhere it must be.
#[cfg(test)]
pub const COMMANDS: &[&str] = &["set_window_theme"];

/// What the user chose in Settings.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum ThemeChoice {
  /// As Windows is, also when that changes.
  System,
  Light,
  Dark,
}

impl ThemeChoice {
  /// The theme to ask Tauri for: none follows Windows.
  fn theme(self) -> Option<Theme> {
    match self {
      Self::System => None,
      Self::Light => Some(Theme::Light),
      Self::Dark => Some(Theme::Dark),
    }
  }
}

/// Gives the window the user's theme. Not async, so it runs on the main thread, where the window has changed by the time
/// the page gets its answer. The background follows in `on_theme_changed`. The window may have waited for this to be shown.
#[tauri::command]
pub fn set_window_theme<R: Runtime>(
  theme: ThemeChoice,
  window: WebviewWindow<R>,
  launch: State<'_, Arc<Launch>>,
) -> tauri::Result<()> {
  let set = window.set_theme(theme.theme());
  launch.theme_told(&window);
  set
}

/// The window's theme is another one now, because the user chose it or, under System, because Windows changed.
pub fn on_theme_changed<R: Runtime>(window: &WebviewWindow<R>, theme: Theme) {
  let _ = window.set_background_color(Some(background(theme)));
}

/// The colour behind the page, seen before it is drawn: `--color-bg` in `src/ui/styles/tokens.css`.
fn background(theme: Theme) -> Color {
  match theme {
    Theme::Dark => Color(0x15, 0x19, 0x1e, 0xff),
    _ => Color(0xff, 0xff, 0xff, 0xff),
  }
}

#[cfg(test)]
mod tests {
  use super::*;
  use serde_json::{Value, json};

  fn hex(theme: Theme) -> String {
    let Color(red, green, blue, alpha) = background(theme);
    assert_eq!(alpha, 0xff);
    format!("#{red:02x}{green:02x}{blue:02x}")
  }

  #[test]
  fn takes_the_pages_three_choices() {
    for (sent, theme) in [("system", None), ("light", Some(Theme::Light)), ("dark", Some(Theme::Dark))] {
      let choice: ThemeChoice = serde_json::from_value(json!(sent)).unwrap();
      assert_eq!(choice.theme(), theme, "{sent}");
    }
  }

  #[test]
  fn refuses_anything_else() {
    for sent in [json!("blue"), json!("Dark"), json!(""), json!(null), json!(1)] {
      assert!(serde_json::from_value::<ThemeChoice>(sent.clone()).is_err(), "{sent}");
    }
  }

  #[test]
  fn the_backgrounds_are_the_pages() {
    let tokens = include_str!("../../src/ui/styles/tokens.css");
    let expected = format!("--color-bg: light-dark({}, {});", hex(Theme::Light), hex(Theme::Dark));
    assert!(tokens.contains(&expected), "tokens.css has no `{expected}`");
  }

  /// `set_theme` changes nothing when the window already has the theme, so the window must start as `background` has it.
  #[test]
  fn the_window_starts_light() {
    let config: Value = serde_json::from_str(include_str!("../tauri.conf.json")).unwrap();
    for window in config["app"]["windows"].as_array().unwrap() {
      assert_eq!(window["theme"], json!("Light"));
      assert_eq!(window["backgroundColor"], json!(hex(Theme::Light)));
    }
  }
}
