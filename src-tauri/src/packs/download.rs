//! Downloading a pack (DECISIONS.md D50, D51, D54): the speech models, or Gemma (Phase 40), only when the user clicks
//! the pack's **Download** in Settings.
//!
//! - Only the URLs in the pack's list, each pinned to a commit on huggingface.co (`packs::is_pinned`). Hugging Face
//!   hands the file on to a delivery host whose name changes, so redirects are followed by hand, over HTTPS only, and
//!   the file's size and SHA-256 decide whether it is accepted, not the host it came from.
//! - WinHTTP (Phase 33's D6): Windows' proxy settings, PAC included (`WINHTTP_ACCESS_TYPE_AUTOMATIC_PROXY`), and
//!   Windows' certificate store, where a company's inspecting CA lives. Revocation isn't checked
//!   (`WINHTTP_ENABLE_SSL_REVOCATION` is never set): the work laptop's network can't answer it (D5), and the pinned
//!   hash is the guarantee.
//! - WinHTTP's asynchronous mode (audit BUG-4 of 21 December 2026): it works on threads of its own and says when each
//!   step is done, and the download's thread waits for that or for a cancel. Only that thread uses or closes a handle.
//!   A synchronous request can't be stopped safely: Microsoft forbids closing its handle from another thread.
//! - Each file is written as `<file>.part`, checked, and only then given its name (decision 2). A `.part` is resumed
//!   with a Range request; a server that answers `200` starts the file again (decision 3, D5).
//! - Free space first: the bytes the files still need and the pack's margin (`Place::margin`), or `disk` before any
//!   request.
//! - One attempt: a failure ends it with a kind the page can word. No retries.
//! - Nothing about the user is sent. The request carries `DeScribe/<version>` as its user agent, and a detail names
//!   hosts and statuses, never a whole (signed) URL or a folder.

use super::files::{self as pack, FileState, PART};
use super::lock::{self, LockError, PackLock};
use super::{Listed, ModelDef, Place};
use crate::stt::error::without_path;
use serde::Serialize;
use std::io::{Read, Write};
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, AtomicU64, Ordering};
use std::sync::mpsc::Sender;
use std::sync::{Mutex, MutexGuard};
use std::time::{Duration, Instant};

/// More redirects than this is not a file server.
const MAX_HOPS: usize = 10;
/// Progress goes to the page at most this often.
const PROGRESS_EVERY: Duration = Duration::from_millis(250);

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "kebab-case")]
pub enum DownloadErrorKind {
  /// The network refused: 401, 403, 407, 451, an untrusted certificate, a web page or the wrong size, plain HTTP.
  Blocked,
  /// No connection, no name, a timeout, or the connection ended early (the `.part` is kept).
  Offline,
  /// 429 or a server error: try again later.
  Busy,
  /// Not enough space.
  Disk,
  /// A file couldn't be made, written, read back, renamed or deleted (held by another app, or no write access).
  Write,
  /// A complete file with the wrong hash (it is deleted).
  Mismatch,
  /// 404 or 410: this build's files aren't there any more.
  Gone,
  /// The user cancelled.
  Cancelled,
  /// A transcription or another download is running.
  InUse,
  /// Another open copy of the app is using, downloading or removing the pack (`lock.rs`).
  OtherWindow,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub struct DownloadError {
  pub kind: DownloadErrorKind,
  pub detail: String,
}

impl DownloadError {
  pub fn new(kind: DownloadErrorKind, detail: impl Into<String>) -> Self {
    Self { kind, detail: detail.into() }
  }
}

impl std::fmt::Display for DownloadError {
  fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
    write!(f, "{:?}: {}", self.kind, self.detail)
  }
}

impl std::error::Error for DownloadError {}

use DownloadErrorKind as Kind;

/// The download going now (or a removal, which holds the same place), as cancel and the status see it.
#[derive(Debug)]
pub struct Downloading {
  cancelled: AtomicBool,
  /// Wakes the download's thread while it waits for the network (none when no request is open).
  waiting: Mutex<Option<Sender<Event>>>,
  received: AtomicU64,
  total: u64,
  removal: bool,
}

impl Downloading {
  pub fn new(total: u64) -> Self {
    Self { cancelled: AtomicBool::new(false), waiting: Mutex::new(None), received: AtomicU64::new(0), total, removal: false }
  }

  /// A removal: refuses runs and downloads while it lasts, and is never reported as downloading.
  pub fn removal() -> Self {
    Self { removal: true, ..Self::new(0) }
  }

  pub fn is_removal(&self) -> bool {
    self.removal
  }

  /// Bytes of the whole download so far, and its total.
  pub fn progress(&self) -> (u64, u64) {
    (self.received.load(Ordering::SeqCst), self.total)
  }

