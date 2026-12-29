//! The recording: chosen in Rust, handed to the page as a real `File` (DECISIONS.md D53).
//!
//! The engine needs the recording's path, and the page's `File` has none. So in the desktop app Rust chooses the
//! file, with Windows' own Open dialog or a native drop on the window (`dragDropEnabled: true`). It keeps the path
//! under a token and gives the page the file through WebView2: a read-only `FileSystemFileHandle`
//! (`CreateWebFileSystemFileHandle`) posted with `PostWebMessageAsJsonWithAdditionalObjects`. The page calls
//! `getFile()` on it and has a disk-backed `File` for playback, the duration probe and an ElevenLabs upload, as before.
//! `stt_start` then takes the token, so the page never names a path.
//!
//! Several files chosen or dropped together go in one message, their tokens and handles in the same order, so the page
//! knows they belong together (DECISIONS.md D92). All of them are handed over, or none.
//!
//! WebView2 can refuse the handover (a runtime too old for these calls). The Open dialog's command then fails; a drop
//! is reported with a plain message, which every WebView2 runtime can post. WebView2 doesn't look at the files
//! themselves: one that is gone fails in the page's `getFile()`, one that another program has locked fails when it is
//! read, and a folder would arrive as an empty file.
//!
//! (The other way round, the page posting its File to Rust, doesn't work here: wry's message handler runs first and
//! fails on every message that isn't a string, which stops WebView2 calling any later handler. Phase 34, step 2.)

use serde::Serialize;
use serde_json::json;
use std::collections::hash_map::RandomState;
use std::ffi::OsStr;
use std::hash::BuildHasher;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant, SystemTime};
use tauri::{DragDropEvent, Runtime, State, WebviewWindow};

/// What the page's messages are tagged with.
pub const RECORDING_KIND: &str = "describe.recording";
pub const DRAG_KIND: &str = "describe.drag";
pub const DROP_FAILED_KIND: &str = "describe.drop-failed";
/// How long a chosen recording stays usable by its token. Their number has no limit: with one, files that the page refuses
/// after they are remembered here would push out the ones on Setup. Each costs only a token and a path, and takes a choice
/// or a drop by the user.
const KEEP_FOR: Duration = Duration::from_secs(24 * 60 * 60);
/// At most this many files are taken at once, as `domain/sessionSource.ts` `MAX_SESSION_FILES`.
/// `scripts/rustConstants.spec.ts` compares the two.
const MAX_CHOSEN: usize = 20;

/// The extensions the Open dialog lists first, as `domain/filecheck.ts` `KNOWN_MEDIA_EXTENSIONS` (plus `amr`, which
/// Media Foundation reads). `scripts/rustConstants.spec.ts` compares the two.
pub const MEDIA_EXTENSIONS: &[&str] =
  &["mp3", "m4a", "wav", "aac", "flac", "ogg", "opus", "webm", "mp4", "mov", "mkv", "wma", "aiff", "amr"];

/// Its command, for `build.rs` and the invoke handler in `lib.rs`. The page has called it this since Phase 34, though every
/// provider's recording comes from it.
pub const COMMANDS: &[&str] = &["stt_choose_recording"];

/// What went wrong, for the page's message.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "kebab-case")]
pub enum RecordingErrorKind {
  /// The one file, or the dialog itself.
  Recording,
  /// One or more of several files, so none of them was taken.
  Recordings,
  /// More than `MAX_CHOSEN` files.
  TooMany,
}

/// The recordings couldn't be chosen or handed to the page.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub struct RecordingError {
  pub kind: RecordingErrorKind,
  pub detail: String,
}

impl RecordingError {
  /// A failure that concerns `files` files.
  fn of(files: usize, detail: impl Into<String>) -> Self {
    let kind = if files > 1 { RecordingErrorKind::Recordings } else { RecordingErrorKind::Recording };
    Self { kind, detail: detail.into() }
  }
}

/// A file on its way to the page, and the token it will be known by there.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Chosen {
  pub token: String,
  pub path: PathBuf,
}

impl Chosen {
  pub fn new(path: PathBuf) -> Self {
    Self { token: new_token(), path }
  }
}

struct Entry {
  chosen: Chosen,
  at: Instant,
}

