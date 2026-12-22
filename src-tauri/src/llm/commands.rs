//! Gemma's commands (Phase 40, Task 5), each granted in `capabilities/default.json` (`build.rs` lists them): the pack's
//! status, download, cancel and removal, and a request with its cancel. None takes a URL, a host or a folder from the
//! page (hard rule 2): the file, the engine and the context come from this build.

use super::error::{LlmError, LlmErrorKind};
use super::host::{IDLE_TIMEOUT, LoadSpec, LocalLlmResult, PageEvent};
use super::protocol::{Device, GenerateRequest, LazyGrammar, Sampling, Segment};
use super::worker::LlmHost;
use crate::packs::Listed;
use crate::packs::download::{self, DownloadError, DownloadErrorKind, Downloading};
use crate::packs::files::{PackState, Unusable};
use crate::packs::llm::{self as pack, LlmPackDef};
use crate::packs::lock::{self, LockError, PackLock};
use crate::packs::{DownloadProgress, UnusableReason};
use crate::shared::{cpu, disk, power};
use crate::shared::runs::{Slot, is_usable_id};
use serde::{Deserialize, Serialize};
use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex, MutexGuard};
use std::time::Duration;
use tauri::ipc::Channel;
use tauri::{AppHandle, Runtime, State};

/// Every command, for `build.rs` and the invoke handler in `lib.rs`. Keep the three lists in step.
pub const COMMANDS: &[&str] =
  &["llm_status", "llm_download", "llm_download_cancel", "llm_remove_model", "llm_generate", "llm_cancel"];

// ---- What the page is told (bridge.ts reads each with a zod schema) ----

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct LlmPackInfo {
  pub id: String,
  pub version: String,
  pub download_bytes: u64,
}

fn info(def: &LlmPackDef) -> LlmPackInfo {
  LlmPackInfo { id: def.id.clone(), version: def.version.clone(), download_bytes: def.download_bytes() }
}

#[derive(Debug, Clone, Serialize)]
#[serde(tag = "state", rename_all = "lowercase")]
pub enum LocalLlmStatus {
  Ready { pack: LlmPackInfo },
  Missing { pack: LlmPackInfo },
  Unusable { pack: LlmPackInfo, reason: UnusableReason },
  #[serde(rename_all = "camelCase")]
  Downloading { pack: LlmPackInfo, received_bytes: u64, total_bytes: u64 },
}

/// What the page asks of Gemma: the prompt and how to write the reply. Nothing that names a file or a folder.
#[derive(Debug, Clone, PartialEq, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct PageRequest {
  pub segments: Vec<Segment>,
  #[serde(default)]
  pub grammar: Option<String>,
  #[serde(default)]
  pub lazy_grammar: Option<LazyGrammar>,
  pub max_tokens: u32,
  #[serde(default)]
  pub sampling: Sampling,
}

impl PageRequest {
  /// The worker's request, with the reply capped as the file allows (decision 6): structured output (a grammar
  /// holds the whole reply) or a chat request.
  fn capped(self, def: &LlmPackDef) -> GenerateRequest {
    let cap = if self.grammar.is_some() { def.reply_tokens.structured } else { def.reply_tokens.chat };
    GenerateRequest {
      id: String::new(),
      segments: self.segments,
      grammar: self.grammar,
      lazy_grammar: self.lazy_grammar,
      max_tokens: self.max_tokens.min(cap),
      sampling: self.sampling,
    }
  }
}

// ---- The state the commands share ----

/// Gemma's side of the app. One per app, managed by Tauri.
pub struct Llm {
  host: LlmHost,
  /// Gemma's download or removal, apart from the speech pack's (D54's rule is per pack).
  download: Mutex<Slot<Downloading>>,
}

/// The download's or removal's place, held until this is dropped.
pub struct LlmDownloadHeld<'a> {
  llm: &'a Llm,
  pub state: Arc<Downloading>,
}

impl std::fmt::Debug for LlmDownloadHeld<'_> {
  fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
    f.debug_struct("LlmDownloadHeld").field("state", &self.state).finish_non_exhaustive()
  }
}

impl Drop for LlmDownloadHeld<'_> {
  fn drop(&mut self) {
    self.llm.downloads().release();
  }
}