  pub fn is_cancelled(&self) -> bool {
    self.cancelled.load(Ordering::SeqCst)
  }

  /// Stops the download: the flag ends the loops, and the event ends a wait for the network.
  pub fn cancel(&self) {
    self.cancelled.store(true, Ordering::SeqCst);
    if let Some(waiting) = self.waiting().as_ref() {
      let _ = waiting.send(Event::Cancelled);
    }
  }

  fn waiting(&self) -> MutexGuard<'_, Option<Sender<Event>>> {
    self.waiting.lock().unwrap_or_else(|e| e.into_inner())
  }
}

/// What ends the download thread's wait for the network.
#[derive(Debug)]
enum Event {
  /// The step WinHTTP was asked for is done; for a read, or a look at what has arrived, with its bytes.
  Done(u32),
  /// The step failed, with WinHTTP's code.
  Failed(u32),
  Cancelled,
}

pub struct Options<'a> {
  pub user_agent: String,
  /// Plain HTTP to 127.0.0.1: tests, and a debug build's test list. Never in a release.
  pub allow_loopback_http: bool,
  /// Free bytes on the drive that holds a folder (or the nearest one that exists).
  pub free_bytes: &'a dyn Fn(&Path) -> Option<u64>,
}

/// What the page is told: bytes of the whole download so far and its total, and, while a file that has arrived is
/// hashed, bytes of the whole download checked (files verified earlier count as checked).
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct Report {
  pub received: u64,
  pub total: u64,
  pub checked: Option<u64>,
}

/// Progress as bytes of the whole download, at most every `PROGRESS_EVERY`.
struct Progress<'a> {
  state: &'a Downloading,
  last: Option<Instant>,
  on_progress: &'a mut dyn FnMut(Report),
}

impl Progress<'_> {
  fn report(&mut self, received: u64, force: bool) {
    self.send(received, None, force);
  }

  /// A file is in (`received` counts it) and `checked` bytes of the download are hashed.
  fn checking(&mut self, received: u64, checked: u64, force: bool) {
    self.send(received, Some(checked), force);
  }

  fn send(&mut self, received: u64, checked: Option<u64>, force: bool) {
    self.state.received.store(received, Ordering::SeqCst);
    if force || self.last.is_none_or(|t| t.elapsed() >= PROGRESS_EVERY) {
      self.last = Some(Instant::now());
      (self.on_progress)(Report { received, total: self.state.total, checked });
    }
  }
}

/// Downloads every file of `def` that isn't already in `<root>/<id>/` and verified, then deletes the folders other
/// packs of its kind left. Refused while another copy of the app has the pack.
pub fn download(
  def: &dyn Listed,
  root: &Path,
  state: &Downloading,
  opts: &Options<'_>,
  on_progress: &mut dyn FnMut(Report),
) -> Result<(), DownloadError> {
  let place = def.place();
  let dir = root.join(def.id());
  let io = |what: &str, e: std::io::Error| io_error(place, root, what, &e);
  let _lock = lock_to_change(place, root)?;
  pack::claim(&dir, def).map_err(|e| io("making the folder", e))?;

  let receipt = pack::read_receipt(&dir);
  let mut todo = Vec::new();
  let mut done = 0u64;
  for model in def.models() {
    match pack::file_state(&dir, model, receipt.as_ref()) {
      FileState::Verified(entry) => {
        pack::record_verified(&dir, def, entry);
        done += model.bytes;
      }
      FileState::Wrong => {
        pack::delete(&dir.join(&model.file)).map_err(|e| io("deleting a damaged file", e))?;
        todo.push(model);
      }
      FileState::Absent => todo.push(model),
    }
  }
  let mut progress = Progress { state, last: None, on_progress };
  progress.report(done, true);

  if !todo.is_empty() {
    // What a `.part` already holds is on the disk: a resumed 14 GB file needs only the rest.
    let needed = todo.iter().map(|m| m.bytes - len_of(&part_of(&dir, m)).min(m.bytes)).sum::<u64>() + place.margin;
    if let Some(free) = (opts.free_bytes)(&dir)
      && free < needed
    {
      return Err(DownloadError::new(Kind::Disk, format!("{needed} bytes needed, {free} free")));
    }
    let session = http::Session::open(&opts.user_agent)?;
    for model in todo {
      if state.is_cancelled() {
        return Err(cancelled());
      }
      fetch(&session, def, model, &dir, root, state, opts, done, &mut progress)?;
      done += model.bytes;
    }
  }
  // Decision 5: another version's files go once these are in. Failing to delete them doesn't undo the download.
  let _ = pack::remove_other_packs(root, def);
  progress.report(done, true);
  Ok(())
}