/// The recordings chosen in this session, by token.
#[derive(Default)]
pub struct Recordings {
  entries: Mutex<Vec<Entry>>,
}

impl Recordings {
  /// Remembers these by their tokens. Called once WebView2 has taken the files, so a handover that fails leaves no token.
  pub fn remember(&self, chosen: Vec<Chosen>) {
    self.remember_at(chosen, Instant::now());
  }

  fn remember_at(&self, chosen: Vec<Chosen>, now: Instant) {
    let mut entries = self.entries.lock().unwrap_or_else(|e| e.into_inner());
    entries.retain(|e| now.duration_since(e.at) < KEEP_FOR);
    entries.extend(chosen.into_iter().map(|chosen| Entry { chosen, at: now }));
  }

  /// The path chosen under `token`. A recording can be transcribed again (Try again), so it isn't removed.
  pub fn path(&self, token: &str) -> Option<PathBuf> {
    self.path_at(token, Instant::now())
  }

  fn path_at(&self, token: &str, now: Instant) -> Option<PathBuf> {
    let entries = self.entries.lock().unwrap_or_else(|e| e.into_inner());
    entries
      .iter()
      .find(|e| e.chosen.token == token && now.duration_since(e.at) < KEEP_FOR)
      .map(|e| e.chosen.path.clone())
  }
}

/// 32 hex digits. Not a secret (every script in the page is the app's), only a name for a path the page can't see.
pub fn new_token() -> String {
  static COUNTER: AtomicU64 = AtomicU64::new(0);
  let n = COUNTER.fetch_add(1, Ordering::Relaxed);
  let t = SystemTime::now().duration_since(SystemTime::UNIX_EPOCH).map(|d| d.as_nanos()).unwrap_or(0);
  let state = RandomState::new();
  format!("{:016x}{:016x}", state.hash_one((n, t, 1u8)), state.hash_one((n, t, 2u8)))
}

/// A token as `new_token` makes it.
pub fn is_token(token: &str) -> bool {
  token.len() == 32 && token.bytes().all(|b| b.is_ascii_hexdigit())
}

/// A path the dialog or a drop gave: an existing file, or nothing.
pub fn usable(path: &Path) -> Option<PathBuf> {
  (path.is_absolute() && path.is_file()).then(|| path.to_path_buf())
}

/// The files of one choice, in its order. If there are too many or one isn't usable, none is taken: a recording that is
/// left out must not go unnoticed.
fn checked(paths: Vec<PathBuf>) -> Result<Vec<Chosen>, RecordingError> {
  let files = paths.len();
  if files > MAX_CHOSEN {
    let detail = format!("{files} files, and the most is {MAX_CHOSEN}");
    return Err(RecordingError { kind: RecordingErrorKind::TooMany, detail });
  }
  paths
    .iter()
    .map(|path| usable(path).map(Chosen::new).ok_or_else(|| RecordingError::of(files, "not a file")))
    .collect()
}

/// The files of one drop, as `checked`. Folders dropped with them don't count.
fn checked_drop(paths: &[PathBuf]) -> Result<Vec<Chosen>, RecordingError> {
  checked(paths.iter().filter(|path| !path.is_dir()).cloned().collect())
}

/// The message posted with the chosen recordings. `at` is where they were dropped, in CSS pixels, or `None` for the
/// dialog.
fn recording_message(chosen: &[Chosen], at: Option<(f64, f64)>) -> String {
  let tokens: Vec<&str> = chosen.iter().map(|c| c.token.as_str()).collect();
  match at {
    Some((x, y)) => json!({ "kind": RECORDING_KIND, "tokens": tokens, "via": "drop", "x": x, "y": y }),
    None => json!({ "kind": RECORDING_KIND, "tokens": tokens, "via": "dialog" }),
  }
  .to_string()
}

/// The message posted while a file is dragged over the window, and when it leaves.
pub fn drag_message(over: bool) -> String {
  json!({ "kind": DRAG_KIND, "over": over }).to_string()
}

/// The message posted when the dropped files couldn't be handed to the page: where they were dropped, and why.
fn drop_failed_message((x, y): (f64, f64), error: &RecordingError) -> String {
  json!({ "kind": DROP_FAILED_KIND, "x": x, "y": y, "reason": error.kind, "detail": error.detail }).to_string()
}

