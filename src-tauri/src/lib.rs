mod app_folder;
mod close_guard;
// First, so its `sym!` macro is in scope in the engines' modules below.
#[macro_use]
mod dll;
mod own_page;
mod splash;
pub mod foundry;
pub mod keys;
pub mod llm;
pub mod packs;
pub mod shared;
pub mod stt;

use own_page::OwnPage;
use shared::recording::Recordings;
use splash::Splash;
use std::path::PathBuf;
use std::sync::Arc;
use std::sync::atomic::{AtomicBool, Ordering};
use std::time::Duration;
use tauri::webview::{NewWindowResponse, PageLoadEvent, PermissionKind, PermissionResponse, WebviewWindowBuilder};
use tauri::{Manager, Runtime, WebviewWindow, WindowEvent};

/// How long the splash may stay up if the page never reports that it has loaded.
const REVEAL_TIMEOUT: Duration = Duration::from_secs(15);

/// The handover from the splash to the main window, which stays hidden until the page has loaded (DECISIONS.md T20).
struct Launch {
  splash: Option<Splash>,
  shown: AtomicBool,
}

impl Launch {
  /// Shows the main window the first time only (F5 loads the page again), then closes the splash.
  fn reveal<R: Runtime>(&self, window: &WebviewWindow<R>) {
    if !self.shown.swap(true, Ordering::SeqCst) {
      let _ = window.show();
    }
    self.close_splash();
  }

  fn close_splash(&self) {
    if let Some(splash) = &self.splash {
      splash.close();
    }
  }
}

/// The installed (MSIX) app's own data folder, `%LOCALAPPDATA%\Packages\<family name>\LocalState`, which uninstalling
/// removes. `None` without package identity (`tauri dev`, the bare exe): the web view then keeps Tauri's default,
/// `%LOCALAPPDATA%\<identifier>`. WebView2's processes run outside the package, so they would write there too.
#[cfg(windows)]
fn package_data_dir() -> Option<PathBuf> {
  let folder = windows::Storage::ApplicationData::Current().ok()?.LocalFolder().ok()?;
  Some(PathBuf::from(folder.Path().ok()?.to_os_string()))
}