/// How long an idle worker keeps the model; a debug build may shorten it with `DESCRIBE_LLM_IDLE_SECS` (LM10 over CDP).
fn idle_timeout() -> Duration {
  let debug = cfg!(debug_assertions).then(|| std::env::var("DESCRIBE_LLM_IDLE_SECS").ok()).flatten();
  debug.and_then(|v| v.parse().ok()).map(Duration::from_secs).unwrap_or(IDLE_TIMEOUT)
}

impl Default for Llm {
  fn default() -> Self {
    Self::new(std::env::current_exe().unwrap_or_default(), idle_timeout())
  }
}

impl Llm {
  /// With workers started from `exe`.
  pub fn new(exe: PathBuf, idle_timeout: Duration) -> Self {
    Self { host: LlmHost::start(exe, idle_timeout), download: Mutex::new(Slot::default()) }
  }

  fn downloads(&self) -> MutexGuard<'_, Slot<Downloading>> {
    self.download.lock().unwrap_or_else(|e| e.into_inner())
  }

  fn current_download(&self) -> Option<Arc<Downloading>> {
    self.downloads().current().cloned()
  }

  /// A request is running or waiting, or Gemma is downloading: closing the window asks first (decision 14).
  pub fn is_busy(&self) -> bool {
    self.host.is_busy() || self.current_download().is_some_and(|d| !d.is_removal())
  }

  /// The page was loaded again (F5): its requests and Gemma's download are cancelled; the model stays loaded.
  pub fn page_gone(&self) {
    self.host.page_gone();
    if let Some(download) = self.current_download() {
      download.cancel();
    }
  }

  /// A transcription is starting on `device` (decision 14): an idle Gemma there makes way.
  pub fn make_way_for(&self, device: &Device) -> bool {
    self.host.make_way_for(device)
  }

  /// Takes the download's place for `next` (named `id` by the page; a removal has none), unless a cancel for it came
  /// first, or another download or removal of Gemma holds it.
  pub fn begin_download(&self, next: Downloading, id: Option<&str>) -> Result<LlmDownloadHeld<'_>, DownloadError> {
    if id.is_some_and(|id| !is_usable_id(id)) {
      return Err(DownloadError::new(DownloadErrorKind::Offline, "the download has no usable id"));
    }
    let mut downloads = self.downloads();
    if id.is_some_and(|id| downloads.take_early_cancel(id)) {
      return Err(DownloadError::new(DownloadErrorKind::Cancelled, "cancelled before it started"));
    }
    if downloads.current().is_some() {
      return Err(DownloadError::new(DownloadErrorKind::InUse, "Gemma is already being downloaded or removed"));
    }
    let state = downloads.hold(id, next);
    Ok(LlmDownloadHeld { llm: self, state })
  }

  pub fn cancel_download(&self, id: &str) {
    if let Some(download) = self.downloads().named_or_remember(id) {
      download.cancel();
    }
  }

  /// **Remove**: refused while Gemma works; otherwise the worker is ended first (its memory map holds the file).
  fn remove(&self) -> Result<(), DownloadError> {
    let _held = self.begin_download(Downloading::removal(), None)?;
    self.end_worker()?;
    match pack::root() {
      Some(root) => download::remove(pack::definition(), &root),
      None => Ok(()),
    }
  }

  /// Before Gemma's file changes: ends an idle worker, which has the file and its lock. Refused while Gemma works.
  fn end_worker(&self) -> Result<(), DownloadError> {
    if self.host.end_for_removal() {
      return Ok(());
    }
    Err(DownloadError::new(DownloadErrorKind::InUse, "Gemma is working"))
  }

  /// Checks a request before it is queued, and says how the worker loads for it.
  fn prepare(&self, id: &str, device: Option<Device>, request: PageRequest) -> Result<(GenerateRequest, LoadSpec), LlmError> {
    if !is_usable_id(id) {
      return Err(LlmError::new(LlmErrorKind::Engine, "the request has no usable id"));
    }
    if self.current_download().is_some() {
      return Err(LlmError::new(LlmErrorKind::NotReady, "Gemma is being downloaded or removed"));
    }
    if !cpu::can_run_engine() {
      return Err(LlmError::new(LlmErrorKind::NoCard, "the processor lacks AVX2"));
    }
    let def = pack::definition();
    let model = match pack::root().map(|root| pack::check(&root, def)) {
      Some(PackState::Ready(file)) => file,
      Some(PackState::Unusable(Unusable::Damaged)) => {
        return Err(LlmError::new(LlmErrorKind::NotReady, "the model's file doesn't match its size or hash"));
      }
      Some(PackState::Unusable(Unusable::Outdated)) => {
        return Err(LlmError::new(LlmErrorKind::NotReady, "the model belongs to another version of DeScribe"));
      }
      Some(PackState::Missing) | None => return Err(LlmError::new(LlmErrorKind::NotReady, "Gemma isn't downloaded")),
    };
    let fake = fake_script();
    let runtime_dir = match (engine(), &fake) {
      (Some(dir), _) => dir,
      (None, Some(_)) => PathBuf::new(),
      (None, None) => return Err(LlmError::new(LlmErrorKind::Engine, "Gemma's engine files aren't installed")),
    };
    let load = LoadSpec { model, runtime_dir, device, n_ctx: def.context_tokens, fake };
    Ok((request.capped(def), load))
  }

  /// Checks `request` and queues it; the receiver gets its outcome once. The queuing happens while holding the
  /// download's place, so a **Remove** either comes first (and this refuses) or finds the request queued (and refuses
  /// itself): the file can't be deleted between the check and the queue.
  fn enqueue(
    &self,
    id: String,
    device: Option<Device>,
    request: PageRequest,
    on_event: impl FnMut(PageEvent) + Send + 'static,
  ) -> Result<std::sync::mpsc::Receiver<super::host::Outcome>, LlmError> {
    let models = hold_model(pack::root().as_deref())?;
    let (request, load) = self.prepare(&id, device, request)?;
    let downloads = self.downloads();
    if downloads.current().is_some() {
      return Err(LlmError::new(LlmErrorKind::NotReady, "Gemma is being downloaded or removed"));
    }
    // A removal that finished since the check has let go of the place, but not left the file.
    if !load.model.is_file() {
      return Err(LlmError::new(LlmErrorKind::NotReady, "Gemma isn't downloaded"));
    }
    let outcome = self.host.generate(id, request, load, models, on_event);
    drop(downloads);
    Ok(outcome)
  }
}