/// Whether WebView2 took the files `native::post_files` posted: the error's detail if not. The receiver disconnects
/// without a value if the closure never ran (the web view was gone).
pub type Posted = std::sync::mpsc::Receiver<Result<(), String>>;

/// A debug build can name the files the dialog would return (`DESCRIBE_STT_PICK`, separated by `;`), so CDP can drive
/// Choose file. Empty is a cancel.
fn picked_for_tests(multiple: bool) -> Option<Vec<PathBuf>> {
  if !cfg!(debug_assertions) {
    return None;
  }
  std::env::var_os("DESCRIBE_STT_PICK").map(|value| picked_paths(&value, multiple))
}

/// A path with a `;` in it needs double quotes. Without `multiple` only the first counts, as the dialog returns one.
fn picked_paths(value: &OsStr, multiple: bool) -> Vec<PathBuf> {
  let most = if multiple { usize::MAX } else { 1 };
  std::env::split_paths(value).filter(|path| !path.as_os_str().is_empty()).take(most).collect()
}

/// Shows Windows' Open dialog, for one file or for `multiple`, and hands what was chosen to the page. Returns the tokens
/// once WebView2 has taken the files, in the message's order, or none if the user cancelled. Fails if there are too many
/// files or one of them couldn't be handed over: then the page gets none.
#[tauri::command]
pub async fn stt_choose_recording<R: Runtime>(
  window: WebviewWindow<R>,
  recordings: State<'_, Arc<Recordings>>,
  multiple: bool,
) -> Result<Vec<String>, RecordingError> {
  let paths = match picked_for_tests(multiple) {
    Some(paths) => paths,
    None => choose(&window, multiple).await?,
  };
  let chosen = checked(paths)?;
  if chosen.is_empty() {
    return Ok(Vec::new());
  }
  let posted = hand_over(&window, &chosen, None)?;
  let files = chosen.len();
  tauri::async_runtime::spawn_blocking(move || handed_over(&posted, files))
    .await
    .map_err(|e| RecordingError::of(files, format!("{NOT_HANDED_OVER}: {e}")))??;
  let tokens = chosen.iter().map(|c| c.token.clone()).collect();
  recordings.remember(chosen);
  Ok(tokens)
}

// ---- Choosing and dropping the recordings ----

#[cfg(windows)]
async fn choose<R: Runtime>(window: &WebviewWindow<R>, multiple: bool) -> Result<Vec<PathBuf>, RecordingError> {
  let owner = window.hwnd().map(|h| h.0 as isize).unwrap_or(0);
  tauri::async_runtime::spawn_blocking(move || native::choose(owner, multiple))
    .await
    .map_err(|e| RecordingError::of(1, e.to_string()))?
    .map_err(|e| RecordingError::of(1, format!("the Open dialog failed: {e}")))
}

#[cfg(not(windows))]
async fn choose<R: Runtime>(_window: &WebviewWindow<R>, _multiple: bool) -> Result<Vec<PathBuf>, RecordingError> {
  Ok(Vec::new())
}

/// What `handed_over` reports, before the reason.
const NOT_HANDED_OVER: &str = "couldn't hand the file to the page";

/// Posts the files to the page. `Err` only if the message couldn't be sent to the main thread at all; whether WebView2
/// took the files comes back on the receiver (`handed_over`).
#[cfg(windows)]
fn hand_over<R: Runtime>(
  window: &WebviewWindow<R>,
  chosen: &[Chosen],
  at: Option<(f64, f64)>,
) -> Result<Posted, RecordingError> {
  let paths = chosen.iter().map(|c| c.path.clone()).collect();
  native::post_files(window, recording_message(chosen, at), paths)
    .map_err(|e| RecordingError::of(chosen.len(), format!("{NOT_HANDED_OVER}: {e}")))
}

#[cfg(not(windows))]
fn hand_over<R: Runtime>(
  _window: &WebviewWindow<R>,
  _chosen: &[Chosen],
  _at: Option<(f64, f64)>,
) -> Result<Posted, RecordingError> {
  let (done, posted) = std::sync::mpsc::sync_channel(1);
  let _ = done.send(Ok(()));
  Ok(posted)
}

