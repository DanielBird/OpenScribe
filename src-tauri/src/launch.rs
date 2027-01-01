//! The handover from the splash to the main window (DECISIONS.md T20). The window stays hidden until the page has loaded
//! and has said which theme it has (`set_window_theme`): that reaches Rust a few milliseconds after the load does, and a
//! window shown in between would be light for a moment in a dark app (Phase 52).

use crate::splash::Splash;
use std::sync::Arc;
use std::sync::atomic::{AtomicBool, Ordering};
use std::time::Duration;
use tauri::{Runtime, WebviewWindow};

/// How long a page that has loaded may take to say its theme. One that can't is shown anyway: it may have failed.
const THEME_TIMEOUT: Duration = Duration::from_secs(1);

pub struct Launch {
  splash: Option<Splash>,
  steps: Steps,
}

impl Launch {
  pub fn new(splash: Option<Splash>) -> Self {
    Self { splash, steps: Steps::default() }
  }

  /// The page has loaded, also after F5.
  pub fn page_loaded<R: Runtime>(self: &Arc<Self>, window: &WebviewWindow<R>) {
    match self.steps.page_loaded() {
      Next::Reveal => self.reveal(window),
      Next::WaitForTheme => {
        let (launch, window) = (Arc::clone(self), window.clone());
        std::thread::spawn(move || {
          std::thread::sleep(THEME_TIMEOUT);
          launch.reveal(&window);
        });
      }
      Next::Nothing => {}
    }
  }

  /// The window has the page's theme, or couldn't be given it.
  pub fn theme_told<R: Runtime>(&self, window: &WebviewWindow<R>) {
    if self.steps.theme_told() == Next::Reveal {
      self.reveal(window);
    }
  }

  /// Shows the main window the first time only, then closes the splash.
  pub fn reveal<R: Runtime>(&self, window: &WebviewWindow<R>) {
    if self.steps.show() {
      let _ = window.show();
    }
    self.close_splash();
  }

  pub fn close_splash(&self) {
    if let Some(splash) = &self.splash {
      splash.close();
    }
  }
}

/// What to do after a step.
#[derive(Debug, PartialEq, Eq)]
enum Next {
  Reveal,
  WaitForTheme,
  Nothing,
}

/// What has happened so far, in any order.
#[derive(Default)]
struct Steps {
  loaded: AtomicBool,
  told: AtomicBool,
  shown: AtomicBool,
}

impl Steps {
  fn page_loaded(&self) -> Next {
    self.loaded.store(true, Ordering::SeqCst);
    if self.shown.load(Ordering::SeqCst) {
      Next::Nothing
    } else if self.told.load(Ordering::SeqCst) {
      Next::Reveal
    } else {
      Next::WaitForTheme
    }
  }

  fn theme_told(&self) -> Next {
    self.told.store(true, Ordering::SeqCst);
    if self.loaded.load(Ordering::SeqCst) && !self.shown.load(Ordering::SeqCst) { Next::Reveal } else { Next::Nothing }
  }

  /// Whether the window is to be shown now: the first time only.
  fn show(&self) -> bool {
    !self.shown.swap(true, Ordering::SeqCst)
  }
}

#[cfg(test)]
mod tests {
  use super::*;

  #[test]
  fn waits_for_both_in_either_order() {
    let load_first = Steps::default();
    assert_eq!(load_first.page_loaded(), Next::WaitForTheme);
    assert_eq!(load_first.theme_told(), Next::Reveal);

    let theme_first = Steps::default();
    assert_eq!(theme_first.theme_told(), Next::Nothing);
    assert_eq!(theme_first.page_loaded(), Next::Reveal);
  }

  /// The timeout, or the 15 seconds in `lib.rs`, can come before the theme.
  #[test]
  fn shows_the_window_once() {
    let steps = Steps::default();
    steps.page_loaded();
    assert!(steps.show());
    assert!(!steps.show());
    assert_eq!(steps.theme_told(), Next::Nothing);
    assert_eq!(steps.page_loaded(), Next::Nothing, "F5");
  }
}