/// **Remove** in Settings (`files::remove`). Refused while another copy of the app has the pack.
pub fn remove(def: &dyn Listed, root: &Path) -> Result<(), DownloadError> {
  let _lock = lock_to_change(def.place(), root)?;
  pack::remove(root, def).map_err(|e| io_error(def.place(), root, "removing", &e))
}

fn lock_to_change(place: &Place, root: &Path) -> Result<PackLock, DownloadError> {
  lock::to_change(root).map_err(|e| match e {
    LockError::Held => DownloadError::new(Kind::OtherWindow, "another copy of the app has the models"),
    LockError::Io(e) => io_error(place, root, "locking the folder", &e),
  })
}

fn cancelled() -> DownloadError {
  DownloadError::new(Kind::Cancelled, "cancelled")
}

/// A failed file operation under `root`, a pack's root: `disk` only when the disk (or the user's quota) is full,
/// `write` otherwise. The detail names the root as `<folder>`.
pub fn io_error(place: &Place, root: &Path, what: &str, e: &std::io::Error) -> DownloadError {
  use std::io::ErrorKind;
  // ERROR_DISK_FULL, ERROR_HANDLE_DISK_FULL.
  let full = matches!(e.raw_os_error(), Some(112 | 39)) || matches!(e.kind(), ErrorKind::StorageFull | ErrorKind::QuotaExceeded);
  let (kind, text) = if full { (Kind::Disk, format!("{what}: the disk is full")) } else { (Kind::Write, format!("{what}: {e}")) };
  DownloadError::new(kind, without_path(&text, root, &place.stand_in()))
}

fn part_of(dir: &Path, model: &ModelDef) -> PathBuf {
  dir.join(format!("{}{PART}", model.file))
}

fn len_of(path: &Path) -> u64 {
  std::fs::metadata(path).map(|m| m.len()).unwrap_or(0)
}

/// One file: the rest of its `.part`, then the checks, then its real name and its line in the receipt.
#[allow(clippy::too_many_arguments)]
fn fetch(
  session: &http::Session,
  def: &dyn Listed,
  model: &ModelDef,
  dir: &Path,
  root: &Path,
  state: &Downloading,
  opts: &Options<'_>,
  before: u64,
  progress: &mut Progress<'_>,
) -> Result<(), DownloadError> {
  let part = part_of(dir, model);
  let io = |what: &str, e: std::io::Error| io_error(def.place(), root, what, &e);
  let mut have = len_of(&part);
  if have > model.bytes {
    pack::delete(&part).map_err(|e| io("deleting a partial file", e))?;
    have = 0;
  }
  if have < model.bytes {
    receive(session, model, &part, have, def.place(), root, state, opts, before, progress)?;
  }

  let size = len_of(&part);
  if size < model.bytes {
    // WinHTTP reports a cut connection as the end of the body. The part is kept for the next attempt.
    return Err(DownloadError::new(Kind::Offline, format!("{}: the download stopped at {size} of {} bytes", model.file, model.bytes)));
  }
  if size > model.bytes {
    let _ = pack::delete(&part);
    return Err(DownloadError::new(Kind::Blocked, format!("{}: {size} bytes, expected {}", model.file, model.bytes)));
  }
  // The whole file is read again: about 6 s for Gemma's on a fast disk, a minute or more on a slow one. The page shows
  // the check's progress, and a cancel ends it (the `.part` is kept, complete, for the next attempt).
  let arrived = before + model.bytes;
  progress.checking(arrived, before, true);
  let sha256 = pack::sha256_with(&part, &mut |hashed| {
    progress.checking(arrived, before + hashed, false);
    !state.is_cancelled()
  })
  .map_err(|e| if state.is_cancelled() { cancelled() } else { io("reading the download", e) })?;
  if !sha256.eq_ignore_ascii_case(&model.sha256) {
    let _ = pack::delete(&part);
    return Err(DownloadError::new(Kind::Mismatch, format!("{}: SHA-256 {sha256}", model.file)));
  }
  let target = dir.join(&model.file);
  pack::delete(&target).map_err(|e| io("replacing the old file", e))?;
  std::fs::rename(&part, &target).map_err(|e| io("naming the file", e))?;
  if let Some(entry) = pack::entry_for(dir, model, sha256) {
    pack::record_verified(dir, def, entry);
  }
  progress.report(before + model.bytes, true);
  Ok(())
}

fn host_of(url: &tauri::Url) -> String {
  url.host_str().unwrap_or("?").to_owned()
}

/// Whether the app may request `url`: the listed URL first, and then any HTTPS URL a redirect names.
fn allowed(url: &tauri::Url, model: &ModelDef, opts: &Options<'_>, first: bool) -> Result<(), DownloadError> {
  let loopback = opts.allow_loopback_http && super::is_loopback_http(url.as_str());
  if first {
    if super::is_pinned(url.as_str(), &model.file) || loopback {
      return Ok(());
    }
    return Err(DownloadError::new(Kind::Gone, format!("{}: the list's URL isn't pinned", model.file)));
  }
  if url.scheme() == "https" || loopback {
    return Ok(());
  }
  Err(DownloadError::new(Kind::Blocked, format!("a redirect to plain HTTP at {}", host_of(url))))
}