/// Keeps another open copy of the app from changing Gemma's file in `root`, for a request and the worker it loads.
/// Refused while one does. If the lock itself can't be had, the request goes on without it.
fn hold_model(root: Option<&Path>) -> Result<Option<Arc<PackLock>>, LlmError> {
  match root.map(lock::to_use) {
    Some(Ok(lock)) => Ok(Some(Arc::new(lock))),
    Some(Err(LockError::Held)) => {
      Err(LlmError::new(LlmErrorKind::NotReady, "another copy of the app is downloading or removing Gemma"))
    }
    Some(Err(LockError::Io(_))) | None => Ok(None),
  }
}

// ---- Where things are ----

/// The engine's C API, in its folder.
const ENGINE_DLL: &str = "llama.dll";
/// The engine's folder beside the exe.
const ENGINE_FOLDER: &str = "llm";

/// A debug build's scripted worker (`fake.rs`): `DESCRIBE_LLM_FAKE=<script.json>`. The pack's state still counts, so
/// Gemma is greyed out until the (test) pack is downloaded (LM2).
fn fake_script() -> Option<PathBuf> {
  if !cfg!(debug_assertions) {
    return None;
  }
  std::env::var_os("DESCRIBE_LLM_FAKE").filter(|v| !v.is_empty()).map(PathBuf::from)
}

/// Where the engine is: `llm\` beside the exe when installed; in a debug build first `DESCRIBE_LLM_RUNTIME_DIR`, then
/// `src-tauri/llm-runtime/` (`npm run desktop:llm-runtime`).
fn engine() -> Option<PathBuf> {
  let mut candidates = Vec::new();
  if cfg!(debug_assertions) {
    if let Some(dir) = std::env::var_os("DESCRIBE_LLM_RUNTIME_DIR").filter(|v| !v.is_empty()) {
      candidates.push(PathBuf::from(dir));
    }
    candidates.push(PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("llm-runtime"));
  }
  if let Some(dir) = std::env::current_exe().ok().and_then(|e| e.parent().map(|p| p.join(ENGINE_FOLDER))) {
    candidates.push(dir);
  }
  find_engine(&candidates)
}