/// Waits for WebView2 to take the `files` files that `hand_over` posted. Not on the main thread, which does the posting.
fn handed_over(posted: &Posted, files: usize) -> Result<(), RecordingError> {
  posted
    .recv()
    .unwrap_or_else(|_| Err("the window was gone".to_owned()))
    .map_err(|detail| RecordingError::of(files, format!("{NOT_HANDED_OVER}: {detail}")))
}

/// Hands the files of a drop to the page. Not on the main thread, as `handed_over`.
#[cfg(windows)]
fn take_drop<R: Runtime>(
  window: &WebviewWindow<R>,
  recordings: &Recordings,
  paths: &[PathBuf],
  at: (f64, f64),
) -> Result<(), RecordingError> {
  let chosen = checked_drop(paths)?;
  if chosen.is_empty() {
    return Ok(()); // only folders
  }
  handed_over(&hand_over(window, &chosen, Some(at))?, chosen.len())?;
  recordings.remember(chosen);
  Ok(())
}

/// Files dragged onto the window (`dragDropEnabled: true`, so the page's own drop events don't fire). The page hears
/// when a drag is over the window, and gets the dropped files with where they landed, to check it against its zone, or a
/// `describe.drop-failed` message saying why it gets none.
pub fn on_drag_drop<R: Runtime>(window: &WebviewWindow<R>, recordings: &Arc<Recordings>, event: &DragDropEvent) {
  #[cfg(windows)]
  {
    let post = |over: bool| {
      let _ = native::post(window, drag_message(over));
    };
    match event {
      DragDropEvent::Enter { .. } => post(true),
      DragDropEvent::Leave => post(false),
      DragDropEvent::Drop { paths, position } => {
        post(false);
        let scale = window.scale_factor().unwrap_or(1.0);
        let at = (position.x / scale, position.y / scale);
        // This is the main thread, which posts the files. Looking at them (a slow network folder) and waiting for the
        // result is done elsewhere.
        let (window, recordings, paths) = (window.clone(), Arc::clone(recordings), paths.clone());
        tauri::async_runtime::spawn_blocking(move || {
          if let Err(error) = take_drop(&window, &recordings, &paths, at) {
            let _ = native::post(&window, drop_failed_message(at, &error));
          }
        });
      }
      _ => {}
    }
  }
  #[cfg(not(windows))]
  let _ = (window, recordings, event);
}

#[cfg(windows)]
mod native {
  //! Windows' Open dialog, and WebView2's file handles.
  use super::{MEDIA_EXTENSIONS, Posted};
  use crate::shared::detail::without_paths;
  use std::ffi::OsString;
  use std::os::windows::ffi::OsStringExt;
  use std::path::PathBuf;
  use webview2_com::Microsoft::Web::WebView2::Win32::{
    COREWEBVIEW2_FILE_SYSTEM_HANDLE_PERMISSION_READ_ONLY, ICoreWebView2_23, ICoreWebView2Environment14,
    ICoreWebView2ObjectCollection, ICoreWebView2ObjectCollectionView,
  };
  use windows::Win32::Foundation::HWND;
  use windows::Win32::System::Com::{
    CLSCTX_INPROC_SERVER, COINIT_APARTMENTTHREADED, CoCreateInstance, CoInitializeEx, CoTaskMemFree, CoUninitialize,
  };
  use windows::Win32::UI::Shell::Common::COMDLG_FILTERSPEC;
  use windows::Win32::UI::Shell::{
    FOS_ALLOWMULTISELECT, FOS_FILEMUSTEXIST, FOS_FORCEFILESYSTEM, FileOpenDialog, IFileOpenDialog, SIGDN_FILESYSPATH,
  };
  use windows::core::{HSTRING, IUnknown, Interface, PCWSTR};