/// The request and its redirects, then the body appended to (or replacing) the `.part`.
#[allow(clippy::too_many_arguments)]
fn receive(
  session: &http::Session,
  model: &ModelDef,
  part: &Path,
  have: u64,
  place: &Place,
  root: &Path,
  state: &Downloading,
  opts: &Options<'_>,
  before: u64,
  progress: &mut Progress<'_>,
) -> Result<(), DownloadError> {
  let range = (have > 0).then_some(have);
  let mut url = tauri::Url::parse(&model.url)
    .map_err(|_| DownloadError::new(Kind::Gone, format!("{}: the list's URL can't be read", model.file)))?;
  let mut hops: Vec<String> = Vec::new();
  let mut response = loop {
    if state.is_cancelled() {
      return Err(cancelled());
    }
    allowed(&url, model, opts, hops.is_empty())?;
    let response = session.get(&url, range, state).map_err(|e| e.at(&hops, &host_of(&url), state))?;
    hops.push(format!("{} {}", host_of(&url), response.head.status));
    if (300..400).contains(&response.head.status) {
      let Some(location) = response.head.location.clone() else {
        return Err(DownloadError::new(Kind::Blocked, format!("a redirect without a Location ({})", hops.join(" → "))));
      };
      if hops.len() >= MAX_HOPS {
        return Err(DownloadError::new(Kind::Blocked, format!("more than {MAX_HOPS} redirects")));
      }
      url = url
        .join(location.trim())
        .map_err(|_| DownloadError::new(Kind::Blocked, format!("an unreadable redirect ({})", hops.join(" → "))))?;
      continue;
    }
    break response;
  };
  let trail = hops.join(" → ");
  let head = &response.head;
  let fail = |kind, why: String| DownloadError::new(kind, format!("{}: {why} ({trail})", model.file));
  match head.status {
    200 | 206 => {}
    401 | 403 | 407 | 451 => return Err(fail(Kind::Blocked, format!("HTTP {}", head.status))),
    404 | 410 => return Err(fail(Kind::Gone, format!("HTTP {}", head.status))),
    429 | 500..=599 => {
      let wait = head.retry_after.as_deref().map(|r| format!(", Retry-After {}", r.trim())).unwrap_or_default();
      return Err(fail(Kind::Busy, format!("HTTP {}{wait}", head.status)));
    }
    s => return Err(fail(Kind::Blocked, format!("HTTP {s}"))),
  }
  if let Some(kind) = head.content_type.as_deref().filter(|t| t.trim().to_ascii_lowercase().starts_with("text/html")) {
    return Err(fail(Kind::Blocked, format!("a web page ({}), not the file", kind.trim())));
  }
  let resumed = head.status == 206;
  if resumed {
    let expected_start = format!("bytes {have}-");
    let expected_end = format!("/{}", model.bytes);
    let fits = range.is_some()
      && head.content_range.as_deref().is_some_and(|r| r.trim().starts_with(&expected_start) && r.trim().ends_with(&expected_end));
    if !fits {
      let _ = pack::delete(part);
      return Err(fail(Kind::Blocked, format!("a partial answer that doesn't fit ({:?})", head.content_range.as_deref().unwrap_or(""))));
    }
  }
  let start = if resumed { have } else { 0 };
  if let Some(length) = head.content_length
    && start + length != model.bytes
  {
    return Err(fail(Kind::Blocked, format!("{} bytes on offer, expected {}", start + length, model.bytes)));
  }

  let io = |what: &str, e: std::io::Error| io_error(place, root, what, &e);
  let mut file = if resumed {
    std::fs::OpenOptions::new().append(true).open(part)
  } else {
    std::fs::File::create(part)
  }
  .map_err(|e| io("opening the download", e))?;
  let mut buffer = vec![0u8; 1 << 20];
  let mut written = 0u64;
  progress.report(before + start, false);
  loop {
    if state.is_cancelled() {
      return Err(cancelled());
    }
    let n = match response.read(&mut buffer) {
      Ok(n) => n,
      Err(_) if state.is_cancelled() => return Err(cancelled()),
      Err(e) => return Err(NetError::from(e).at(&hops, "", state)),
    };
    if n == 0 {
      break;
    }
    if start + written + n as u64 > model.bytes {
      drop(file);
      let _ = pack::delete(part);
      return Err(fail(Kind::Blocked, format!("more than the {} bytes listed", model.bytes)));
    }
    file.write_all(&buffer[..n]).map_err(|e| io("writing the download", e))?;
    written += n as u64;
    progress.report(before + start + written, false);
  }
  file.flush().map_err(|e| io("writing the download", e))?;
  Ok(())
}