/// The first of `candidates` that holds the engine.
fn find_engine(candidates: &[PathBuf]) -> Option<PathBuf> {
  candidates.iter().find(|d| d.join(ENGINE_DLL).is_file()).cloned()
}

fn status_now(llm: &Llm) -> LocalLlmStatus {
  let def = pack::definition();
  let pack = info(def);
  if let Some(download) = llm.current_download().filter(|d| !d.is_removal()) {
    let (received_bytes, total_bytes) = download.progress();
    return LocalLlmStatus::Downloading { pack, received_bytes, total_bytes };
  }
  if !cpu::can_run_engine() {
    return LocalLlmStatus::Unusable { pack, reason: UnusableReason::Cpu };
  }
  match pack::root().map(|root| pack::check(&root, def)) {
    Some(PackState::Ready(_)) => LocalLlmStatus::Ready { pack },
    Some(PackState::Unusable(Unusable::Damaged)) => LocalLlmStatus::Unusable { pack, reason: UnusableReason::Damaged },
    Some(PackState::Unusable(Unusable::Outdated)) => LocalLlmStatus::Unusable { pack, reason: UnusableReason::Outdated },
    Some(PackState::Missing) | None => LocalLlmStatus::Missing { pack },
  }
}

// ---- The commands ----

/// Whether Gemma is there and usable (decision 11's *ready*). The file is hashed only when it differs from its
/// receipt, so not at every launch.
#[tauri::command]
pub async fn llm_status(llm: State<'_, Arc<Llm>>) -> Result<LocalLlmStatus, LlmError> {
  let llm = Arc::clone(&llm);
  tauri::async_runtime::spawn_blocking(move || status_now(&llm))
    .await
    .map_err(|e| LlmError::new(LlmErrorKind::Engine, e.to_string()))
}

/// Downloads Gemma's file (`packs::download`), sending progress on `on_progress`. `download_id` is the page's name for
/// it, which `llm_download_cancel` takes.
#[tauri::command]
pub async fn llm_download<R: Runtime>(
  app: AppHandle<R>,
  download_id: String,
  on_progress: Channel<DownloadProgress>,
  llm: State<'_, Arc<Llm>>,
) -> Result<(), DownloadError> {
  let llm = Arc::clone(&llm);
  let user_agent = format!("DeScribe/{}", app.package_info().version);
  tauri::async_runtime::spawn_blocking(move || {
    let def = pack::definition();
    let held = llm.begin_download(Downloading::new(def.download_bytes()), Some(&download_id))?;
    llm.end_worker()?;
    let root = pack::root()
      .ok_or_else(|| DownloadError::new(DownloadErrorKind::Write, "the app has no folder to keep it in"))?;
    let _awake = power::KeepAwake::new("DeScribe is downloading Gemma");
    let free = disk::free_bytes;
    let opts = download::Options { user_agent, allow_loopback_http: pack::is_test_list(), free_bytes: &free };
    download::download(def, &root, &held.state, &opts, &mut |report| {
      let _ = on_progress.send(DownloadProgress::from(report));
    })
  })
  .await
  .map_err(|e| DownloadError::new(DownloadErrorKind::Offline, e.to_string()))?
}

/// Stops the download named `download_id`, keeping its `.part` file. If it hasn't begun yet, it's cancelled when it
/// does.
#[tauri::command]
pub fn llm_download_cancel(download_id: String, llm: State<'_, Arc<Llm>>) {
  llm.cancel_download(&download_id);
}

/// **Remove** in Settings: ends an idle worker, then deletes Gemma's file and anything a download left. `in-use` while
/// a request runs or waits.
#[tauri::command]
pub async fn llm_remove_model(llm: State<'_, Arc<Llm>>) -> Result<(), DownloadError> {
  let llm = Arc::clone(&llm);
  tauri::async_runtime::spawn_blocking(move || llm.remove())
    .await
    .map_err(|e| DownloadError::new(DownloadErrorKind::Write, e.to_string()))?
}