  /// Shows Windows' Open dialog, owned by `owner` (as a raw HWND, so it can cross threads), on a thread of its own
  /// with a single-threaded apartment. Empty if the user cancels.
  pub fn choose(owner: isize, multiple: bool) -> windows::core::Result<Vec<PathBuf>> {
    std::thread::spawn(move || {
      // SAFETY: COM is initialised for this thread only, and everything it creates is dropped before uninitialising.
      unsafe {
        let initialised = CoInitializeEx(None, COINIT_APARTMENTTHREADED).is_ok();
        let result = show(HWND(owner as *mut core::ffi::c_void), multiple);
        if initialised {
          CoUninitialize();
        }
        result
      }
    })
    .join()
    .unwrap_or(Ok(Vec::new()))
  }

  unsafe fn show(owner: HWND, multiple: bool) -> windows::core::Result<Vec<PathBuf>> {
    let media = MEDIA_EXTENSIONS.iter().map(|e| format!("*.{e}")).collect::<Vec<_>>().join(";");
    let (media_name, media_spec) = (HSTRING::from("Audio and video files"), HSTRING::from(media));
    let (all_name, all_spec) = (HSTRING::from("All files"), HSTRING::from("*.*"));
    let filters = [
      COMDLG_FILTERSPEC { pszName: PCWSTR(media_name.as_ptr()), pszSpec: PCWSTR(media_spec.as_ptr()) },
      COMDLG_FILTERSPEC { pszName: PCWSTR(all_name.as_ptr()), pszSpec: PCWSTR(all_spec.as_ptr()) },
    ];
    // SAFETY: plain COM calls; the strings outlive the dialog.
    unsafe {
      let dialog: IFileOpenDialog = CoCreateInstance(&FileOpenDialog, None, CLSCTX_INPROC_SERVER)?;
      dialog.SetFileTypes(&filters)?;
      let mut options = dialog.GetOptions()? | FOS_FILEMUSTEXIST | FOS_FORCEFILESYSTEM;
      if multiple {
        options |= FOS_ALLOWMULTISELECT;
      }
      dialog.SetOptions(options)?;
      if dialog.Show(Some(owner)).is_err() {
        return Ok(Vec::new()); // cancelled (or the dialog couldn't open, which Show reports the same way)
      }
      // GetResults has the one file too, without FOS_ALLOWMULTISELECT.
      let results = dialog.GetResults()?;
      (0..results.GetCount()?)
        .map(|index| {
          let name = results.GetItemAt(index)?.GetDisplayName(SIGDN_FILESYSPATH)?;
          let path = PathBuf::from(OsString::from_wide(name.as_wide()));
          CoTaskMemFree(Some(name.0 as *const core::ffi::c_void));
          Ok(path)
        })
        .collect()
    }
  }

  /// Posts `json` to the page with a read-only handle to each of `paths`, in their order, on the main thread
  /// (`with_webview`). That runs later unless this is the main thread, and its result comes back on the receiver, with
  /// the paths left out of the detail. If one file fails, nothing is posted.
  pub fn post_files<R: tauri::Runtime>(
    window: &tauri::WebviewWindow<R>,
    json: String,
    paths: Vec<PathBuf>,
  ) -> tauri::Result<Posted> {
    let (done, posted_rx) = std::sync::mpsc::sync_channel(1);
    window.with_webview(move |platform| {
      // SAFETY: the environment and the web view live as long as the window; the handles and collection are COM
      // objects WebView2 makes and keeps.
      let posted = unsafe {
        (|| -> windows::core::Result<()> {
          let environment = platform.environment().cast::<ICoreWebView2Environment14>()?;
          let mut items = paths
            .iter()
            .map(|path| {
              let path = HSTRING::from(path.as_os_str());
              let handle = environment
                .CreateWebFileSystemFileHandle(&path, COREWEBVIEW2_FILE_SYSTEM_HANDLE_PERMISSION_READ_ONLY)?;
              Ok(Some(handle.cast::<IUnknown>()?))
            })
            .collect::<windows::core::Result<Vec<_>>>()?;
          let mut collection: Option<ICoreWebView2ObjectCollection> = None;
          environment.CreateObjectCollection(items.len() as u32, items.as_mut_ptr(), &mut collection)?;
          let collection = collection.ok_or_else(windows::core::Error::empty)?;
          let core = platform.controller().CoreWebView2()?.cast::<ICoreWebView2_23>()?;
          core.PostWebMessageAsJsonWithAdditionalObjects(
            &HSTRING::from(json),
            &collection.cast::<ICoreWebView2ObjectCollectionView>()?,
          )
        })()
      };
      let _ = done.send(posted.map_err(|error| without_paths(&error.to_string(), &paths, "<recording>")));
    })?;
    Ok(posted_rx)
  }