/// A failure inside WinHTTP, before it is placed in the trail of hosts.
#[derive(Debug)]
pub struct NetError {
  kind: Kind,
  detail: String,
}

impl std::fmt::Display for NetError {
  fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
    f.write_str(&self.detail)
  }
}

impl std::error::Error for NetError {}

/// A read's failure, which `Response` passes through `std::io::Read`.
impl From<std::io::Error> for NetError {
  fn from(e: std::io::Error) -> Self {
    e.downcast::<NetError>().unwrap_or_else(|e| NetError { kind: Kind::Offline, detail: format!("reading: {e}") })
  }
}

impl NetError {
  fn at(self, hops: &[String], host: &str, state: &Downloading) -> DownloadError {
    if state.is_cancelled() {
      return cancelled();
    }
    let trail = hops.join(" → ");
    let place = match (host.is_empty(), hops.is_empty()) {
      (false, true) => format!(" at {host}"),
      (false, false) => format!(" at {host}, after {trail}"),
      (true, false) => format!(" ({trail})"),
      (true, true) => String::new(),
    };
    DownloadError::new(self.kind, format!("{}{place}", self.detail))
  }
}

/// The response's head: what the download decides on.
#[derive(Debug, Default)]
pub struct Head {
  pub status: u16,
  pub location: Option<String>,
  pub content_type: Option<String>,
  pub content_length: Option<u64>,
  pub content_range: Option<String>,
  pub retry_after: Option<String>,
}

/// Free bytes on the drive of `path`, or of its nearest folder that exists.
pub fn free_bytes(path: &Path) -> Option<u64> {
  let existing = path.ancestors().find(|p| p.exists())?;
  http::free_bytes(existing)
}

#[cfg(windows)]
mod http {
  use super::{Downloading, Event, Head, Kind, NetError};
  use std::cell::UnsafeCell;
  use std::ffi::c_void;
  use std::io::Read;
  use std::path::Path;
  use std::sync::Arc;
  use std::sync::mpsc::{Receiver, Sender, channel};
  use std::time::Duration;
  use windows::Win32::Networking::WinHttp::*;
  use windows::core::{HSTRING, PCWSTR};

  /// Resolving the name, connecting and sending: each at most this long.
  const CONNECT_TIMEOUT: Duration = Duration::from_secs(30);
  /// A receive that waits this long with nothing arriving ends the attempt.
  const RECEIVE_TIMEOUT: Duration = Duration::from_secs(if cfg!(test) { 5 } else { 60 });
  /// The most one read takes.
  const READ_BYTES: usize = 1 << 18;
  const CANCELLED: u32 = 12017; // ERROR_WINHTTP_OPERATION_CANCELLED

  /// Win32 codes as WinHTTP reports them (sometimes wrapped as HRESULTs, 0x8007xxxx).
  fn code_of(raw: u32) -> u32 {
    if raw & 0xFFFF_0000 == 0x8007_0000 { raw & 0xFFFF } else { raw }
  }

  pub fn classify(raw: u32, stage: &str) -> NetError {
    let code = code_of(raw);
    let kind = match code {
      // No name, no connection, a timeout, a connection that broke.
      12007 | 12029 | 12002 | 12030 | 12152 => Kind::Offline,
      // A certificate that isn't trusted, is for another name, has expired, or a client certificate is asked for.
      12175 | 12045 | 12038 | 12037 | 12057 | 12169 | 12044 => Kind::Blocked,
      // Anything else, 12017 included (a cancel, which `NetError::at` reports as cancelled).
      _ => Kind::Offline,
    };
    NetError { kind, detail: format!("{stage}: WinHTTP error {code}") }
  }

  fn last(stage: &str) -> NetError {
    classify(windows::core::Error::from_thread().code().0 as u32, stage)
  }

  pub fn free_bytes(path: &Path) -> Option<u64> {
    let mut free = 0u64;
    // SAFETY: the out pointer is valid for the call.
    unsafe {
      windows::Win32::Storage::FileSystem::GetDiskFreeSpaceExW(&HSTRING::from(path.as_os_str()), Some(&mut free), None, None)
    }
    .ok()?;
    Some(free)
  }

  /// What WinHTTP's threads have of a request, through `on_status`. WinHTTP holds it from `Request::open` until it says
  /// the handle is closed (`HANDLE_CLOSING`, its last word on a handle), so what it writes to outlives a cancelled read.
  struct Shared {
    events: Sender<Event>,
    /// WinHTTP writes here from `WinHttpReadData` until that read's event. The download's thread reads it only after.
    buffer: UnsafeCell<Box<[u8]>>,
  }