/// Runs `request` on Gemma, on `device` (the saved card; none is the default), once the requests before it are done.
/// `request_id` is the page's name for it, which `llm_cancel` takes. Progress comes on `on_event`.
#[tauri::command]
pub async fn llm_generate(
  request_id: String,
  device: Option<Device>,
  request: PageRequest,
  on_event: Channel<PageEvent>,
  llm: State<'_, Arc<Llm>>,
) -> Result<LocalLlmResult, LlmError> {
  let llm = Arc::clone(&llm);
  tauri::async_runtime::spawn_blocking(move || {
    let outcome = llm.enqueue(request_id, device, request, move |event| {
      let _ = on_event.send(event);
    })?;
    outcome.recv().unwrap_or_else(|_| Err(LlmError::new(LlmErrorKind::Engine, "Gemma's host has stopped")))
  })
  .await
  .map_err(|e| LlmError::new(LlmErrorKind::Engine, e.to_string()))?
}

/// Cancels the request named `request_id`: waiting, loading or running. Its `llm_generate` then fails with
/// `cancelled`, even if this came first.
#[tauri::command]
pub fn llm_cancel(request_id: String, llm: State<'_, Arc<Llm>>) {
  llm.host.cancel(&request_id);
}

#[cfg(test)]
mod tests {
  use super::*;
  use crate::llm::protocol::{Placement, Stop, Usage};

  fn pack_info() -> LlmPackInfo {
    info(&pack::compiled())
  }

  #[test]
  fn the_page_gets_the_shapes_bridge_ts_reads() {
    let ready = serde_json::to_value(LocalLlmStatus::Ready { pack: pack_info() }).unwrap();
    assert_eq!(ready["state"], "ready");
    assert!(ready["pack"]["id"].as_str().unwrap().starts_with("google-gemma-4-26b-a4b-it-q4_0-"));
    assert!(ready["pack"]["downloadBytes"].as_u64().unwrap() > 14_000_000_000);
    let cpu = serde_json::to_value(LocalLlmStatus::Unusable { pack: pack_info(), reason: UnusableReason::Cpu }).unwrap();
    assert_eq!((cpu["state"].as_str(), cpu["reason"].as_str()), (Some("unusable"), Some("cpu")));
    let downloading =
      serde_json::to_value(LocalLlmStatus::Downloading { pack: pack_info(), received_bytes: 5, total_bytes: 9 }).unwrap();
    assert_eq!((downloading["state"].as_str(), downloading["receivedBytes"].as_u64()), (Some("downloading"), Some(5)));
    assert_eq!(serde_json::to_value(LocalLlmStatus::Missing { pack: pack_info() }).unwrap()["state"], "missing");

    assert_eq!(serde_json::to_value(PageEvent::Waiting).unwrap(), serde_json::json!({ "event": "waiting" }));
    assert_eq!(serde_json::to_value(PageEvent::Loading).unwrap(), serde_json::json!({ "event": "loading" }));
    assert_eq!(
      serde_json::to_value(PageEvent::Prompt { done: 1, total: 2 }).unwrap(),
      serde_json::json!({ "event": "prompt", "done": 1, "total": 2 })
    );
    assert_eq!(
      serde_json::to_value(PageEvent::Token { text: "<|tool_call>".into(), special: true }).unwrap(),
      serde_json::json!({ "event": "token", "text": "<|tool_call>", "special": true })
    );
    let result = LocalLlmResult {
      stop: Stop::Length,
      usage: Usage { prompt_tokens: 10, cached_tokens: 4, output_tokens: 2 },
      timings: super::super::host::LocalLlmTimings {
        card: Device { name: "NVIDIA GeForce RTX 2070 SUPER".into(), nth: 0 },
        placement: Placement::ExpertsOnProcessor,
        load_sec: 1.5,
        loaded_now: true,
        prompt_sec: 1.0,
        output_sec: 2.0,
        prompt_per_sec: 6.0,
        output_per_sec: 1.0,
        card_expert_layers: 8,
        grammar_refusals: 3,
      },
    };
    assert_eq!(
      serde_json::to_value(result).unwrap(),
      serde_json::json!({
        "stop": "length",
        "usage": { "promptTokens": 10, "cachedTokens": 4, "outputTokens": 2 },
        "timings": { "card": { "name": "NVIDIA GeForce RTX 2070 SUPER", "nth": 0 }, "placement": "experts-on-processor",
          "loadSec": 1.5, "loadedNow": true, "promptSec": 1.0, "outputSec": 2.0, "promptPerSec": 6.0, "outputPerSec": 1.0,
          "cardExpertLayers": 8, "grammarRefusals": 3 }
      })
    );
  }