  /// Posts `json` to the page with nothing attached.
  pub fn post<R: tauri::Runtime>(window: &tauri::WebviewWindow<R>, json: String) -> tauri::Result<()> {
    window.with_webview(move |platform| {
      // SAFETY: as in post_files.
      let posted = unsafe {
        platform.controller().CoreWebView2().and_then(|core| core.PostWebMessageAsJson(&HSTRING::from(json)))
      };
      if let Err(error) = posted {
        eprintln!("DeScribe: couldn't post to the page: {error}");
      }
    })
  }
}

#[cfg(test)]
mod tests {
  use super::*;

  #[test]
  fn tokens_are_new_and_well_formed() {
    let (a, b) = (new_token(), new_token());
    assert!(is_token(&a) && is_token(&b));
    assert_ne!(a, b);
    assert!(!is_token("../../etc/passwd"));
    assert!(!is_token(&a[..31]));
  }

  fn chosen(paths: impl IntoIterator<Item = String>) -> Vec<Chosen> {
    paths.into_iter().map(|path| Chosen::new(PathBuf::from(path))).collect()
  }

  fn parsed(message: &str) -> serde_json::Value {
    serde_json::from_str(message).unwrap()
  }

  #[test]
  fn a_recording_stays_usable_for_another_run() {
    let recordings = Recordings::default();
    let one = Chosen::new(PathBuf::from(r"C:\a.wav"));
    recordings.remember(vec![one.clone()]);
    assert_eq!(recordings.path(&one.token), Some(one.path.clone()));
    assert_eq!(recordings.path(&one.token), Some(one.path));
    assert_eq!(recordings.path(&new_token()), None);
  }

  #[test]
  fn later_choices_push_out_no_recording() {
    let recordings = Recordings::default();
    let choices: Vec<Vec<Chosen>> =
      (0..51).map(|choice| chosen((0..MAX_CHOSEN).map(|i| format!(r"C:\{choice}\{i}.wav")))).collect();
    for choice in &choices {
      recordings.remember(choice.clone());
    }
    assert!(choices.iter().flatten().all(|c| recordings.path(&c.token).as_ref() == Some(&c.path)));
  }

  #[test]
  fn forgets_a_recording_after_a_day() {
    let recordings = Recordings::default();
    let (old, new) = (Chosen::new(PathBuf::from(r"C:\old.wav")), Chosen::new(PathBuf::from(r"C:\new.wav")));
    let chosen_at = Instant::now();
    let a_day_later = chosen_at + KEEP_FOR;
    recordings.remember_at(vec![old.clone()], chosen_at);
    assert_eq!(recordings.path_at(&old.token, a_day_later - Duration::from_secs(1)), Some(old.path));
    assert_eq!(recordings.path_at(&old.token, a_day_later), None);

    recordings.remember_at(vec![new.clone()], a_day_later);
    assert_eq!(recordings.path_at(&new.token, a_day_later), Some(new.path));
    assert_eq!(recordings.entries.lock().unwrap().len(), 1, "the old one is gone, not only hidden");
  }

  #[test]
  fn accepts_only_an_existing_absolute_file() {
    let here = std::env::current_exe().unwrap();
    assert_eq!(usable(&here), Some(here.clone()));
    assert_eq!(usable(Path::new("relative.wav")), None);
    assert_eq!(usable(here.parent().unwrap()), None);
  }