  /// WinHTTP's word on a request, on one of its threads or inside a call of ours. `context` is the request's `Shared`.
  unsafe extern "system" fn on_status(_handle: *mut c_void, context: usize, status: u32, info: *mut c_void, info_len: u32) {
    if context == 0 {
      return;
    }
    let shared = context as *const Shared;
    let event = match status {
      WINHTTP_CALLBACK_STATUS_SENDREQUEST_COMPLETE | WINHTTP_CALLBACK_STATUS_HEADERS_AVAILABLE => Event::Done(0),
      // SAFETY: `info` points to a DWORD for this status.
      WINHTTP_CALLBACK_STATUS_DATA_AVAILABLE => Event::Done(unsafe { *info.cast::<u32>() }),
      WINHTTP_CALLBACK_STATUS_READ_COMPLETE => Event::Done(info_len),
      // SAFETY: `info` points to a WINHTTP_ASYNC_RESULT for this status.
      WINHTTP_CALLBACK_STATUS_REQUEST_ERROR => Event::Failed(unsafe { (*info.cast::<WINHTTP_ASYNC_RESULT>()).dwError }),
      WINHTTP_CALLBACK_STATUS_HANDLE_CLOSING => {
        // SAFETY: the reference `Request::open` gave WinHTTP, which never names this context again.
        drop(unsafe { Arc::from_raw(shared) });
        return;
      }
      _ => return,
    };
    // SAFETY: WinHTTP's reference keeps it alive until HANDLE_CLOSING. Nobody listens after a cancel, which is fine.
    let _ = unsafe { &*shared }.events.send(event);
  }

  /// A session or a connection, closed when dropped.
  struct Handle(*mut c_void);

  impl Drop for Handle {
    fn drop(&mut self) {
      // SAFETY: a WinHTTP handle this module opened. No call uses it: only the thread that owns it has it.
      unsafe {
        let _ = WinHttpCloseHandle(self.0);
      }
    }
  }

  /// An open request. Only the download's thread has it. Dropping it closes the handle, which in this mode is how a step
  /// that is still going is cancelled.
  struct Request {
    handle: Handle,
    shared: Arc<Shared>,
    events: Receiver<Event>,
  }

  impl Request {
    /// Takes over `handle`, a new request, and has WinHTTP report on it.
    fn open(handle: Handle) -> Result<Request, NetError> {
      let (sender, events) = channel();
      let shared = Arc::new(Shared { events: sender, buffer: UnsafeCell::new(vec![0; READ_BYTES].into_boxed_slice()) });
      let theirs = Arc::into_raw(Arc::clone(&shared));
      // SAFETY: the handle is open, and `theirs` stays valid until HANDLE_CLOSING gives it back.
      let listening = unsafe {
        WinHttpSetOption(Some(handle.0), WINHTTP_OPTION_CONTEXT_VALUE, Some(&(theirs as usize).to_ne_bytes()))
          .map_err(|_| last("naming the request"))
          .and_then(|()| {
            let before = WinHttpSetStatusCallback(handle.0, Some(on_status), WINHTTP_CALLBACK_FLAG_ALL_NOTIFICATIONS, 0);
            // WINHTTP_INVALID_STATUS_CALLBACK
            if before.is_some_and(|f| f as usize == usize::MAX) { Err(last("listening to the request")) } else { Ok(()) }
          })
      };
      if let Err(e) = listening {
        // SAFETY: WinHTTP has no callback to give this reference back with.
        drop(unsafe { Arc::from_raw(theirs) });
        return Err(e);
      }
      Ok(Request { handle, shared, events })
    }

    /// Asks WinHTTP for one step with `start`, and waits until it is done or the download is cancelled. A cancel ends the
    /// request: its step may still be going, so no other may follow.
    fn step(&self, stage: &str, start: impl FnOnce(*mut c_void) -> windows::core::Result<()>) -> Result<u32, NetError> {
      start(self.handle.0).map_err(|_| last(stage))?;
      match self.events.recv() {
        Ok(Event::Done(bytes)) => Ok(bytes),
        Ok(Event::Failed(code)) => Err(classify(code, stage)),
        Ok(Event::Cancelled) | Err(_) => Err(classify(CANCELLED, stage)),
      }
    }
  }

  pub struct Session(Handle);