#[cfg(not(windows))]
fn package_data_dir() -> Option<PathBuf> {
  None
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
  let launch = Arc::new(Launch { splash: Splash::show(), shown: AtomicBool::new(false) });
  let stt = Arc::new(stt::Stt::default());
  let transcribing = Arc::clone(&stt);
  let recordings = Arc::new(Recordings::default());
  let dropped = Arc::clone(&recordings);
  let llm = Arc::new(llm::commands::Llm::default());
  let gemma = Arc::clone(&llm);
  // An idle Gemma on the card a transcription will use makes way, so its memory is free for the speech models (Phase 40,
  // decision 14).
  let making_way = Arc::clone(&llm);
  let before_card = Arc::new(stt::commands::BeforeCard(Box::new(move |device| {
    making_way.make_way_for(device);
  })));
  let foundry = Arc::new(foundry::Foundry::default());
  let converting = Arc::clone(&foundry);
  let keys = Arc::new(keys::Keys::new(keys::credentials::CredentialManager, keys::credentials::is_packaged()));
  let saving = Arc::clone(&keys);
  tauri::Builder::default()
    .manage(stt)
    .manage(recordings)
    .manage(before_card)
    .manage(llm)
    .manage(foundry)
    .manage(keys)
    .invoke_handler(tauri::generate_handler![
      shared::recording::stt_choose_recording,
      stt::commands::stt_status,
      stt::commands::stt_devices,
      stt::commands::stt_start,
      stt::commands::stt_cancel,
      close_guard::set_close_guard,
      stt::commands::stt_download,
      stt::commands::stt_download_cancel,
      stt::commands::stt_remove_models,
      llm::commands::llm_status,
      llm::commands::llm_download,
      llm::commands::llm_download_cancel,
      llm::commands::llm_remove_model,
      llm::commands::llm_generate,
      llm::commands::llm_cancel,
      foundry::commands::foundry_prepare,
      foundry::commands::foundry_read,
      foundry::commands::foundry_cancel,
      foundry::commands::foundry_release,
      keys::commands::keys_load,
      keys::commands::keys_save,
      keys::commands::keys_forget,
    ])
    .on_window_event(move |window, event| {
      // The app ends next: keys still being saved or deleted are waited for (keys/mod.rs), and the converted recordings
      // go with the window that had them (foundry/uploads.rs).
      if let WindowEvent::Destroyed = event {
        saving.closing();
        converting.closing();
      }
      let Some(webview) = window.app_handle().get_webview_window(window.label()) else { return };
      match event {
        WindowEvent::DragDrop(drop) => shared::recording::on_drag_drop(&webview, &dropped, drop),
        // Closing while DeScribe works asks first (close_guard.rs): a run, a download, a Gemma request running or
        // waiting (Phase 40, decision 14), a conversion for Foundry, or work the page reports. The workers die with
        // the app either way (their job objects, or their pipes to the app closing), and a download's .part file is
        // kept for the next attempt.
        WindowEvent::CloseRequested { api, .. } => {
          let busy = transcribing.is_busy() || gemma.is_busy() || converting.is_converting();
          if close_guard::CLOSE_GUARD.should_hold(&webview, busy) {
            api.prevent_close();
          }
        }
        _ => {}
      }
    })
    .setup(move |app| {
      // Partial downloads this build won't finish, of either pack (DECISIONS.md D54), off the main thread.
      std::thread::spawn(packs::clean_stale_parts_at_start);
      // Converted recordings a crash left behind.
      std::thread::spawn(foundry::uploads::sweep_at_start);
      // The window is made here from tauri.conf.json (where `create` is false) so it can handle new-window requests:
      // a link with target="_blank" opens in the default browser, where WebView2 would otherwise open nothing.
      let config = app
        .config()
        .app
        .windows
        .first()
        .ok_or("tauri.conf.json defines no window")?
        .clone();
      let mut window = WebviewWindowBuilder::from_config(app.handle(), &config)?;
      if let Some(dir) = package_data_dir() {
        window = window.data_directory(dir);
      }
      // Started before build(), which waits for WebView2: a hang there mustn't leave the splash up for good.
      let (handle, label, overdue) = (app.handle().clone(), config.label.clone(), Arc::clone(&launch));
      let reloaded = Arc::clone(app.state::<Arc<stt::Stt>>().inner());
      let reloaded_llm = Arc::clone(app.state::<Arc<llm::commands::Llm>>().inner());
      let reloaded_foundry = Arc::clone(app.state::<Arc<foundry::Foundry>>().inner());
      std::thread::spawn(move || {
        std::thread::sleep(REVEAL_TIMEOUT);
        match handle.get_webview_window(&label) {
          Some(window) => overdue.reveal(&window),
          None => overdue.close_splash(),
        }
      });
      let own = OwnPage::new(tauri::is_dev(), app.config().build.dev_url.as_ref());
      let own_asks = own.clone();
      let window = window
        // The window shows only the app's own page. A link out has target="_blank" and goes through on_new_window.
        .on_navigation(move |url| own.is(url))
        .on_page_load(move |window, payload| match payload.event() {
          PageLoadEvent::Finished => launch.reveal(&window),
          // F5 or a navigation: the page that held the close guard, and owned any local run, download, Gemma request
          // or converted recording, is gone. Gemma's model stays loaded, and an unticked API key stays in memory.
          PageLoadEvent::Started => {
            close_guard::CLOSE_GUARD.set(false);
            reloaded.cancel_any_run();
            reloaded.cancel_any_download();
            reloaded_llm.page_gone();
            reloaded_foundry.page_gone();
          }
        })
        // The user chose the folder in Windows' own picker, so the app grants access to it itself: WebView2's prompts
        // would name http://tauri.localhost and ask twice. Only for the app's own page: any other would get WebView2's
        // prompt. Every other permission keeps WebView2's default.
        .on_permission_request(move |webview, kind| match kind {
          PermissionKind::FileSystemAccess if webview.url().is_ok_and(|url| own_asks.is(&url)) => {
            PermissionResponse::Allow
          }
          _ => PermissionResponse::Default,
        })
        .on_new_window(|url, _features| {
          if matches!(url.scheme(), "http" | "https") {
            let _ = tauri_plugin_opener::open_url(url.as_str(), None::<&str>);
          }
          NewWindowResponse::Deny
        })
        .build()?;
      let _ = window;
      Ok(())
    })
    .run(tauri::generate_context!())
    .expect("error while building tauri application");
}

#[cfg(test)]
mod tests {
  use super::*;

  /// `build.rs`, the invoke handler and the capability each list every command, and the capability grants nothing else.
  #[test]
  fn the_command_lists_match() {
    let build = include_str!("../build.rs");
    let lib = include_str!("lib.rs");
    let modules = [
      ("shared::recording", shared::recording::COMMANDS),
      ("close_guard", close_guard::COMMANDS),
      ("stt::commands", stt::commands::COMMANDS),
      ("llm::commands", llm::commands::COMMANDS),
      ("foundry::commands", foundry::commands::COMMANDS),
      ("keys::commands", keys::commands::COMMANDS),
    ];
    let mut all = Vec::new();
    for (module, commands) in modules {
      for command in commands {
        assert!(build.contains(&format!("\"{command}\"")), "build.rs doesn't list {command}");
        assert!(lib.contains(&format!("{module}::{command},")), "lib.rs doesn't register {command}");
        all.push(format!("allow-{}", command.replace('_', "-")));
      }
    }
    let capability: serde_json::Value = serde_json::from_str(include_str!("../capabilities/default.json")).unwrap();
    let mut granted: Vec<String> = serde_json::from_value(capability["permissions"].clone()).unwrap();
    all.sort();
    granted.sort();
    assert_eq!(granted, all);
  }
}