  #[test]
  fn takes_every_file_of_a_choice_or_none() {
    let here = std::env::current_exe().unwrap();
    let folder = here.parent().unwrap().to_path_buf();
    let gone = folder.join("gone.wav");

    let twice = checked(vec![here.clone(), here.clone()]).unwrap();
    assert_eq!(twice.iter().map(|c| &c.path).collect::<Vec<_>>(), [&here, &here]);
    assert_ne!(twice[0].token, twice[1].token);
    assert_eq!(checked(vec![]), Ok(vec![]));

    assert_eq!(checked(vec![gone.clone()]).unwrap_err().kind, RecordingErrorKind::Recording);
    assert_eq!(checked(vec![here.clone(), gone.clone()]).unwrap_err().kind, RecordingErrorKind::Recordings);
    assert_eq!(checked(vec![here.clone(), folder.clone()]).unwrap_err().kind, RecordingErrorKind::Recordings);
    // A drop leaves folders out, but not a file that is gone.
    assert_eq!(checked_drop(&[folder.clone(), here.clone()]).unwrap().len(), 1);
    assert_eq!(checked_drop(std::slice::from_ref(&folder)), Ok(vec![]));
    assert_eq!(checked_drop(&[folder, here, gone]).unwrap_err().kind, RecordingErrorKind::Recordings);
  }

  #[test]
  fn refuses_more_files_than_a_session_has() {
    let here = std::env::current_exe().unwrap();
    let mut paths = vec![here.clone(); MAX_CHOSEN];
    assert_eq!(checked(paths.clone()).unwrap().len(), MAX_CHOSEN);
    paths.push(here.parent().unwrap().to_path_buf());
    assert_eq!(checked_drop(&paths).unwrap().len(), MAX_CHOSEN, "a folder doesn't count");
    paths.push(here);
    assert_eq!(checked_drop(&paths).unwrap_err().kind, RecordingErrorKind::TooMany);
  }

  #[test]
  fn a_debug_build_can_name_several_files() {
    let picked = |value: &str, multiple| picked_paths(OsStr::new(value), multiple);
    let (a, b) = (PathBuf::from(r"C:\a.wav"), PathBuf::from(r"C:\b;c.wav"));
    assert_eq!(picked(r#"C:\a.wav;"C:\b;c.wav";"#, true), [a.clone(), b]);
    assert_eq!(picked(r"C:\a.wav;C:\b.wav", false), [a]);
    assert!(picked("", true).is_empty());
  }

  #[test]
  fn messages_say_how_the_files_came() {
    let files = chosen([r"C:\b.wav".to_owned(), r"C:\a.wav".to_owned()]);
    let tokens = [&files[0].token, &files[1].token];
    let dialog = parsed(&recording_message(&files, None));
    assert_eq!(dialog, json!({ "kind": "describe.recording", "tokens": tokens, "via": "dialog" }));
    let drop = parsed(&recording_message(&files[..1], Some((10.5, 20.0))));
    assert_eq!(
      drop,
      json!({ "kind": "describe.recording", "tokens": [tokens[0]], "via": "drop", "x": 10.5, "y": 20.0 })
    );
    assert_eq!(parsed(&drag_message(true))["over"], true);
  }

  #[test]
  fn a_failed_drop_says_why() {
    let reason = |kind| {
      let error = RecordingError { kind, detail: "why".into() };
      parsed(&drop_failed_message((10.5, 20.0), &error))
    };
    assert_eq!(
      reason(RecordingErrorKind::TooMany),
      json!({ "kind": "describe.drop-failed", "x": 10.5, "y": 20.0, "reason": "too-many", "detail": "why" })
    );
    assert_eq!(reason(RecordingErrorKind::Recording)["reason"], "recording");
    assert_eq!(reason(RecordingErrorKind::Recordings)["reason"], "recordings");
  }

  #[test]
  fn choosing_waits_for_webview2_to_take_the_files() {
    let posted = |result: Option<Result<(), String>>| {
      let (done, posted) = std::sync::mpsc::sync_channel(1);
      if let Some(result) = result {
        done.send(result).unwrap();
      }
      posted // `done` is dropped here, as when the closure never ran
    };
    assert_eq!(handed_over(&posted(Some(Ok(()))), 1), Ok(()));
    let refused =
      handed_over(&posted(Some(Err("No such interface supported (0x80004002)".into()))), 1).unwrap_err();
    assert_eq!(refused.kind, RecordingErrorKind::Recording);
    assert_eq!(refused.detail, "couldn't hand the file to the page: No such interface supported (0x80004002)");
    let gone = handed_over(&posted(None), 3).unwrap_err();
    assert_eq!(gone.kind, RecordingErrorKind::Recordings);
    assert_eq!(gone.detail, "couldn't hand the file to the page: the window was gone");
  }
}