  impl Session {
    pub fn open(user_agent: &str) -> Result<Session, super::DownloadError> {
      // SAFETY: a plain WinHTTP call; `Handle` closes the session.
      let session = unsafe {
        WinHttpOpen(
          &HSTRING::from(user_agent),
          WINHTTP_ACCESS_TYPE_AUTOMATIC_PROXY,
          PCWSTR::null(),
          PCWSTR::null(),
          WINHTTP_FLAG_ASYNC,
        )
      };
      if session.is_null() {
        let e = last("WinHttpOpen");
        return Err(super::DownloadError::new(e.kind, e.detail));
      }
      let session = Handle(session);
      let (connect, receive) = (CONNECT_TIMEOUT.as_millis() as i32, RECEIVE_TIMEOUT.as_millis() as i32);
      // SAFETY: the session is open.
      let _ = unsafe { WinHttpSetTimeouts(session.0, connect, connect, connect, receive) };
      Ok(Session(session))
    }

    /// One GET, no redirects followed. `state` can wake it while it waits, so a cancel ends it at once.
    pub fn get<'a>(&self, url: &tauri::Url, range: Option<u64>, state: &'a Downloading) -> Result<Response<'a>, NetError> {
      let secure = url.scheme() == "https";
      let host = url.host_str().unwrap_or_default();
      let port = url.port_or_known_default().unwrap_or(if secure { 443 } else { 80 });
      let mut target = url.path().to_owned();
      if let Some(query) = url.query() {
        target.push('?');
        target.push_str(query);
      }
      // SAFETY: plain WinHTTP calls on open handles, each owned by a `Handle` as soon as it exists.
      let (connection, request) = unsafe {
        let connection = WinHttpConnect(self.0.0, &HSTRING::from(host), port, 0);
        if connection.is_null() {
          return Err(last("connecting"));
        }
        let connection = Handle(connection);
        let request = WinHttpOpenRequest(
          connection.0,
          &HSTRING::from("GET"),
          &HSTRING::from(target.as_str()),
          PCWSTR::null(),
          PCWSTR::null(),
          std::ptr::null(),
          if secure { WINHTTP_FLAG_SECURE } else { WINHTTP_OPEN_REQUEST_FLAGS(0) },
        );
        if request.is_null() {
          return Err(last("opening the request"));
        }
        (connection, Request::open(Handle(request))?)
      };
      *state.waiting() = Some(request.shared.events.clone());
      let mut response = Response { request, _connection: connection, state, head: Head::default() };
      // A cancel before that line woke nobody.
      if state.is_cancelled() {
        return Err(classify(CANCELLED, "cancelled"));
      }
      let request = &response.request;
      let handle = request.handle.0;
      // Redirects are followed by the caller, which refuses anything but HTTPS and logs only each hop's host.
      let disable = WINHTTP_DISABLE_REDIRECTS.to_le_bytes();
      // SAFETY: the request is open, and WinHTTP copies what these are given.
      unsafe {
        let _ = WinHttpSetOption(Some(handle), WINHTTP_OPTION_DISABLE_FEATURE, Some(&disable));
        if let Some(from) = range {
          let header: Vec<u16> = format!("Range: bytes={from}-").encode_utf16().collect();
          WinHttpAddRequestHeaders(handle, &header, WINHTTP_ADDREQ_FLAG_ADD).map_err(|_| last("the Range header"))?;
        }
      }
      let context = Arc::as_ptr(&request.shared) as usize;
      // SAFETY: the request is open, with nothing going on, and its context is the one it already has.
      request.step("sending", |h| unsafe { WinHttpSendRequest(h, None, None, 0, 0, context) })?;
      // SAFETY: as above, and the request has been sent.
      request.step("waiting for the answer", |h| unsafe { WinHttpReceiveResponse(h, std::ptr::null_mut()) })?;
      // SAFETY: the answer's headers have arrived.
      let header = |level| unsafe { header(handle, level) };
      let head = Head {
        status: header(WINHTTP_QUERY_STATUS_CODE).and_then(|s| s.trim().parse().ok()).unwrap_or(0),
        location: header(WINHTTP_QUERY_LOCATION),
        content_type: header(WINHTTP_QUERY_CONTENT_TYPE),
        content_length: header(WINHTTP_QUERY_CONTENT_LENGTH).and_then(|s| s.trim().parse().ok()),
        content_range: header(WINHTTP_QUERY_CONTENT_RANGE),
        retry_after: header(WINHTTP_QUERY_RETRY_AFTER),
      };
      response.head = head;
      Ok(response)
    }
  }

  /// A header as text, or `None` if the response has none.
  unsafe fn header(request: *mut c_void, level: u32) -> Option<String> {
    let mut len = 0u32;
    let mut index = 0u32;
    let _ = unsafe { WinHttpQueryHeaders(request, level, PCWSTR::null(), None, &mut len, &mut index) };
    if len == 0 {
      return None;
    }
    let mut buffer = vec![0u16; len as usize / 2 + 1];
    let mut index = 0u32;
    unsafe {
      WinHttpQueryHeaders(request, level, PCWSTR::null(), Some(buffer.as_mut_ptr() as *mut _), &mut len, &mut index)
    }
    .ok()?;
    Some(String::from_utf16_lossy(&buffer[..len as usize / 2]))
  }

  /// An answer whose body can be read. A read that fails, or that a cancel ends, is the last.
  pub struct Response<'a> {
    // Dropped in this order: the request is closed before its connection.
    request: Request,
    _connection: Handle,
    state: &'a Downloading,
    pub head: Head,
  }

  impl Read for Response<'_> {
    fn read(&mut self, buffer: &mut [u8]) -> std::io::Result<usize> {
      let failed = |e: NetError| std::io::Error::other(e);
      // A WinHttpReadData may wait until the whole buffer is full, so progress would move a buffer at a time and a cancel
      // would lose what had arrived. Ask what has arrived (waiting for some), and read only that.
      let available = self
        .request
        // SAFETY: the request is open with nothing going on; in this mode the count comes with the event.
        .step("reading", |h| unsafe { WinHttpQueryDataAvailable(h, std::ptr::null_mut()) })
        .map_err(failed)?;
      if available == 0 {
        return Ok(0); // the end of the body
      }
      let wanted = buffer.len().min(READ_BYTES).min(available as usize);
      let theirs = self.request.shared.buffer.get();
      let read = self
        .request
        // SAFETY: no read is going on, so nothing else touches the buffer. It has room for `wanted` bytes, and lives until
        // WinHTTP lets go of `Shared`.
        .step("reading", |h| unsafe {
          WinHttpReadData(h, (*theirs).as_mut_ptr().cast(), wanted as u32, std::ptr::null_mut())
        })
        .map_err(failed)? as usize;
      // SAFETY: that read is done, so WinHTTP no longer writes here.
      buffer[..read].copy_from_slice(unsafe { &(&*theirs)[..read] });
      Ok(read)
    }
  }

  impl Drop for Response<'_> {
    fn drop(&mut self) {
      *self.state.waiting() = None;
    }
  }

  #[cfg(test)]
  mod tests {
    use super::*;
    use std::time::Instant;

    /// Audit BUG-4 of 21 December 2026: what WinHTTP writes to stays until it has closed the handle, and then goes.
    #[test]
    fn a_request_dropped_mid_step_is_kept_until_winhttp_lets_go() {
      let silent = std::net::TcpListener::bind("127.0.0.1:0").unwrap();
      let port = silent.local_addr().unwrap().port();
      let session = Session::open("test").unwrap();
      // SAFETY: plain WinHTTP calls on open handles.
      let (_connection, request) = unsafe {
        let connection = Handle(WinHttpConnect(session.0.0, &HSTRING::from("127.0.0.1"), port, 0));
        let (get, path, flags) = (HSTRING::from("GET"), HSTRING::from("/"), WINHTTP_OPEN_REQUEST_FLAGS(0));
        let none = PCWSTR::null();
        let request = Handle(WinHttpOpenRequest(connection.0, &get, &path, none, none, std::ptr::null(), flags));
        (connection, Request::open(request).unwrap())
      };
      let shared = Arc::downgrade(&request.shared);
      let context = Arc::as_ptr(&request.shared) as usize;
      // SAFETY: the request is open with nothing going on.
      request.step("sending", |h| unsafe { WinHttpSendRequest(h, None, None, 0, 0, context) }).unwrap();
      // The server never answers, so this step is still going when the request is dropped.
      unsafe { WinHttpReceiveResponse(request.handle.0, std::ptr::null_mut()) }.unwrap();
      assert_eq!(shared.strong_count(), 2, "ours and WinHTTP's");
      drop(request);
      let until = Instant::now() + Duration::from_secs(3);
      while shared.strong_count() > 0 {
        assert!(Instant::now() < until, "WinHTTP never let go");
        std::thread::sleep(Duration::from_millis(5));
      }
    }
  }
}

#[cfg(not(windows))]
mod http {
  use super::{Downloading, Head, Kind, NetError};
  use std::path::Path;

  pub fn free_bytes(_path: &Path) -> Option<u64> {
    None
  }

  pub struct Session;

  impl Session {
    pub fn open(_user_agent: &str) -> Result<Session, super::DownloadError> {
      Err(super::DownloadError::new(Kind::Offline, "downloading needs Windows"))
    }

    pub fn get<'a>(&self, _url: &tauri::Url, _range: Option<u64>, _state: &'a Downloading) -> Result<Response<'a>, NetError> {
      Err(NetError { kind: Kind::Offline, detail: "downloading needs Windows".into() })
    }
  }

  pub struct Response<'a> {
    pub head: Head,
    _state: std::marker::PhantomData<&'a ()>,
  }

  impl std::io::Read for Response<'_> {
    fn read(&mut self, _buffer: &mut [u8]) -> std::io::Result<usize> {
      Ok(0)
    }
  }
}