  #[test]
  fn the_page_names_no_file_and_the_reply_is_capped() {
    let read = |json: serde_json::Value| serde_json::from_value::<PageRequest>(json);
    let chat = read(serde_json::json!({ "segments": [{ "text": "q" }], "maxTokens": 64_000 })).unwrap();
    let structured =
      read(serde_json::json!({ "segments": [{ "text": "q" }], "grammar": "root ::= \"{}\"", "maxTokens": 32_000 }))
        .unwrap();
    let small = read(serde_json::json!({ "segments": [{ "text": "q" }], "grammar": "x", "maxTokens": 100 })).unwrap();
    let def = pack::compiled();
    assert_eq!(chat.capped(&def).max_tokens, 8_192, "a chat request");
    assert_eq!(structured.capped(&def).max_tokens, 16_384, "structured output");
    assert_eq!(small.capped(&def).max_tokens, 100);
    assert!(read(serde_json::json!({ "segments": [], "maxTokens": 1, "fake": "x.json" })).is_err());
    assert!(read(serde_json::json!({ "segments": [], "maxTokens": 1, "model": "C:\\x.gguf" })).is_err());
  }

  #[test]
  fn the_engine_is_found() {
    let root = std::env::temp_dir().join(format!("describe-llm-engine-{}", std::process::id()));
    let (empty, with) = (root.join("empty"), root.join("with"));
    std::fs::create_dir_all(&empty).unwrap();
    std::fs::create_dir_all(&with).unwrap();
    std::fs::write(with.join(ENGINE_DLL), b"").unwrap();
    assert_eq!(find_engine(std::slice::from_ref(&empty)), None);
    assert_eq!(find_engine(&[empty.clone(), with.clone()]), Some(with.clone()));
    let _ = std::fs::remove_dir_all(&root);
  }

  #[test]
  fn a_request_needs_a_usable_id_and_gemma_not_downloading() {
    let llm = Llm::new(PathBuf::from("no-such-exe"), IDLE_TIMEOUT);
    let request = || PageRequest {
      segments: vec![],
      grammar: None,
      lazy_grammar: None,
      max_tokens: 1,
      sampling: Sampling::default(),
    };
    assert_eq!(llm.prepare("", None, request()).unwrap_err().kind, LlmErrorKind::Engine);
    let held = llm.begin_download(Downloading::new(10), Some("d")).unwrap();
    assert!(llm.is_busy(), "a download holds the window open");
    assert_eq!(llm.prepare("r", None, request()).unwrap_err().kind, LlmErrorKind::NotReady);
    assert!(matches!(status_now(&llm), LocalLlmStatus::Downloading { total_bytes: 10, .. }));
    let refused = llm.begin_download(Downloading::removal(), None).unwrap_err();
    assert_eq!(refused.kind, DownloadErrorKind::InUse, "a removal waits for the download");
    llm.page_gone();
    assert!(held.state.is_cancelled(), "F5 cancels the download");
    drop(held);
    assert!(!llm.is_busy());
    let _removal = llm.begin_download(Downloading::removal(), None).unwrap();
    assert!(!llm.is_busy(), "a removal doesn't hold the window open");
    let queued = llm.enqueue("q".into(), None, request(), |_| {});
    assert_eq!(queued.unwrap_err().kind, LlmErrorKind::NotReady, "nothing is queued while Gemma is removed");
  }

  #[test]
  fn a_download_cancel_that_arrives_first_is_kept() {
    let llm = Llm::new(PathBuf::from("no-such-exe"), IDLE_TIMEOUT);
    llm.cancel_download("d");
    assert_eq!(llm.begin_download(Downloading::new(1), Some("d")).unwrap_err().kind, DownloadErrorKind::Cancelled);
    let held = llm.begin_download(Downloading::new(1), Some("e")).unwrap();
    llm.cancel_download("e");
    assert!(held.state.is_cancelled());
  }

  #[test]
  fn the_command_list_matches_build_rs() {
    let build = include_str!("../../build.rs");
    let lib = include_str!("../lib.rs");
    let capability = include_str!("../../capabilities/default.json");
    for command in COMMANDS {
      assert!(build.contains(&format!("\"{command}\"")), "build.rs doesn't list {command}");
      assert!(lib.contains(&format!("llm::commands::{command},")), "lib.rs doesn't register {command}");
      assert!(capability.contains(&format!("\"allow-{}\"", command.replace('_', "-"))), "not granted: {command}");
    }
  }
}
