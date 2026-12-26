//! Which page the window may show: the app's own, and nothing else (audit SEC-4 of 23 December 2026). `lib.rs` refuses
//! every other navigation, and grants folder access only while the app's own page is the one showing.

use tauri::Url;

/// Where Tauri serves the bundled page on Windows (`useHttpsScheme` is off in tauri.conf.json).
const BUNDLED: &str = "http://tauri.localhost";

/// The address of the app's own page.
#[derive(Clone)]
pub struct OwnPage(Url);

impl OwnPage {
  /// The bundled page, or the dev server under `tauri dev` only: any other build, debug ones too, has the page inside.
  pub fn new(dev: bool, dev_url: Option<&Url>) -> Self {
    match dev_url {
      Some(url) if dev => Self(url.clone()),
      _ => Self(Url::parse(BUNDLED).expect("a valid address")),
    }
  }

  /// Whether `url` is on the app's own address: the same scheme, host and port. Not `Url::origin`, which also takes a
  /// `blob:` address made by the page for the page itself.
  pub fn is(&self, url: &Url) -> bool {
    url.scheme() == self.0.scheme()
      && url.host() == self.0.host()
      && url.port_or_known_default() == self.0.port_or_known_default()
  }
}

#[cfg(test)]
mod tests {
  use super::*;

  fn url(text: &str) -> Url {
    Url::parse(text).unwrap()
  }

  #[test]
  fn only_the_bundled_page_is_the_apps_own() {
    let own = OwnPage::new(false, Some(&url("http://localhost:5173")));
    for yes in ["http://tauri.localhost", "http://tauri.localhost/index.html?a=1#b", "http://TAURI.localhost:80/"] {
      assert!(own.is(&url(yes)), "{yes}");
    }
    for no in [
      "https://example.com/",
      "https://tauri.localhost/",
      "http://tauri.localhost:8080/",
      "http://tauri.localhost.example.com/",
      "http://tauri.localhost@example.com/",
      "http://ipc.localhost/",
      "http://localhost:5173/",
      "blob:http://tauri.localhost/6f1c",
      "data:text/html,hello",
      "file:///C:/page.html",
      "about:blank",
    ] {
      assert!(!own.is(&url(no)), "{no}");
    }
  }

  #[test]
  fn under_tauri_dev_only_the_dev_server_is() {
    let own = OwnPage::new(true, Some(&url("http://localhost:5173")));
    assert!(own.is(&url("http://localhost:5173/src/main.ts")));
    assert!(!own.is(&url("http://localhost:5174/")));
    assert!(!own.is(&url("http://tauri.localhost/")));
  }

  /// `BUNDLED` is `http`, so the window mustn't be switched to `https`: it would refuse its own page.
  #[test]
  fn the_window_is_served_over_http() {
    let config: serde_json::Value = serde_json::from_str(include_str!("../tauri.conf.json")).unwrap();
    for window in config["app"]["windows"].as_array().unwrap() {
      assert_ne!(window["useHttpsScheme"], serde_json::json!(true));
    }
  }
}
