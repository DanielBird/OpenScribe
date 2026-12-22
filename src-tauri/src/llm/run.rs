//! Gemma's worker process: `describe.exe --llm-worker` (Phase 40, decision 3). It reads JSON lines on stdin (`load`
//! once, then `generate`s one at a time, and `cancel` at any moment) and writes events on stdout. It stays loaded
//! between requests; the app ends it (Task 5). It also ends itself when its stdin closes or a write to stdout fails:
//! the app has gone.
//!
//! `--llm-worker --template <gguf>` prints the file's chat template, and `--llm-worker --probe <gguf>` loads the
//! model, reads a prompt, writes 16 tokens and prints one JSON line of placement, memory and speed (LM6).

use super::error::LlmErrorKind;
use super::generate::{Engine, Failure, Session, generate};
use super::llama::{self, Api, Card, Context, ContextParams, DecodeError, Model, ModelParams};
use super::placement::{self, CardMemory, Decision, Needs, Ram};
use super::prefix::MAX_CHECKPOINTS;
use super::gguf::DOWN_EXPERTS;
use super::protocol::{Budget, Device, Event, GenerateRequest, PROBE_FLAG, Placement, Request, TEMPLATE_FLAG};
use super::tokens::{Token, Tokenizer};
use crate::shared::detail::without_path;
use crate::shared::gpu::gpu_index;
use crate::shared::gpu::{GpuDevice, GpuKind};
use crate::shared::events::{Emitter, ToApp};
use std::collections::VecDeque;
use std::io::{BufRead, Write};
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::mpsc::{Receiver, channel};
use std::sync::{Arc, Mutex};
use std::time::Instant;

/// Exit codes.
const LOAD_FAILED: i32 = 1;
const APP_GONE: i32 = 3;
/// After a card's failure the device may be lost: the worker exits, and the next request loads again.
const CARD_FAILED: i32 = 5;

/// Micro-batches: smaller on an integrated card, so one batch stays well inside Windows' 2-second limit (TDR, risk 8).
const UBATCH_DEDICATED: u32 = 512;
const UBATCH_INTEGRATED: u32 = 256;
/// The card's compute buffers, estimated before loading: a fixed part and a part per micro-batch token. `--probe`
/// prints llama.cpp's own figures beside it (LM6).
const COMPUTE_BASE: u64 = 256 << 20;
const COMPUTE_PER_UBATCH_TOKEN: u64 = 1 << 20;
/// The experts' tensors, as llama.cpp names them (`ffn_gate_up_exps`, `ffn_down_exps` and their scales).
const EXPERTS_PATTERN: &str = "ffn_.*_exps";

/// The card for a request (decision 5): the saved one, found by name and place among this engine's cards; without
/// one, or when it's gone, the first dedicated card, else the first integrated one. Returns its index and how it is
/// saved.
pub fn choose_card(cards: &[GpuDevice], saved: Option<&Device>) -> Option<(usize, Device)> {
  let at = saved
    .and_then(|d| gpu_index(cards, d))
    .map(|i| i as usize)
    .or_else(|| cards.iter().position(|c| c.kind == GpuKind::Gpu))
    .or_else(|| cards.iter().position(|c| c.kind == GpuKind::IntegratedGpu))?;
  let name = cards[at].name.clone();
  let nth = cards[..at].iter().filter(|c| c.name == name).count() as u32;
  Some((at, Device { name, nth }))
}

/// The computer's RAM now.
#[cfg(windows)]
fn ram() -> Ram {
  use windows::Win32::System::SystemInformation::{GlobalMemoryStatusEx, MEMORYSTATUSEX};
  let mut status = MEMORYSTATUSEX { dwLength: size_of::<MEMORYSTATUSEX>() as u32, ..Default::default() };
  // SAFETY: a plain query into a struct of the size it states.
  match unsafe { GlobalMemoryStatusEx(&mut status) } {
    Ok(()) => Ram { total: status.ullTotalPhys, available: status.ullAvailPhys },
    Err(_) => Ram { total: 0, available: 0 },
  }
}

#[cfg(not(windows))]
fn ram() -> Ram {
  Ram { total: 0, available: 0 }
}

/// This process's peak working set and private (committed) bytes, for the probe.
#[cfg(windows)]
fn own_memory() -> (u64, u64) {
  use windows::Win32::System::ProcessStatus::{GetProcessMemoryInfo, PROCESS_MEMORY_COUNTERS, PROCESS_MEMORY_COUNTERS_EX};
  use windows::Win32::System::Threading::GetCurrentProcess;
  let mut c = PROCESS_MEMORY_COUNTERS_EX { cb: size_of::<PROCESS_MEMORY_COUNTERS_EX>() as u32, ..Default::default() };
  // SAFETY: the EX counters start with the plain ones, and `cb` says which were passed.
  let ok = unsafe {
    GetProcessMemoryInfo(GetCurrentProcess(), &mut c as *mut _ as *mut PROCESS_MEMORY_COUNTERS, c.cb).is_ok()
  };
  if ok { (c.PeakWorkingSetSize as u64, c.PrivateUsage as u64) } else { (0, 0) }
}

#[cfg(not(windows))]
fn own_memory() -> (u64, u64) {
  (0, 0)
}

/// Threads for the processor's share (the experts, with placement's second option): half the logical processors,
/// at least 4 and at most 16.
fn threads() -> i32 {
  std::thread::available_parallelism().map_or(4, |n| (n.get() / 2).clamp(4, 16) as i32)
}

/// Choices LM6 measures (`--probe`), each with its default in the app.
#[derive(Debug, Clone, Copy, PartialEq)]
pub struct Options {
  /// Experts in plain processor memory (memory-mapped), not the card's pinned host buffer.
  pub no_host: bool,
  /// Large batches of the processor's tensors run on the card (llama.cpp uploads them for each call).
  pub op_offload: bool,
  /// The smallest prompt chunk; none is the default (`generate::MIN_CHUNK`).
  pub min_chunk: Option<usize>,
  /// With the experts on the processor, how many of the last layers keep theirs on the card; none is placement's
  /// count (`placement::CARD_EXPERTS_HEADROOM`).
  pub card_expert_layers: Option<u32>,
  /// The KV cache's ggml type for K and V: `TYPE_F16` in the app.
  pub kv_type: i32,
  /// Threads for writing and for reading the prompt; none is `threads()`.
  pub threads: Option<i32>,
  pub threads_batch: Option<i32>,
  /// llama.cpp's experimental MoE cache on the card (bytes, 0 off) and the share of its misses the processor computes.
  pub moe_cache_bytes: usize,
  pub moe_cache_cpu_share: f32,
}

impl Default for Options {
  /// Measured on the RTX 2070 SUPER with the experts on the processor (LM6, local-llm.md): plain memory-mapped experts
  /// and whole batches read the prompt 4× faster than the card's pinned host buffer with chunks sized to a second, since
  /// each `llama_process` call of 32 tokens or more uploads the experts to the card.
  fn default() -> Self {
    Self {
      no_host: true,
      op_offload: true,
      min_chunk: None,
      card_expert_layers: None,
      kv_type: llama::TYPE_F16,
      threads: None,
      threads_batch: None,
      moe_cache_bytes: 0,
      moe_cache_cpu_share: 0.0,
    }
  }
}

/// The override pattern for the experts that stay on the processor: all of them, or, when the last `on_card` layers
/// keep theirs on the card, every `ffn_down_exps` and the first layers' others. The Vulkan engine keeps the down
/// experts on the processor anyway (they have scales); naming them keeps placement's count exact.
fn processor_experts_pattern(n_layer: u32, on_card: u32) -> String {
  if on_card == 0 {
    return EXPERTS_PATTERN.into();
  }
  let on_processor = n_layer.saturating_sub(on_card);
  if on_processor == 0 {
    return DOWN_EXPERTS.into();
  }
  let layers: Vec<String> = (0..on_processor).map(|il| il.to_string()).collect();
  format!("{DOWN_EXPERTS}|^blk\\.({})\\.{EXPERTS_PATTERN}", layers.join("|"))
}

/// A loaded model and its context: the engine `generate` runs on.
pub struct Loaded {
  pub ctx: Context,
  n_swa: i32,
  min_chunk: Option<usize>,
  pub card: Device,
  pub placement: Placement,
  pub budget: Budget,
  pub load_sec: f64,
}

impl Tokenizer for Loaded {
  fn tokenize(&self, text: &str, parse_special: bool) -> Result<Vec<Token>, String> {
    self.ctx.model.tokenize(text, parse_special)
  }
  fn piece(&self, token: Token) -> Vec<u8> {
    self.ctx.model.piece(token)
  }
  fn is_special(&self, token: Token) -> bool {
    self.ctx.model.is_special(token)
  }
  fn is_end(&self, token: Token) -> bool {
    self.ctx.model.is_end(token)
  }
}

impl Engine for Loaded {
  fn n_ctx(&self) -> u32 {
    self.ctx.n_ctx()
  }
  fn n_batch(&self) -> u32 {
    self.ctx.n_batch()
  }
  fn n_swa(&self) -> i32 {
    self.n_swa
  }
  fn min_chunk(&self) -> usize {
    self.min_chunk.unwrap_or(super::generate::MIN_CHUNK)
  }
  fn pos_min(&self) -> i32 {
    self.ctx.pos_min()
  }
  fn pos_max(&self) -> i32 {
    self.ctx.pos_max()
  }
  fn clear(&mut self) {
    self.ctx.clear()
  }
  fn remove_from(&mut self, from: usize) -> bool {
    self.ctx.remove_from(from)
  }
  fn save_window(&self) -> Option<Vec<u8>> {
    self.ctx.save_window()
  }
  fn restore_window(&mut self, data: &[u8]) -> bool {
    self.ctx.restore_window(data)
  }
  fn decode(&mut self, tokens: &[Token], first_pos: usize, logits: bool) -> Result<(), DecodeError> {
    self.ctx.decode(tokens, first_pos, logits)
  }
  fn start_sampler(&mut self, request: &GenerateRequest, triggers: &[Token]) -> Result<(), String> {
    let s = &request.sampling;
    let lazy = request.lazy_grammar.as_ref().map(|l| (l.grammar.as_str(), triggers));
    self.ctx.start_sampler(request.grammar.as_deref(), lazy, s.top_k, s.top_p, s.temperature, s.seed)
  }
  fn sample(&mut self) -> Token {
    self.ctx.sample()
  }
  fn end_sampler(&mut self) {
    self.ctx.end_sampler()
  }
  fn grammar_refusals(&self) -> u64 {
    self.ctx.refused
  }
}

/// A failure with the paths of the files involved replaced (D41: a detail never shows where the user's files are).
fn clean(failure: Failure, model: &Path, runtime: &Path) -> Failure {
  let detail = without_path(&failure.detail, model, "<model>");
  Failure { detail: without_path(&detail, runtime, "<runtime>"), ..failure }
}

fn failure(kind: LlmErrorKind, detail: impl Into<String>) -> Failure {
  Failure { kind, detail: detail.into() }
}

/// What a failed load or context was (decision 13), from the detail with llama.cpp's last error line: `memory` only
/// when it says it ran out (placement has already checked the sizes), `gpu` when the card was lost, else `engine`.
pub fn load_failure_kind(detail: &str) -> LlmErrorKind {
  let d = detail.to_ascii_lowercase();
  if d.contains("devicelost") || d.contains("device lost") {
    LlmErrorKind::Gpu
  } else if ["out of memory", "outofdevicememory", "outofhostmemory", "alloc"].iter().any(|m| d.contains(m)) {
    LlmErrorKind::Memory
  } else {
    LlmErrorKind::Engine
  }
}

/// Why the engine didn't load (decision 13): without a Vulkan driver (`vulkan-1.dll`, which `ggml-vulkan.dll`
/// imports) there's no card to run on; with one, the engine's own files are the problem.
pub fn engine_failure_kind(vulkan_driver: bool) -> LlmErrorKind {
  if vulkan_driver { LlmErrorKind::Engine } else { LlmErrorKind::NoCard }
}

fn gb(bytes: u64) -> String {
  format!("{:.1} GB", bytes as f64 / 1e9)
}

/// What placement decided, with the sizes it counted.
pub struct Placed {
  pub card: Card,
  pub device: Device,
  pub placement: Placement,
  pub budget: Budget,
  pub n_ubatch: u32,
  pub n_layer: u32,
  /// The last layers whose experts (all but the down ones) go on the card.
  pub card_expert_layers: u32,
}

/// Chooses the card and places the weights (decision 5), before anything is loaded.
pub fn place(api: &Api, model: &Path, saved: Option<&Device>, n_ctx: u32) -> Result<Placed, Failure> {
  let cards = api.cards();
  let devices: Vec<GpuDevice> = cards.iter().map(|c| c.device.clone()).collect();
  let Some((at, device)) = choose_card(&devices, saved) else {
    return Err(failure(LlmErrorKind::NoCard, "the Vulkan engine found no graphics card"));
  };
  let card = cards[at].clone();
  let header = super::gguf::read(model).map_err(|e| failure(LlmErrorKind::Engine, e))?;
  let shape = header.shape().map_err(|e| failure(LlmErrorKind::Engine, e))?;
  let sizes = header.sizes();
  let n_ubatch = match card.kind() {
    GpuKind::Gpu => UBATCH_DEDICATED,
    GpuKind::IntegratedGpu => UBATCH_INTEGRATED,
  };
  let kv = shape.kv_bytes(n_ctx, n_ubatch, 2, false);
  let needs = Needs {
    experts: sizes.experts,
    rest: sizes.rest,
    kv,
    compute: COMPUTE_BASE + COMPUTE_PER_UBATCH_TOKEN * n_ubatch as u64,
    checkpoints: shape.checkpoint_bytes(n_ctx, n_ubatch, 2) * MAX_CHECKPOINTS as u64,
    card_experts_per_layer: sizes.card_experts_per_layer,
    n_layer: shape.n_layer,
  };
  let ram = ram();
  // Every program's use of a dedicated card, read before the model loads (ggml's free memory leaves them out).
  let in_use = match card.kind() {
    GpuKind::Gpu => super::card_use::dedicated_in_use(&device.name),
    GpuKind::IntegratedGpu => None,
  };
  let memory = CardMemory { kind: card.kind(), free: card.free_bytes, total: card.device.memory_bytes, in_use };
  let card_bytes = placement::card_budget(memory, ram);
  let mut budget = Budget {
    card_bytes,
    reported_free_bytes: memory.free,
    reported_total_bytes: memory.total,
    ram_available_bytes: ram.available,
    card_needed_bytes: 0,
    processor_needed_bytes: 0,
    kv_bytes: kv,
    card_expert_layers: 0,
    card_in_use_bytes: in_use,
  };
  match placement::place(needs, card.kind(), card_bytes, ram, in_use.is_some()) {
    Decision::Place { placement, card_needed, processor_needed, card_expert_layers } => {
      budget.card_needed_bytes = card_needed;
      budget.processor_needed_bytes = processor_needed;
      budget.card_expert_layers = card_expert_layers;
      Ok(Placed { card, device, placement, budget, n_ubatch, n_layer: shape.n_layer, card_expert_layers })
    }
    Decision::Refuse { card_needed, processor_needed, budget: card_budget } => Err(failure(
      LlmErrorKind::Memory,
      format!(
        "{} on {} needs {} on the card (it can give {}) and {} of RAM ({} available)",
        "Gemma",
        device.name,
        gb(card_needed),
        gb(card_budget),
        gb(processor_needed),
        gb(ram.available)
      ),
    )),
  }
}

/// Loads the model as `placed` says, with a context of `n_ctx`.
pub fn load(
  api: &'static Api,
  model: &Path,
  placed: Placed,
  n_ctx: u32,
  options: Options,
  cancel: Arc<AtomicBool>,
) -> Result<Loaded, Failure> {
  let started = Instant::now();
  let mut devices = [placed.card.handle, std::ptr::null_mut()];
  let on_card = options.card_expert_layers.unwrap_or(placed.card_expert_layers).min(placed.n_layer);
  let pattern = std::ffi::CString::new(processor_experts_pattern(placed.n_layer, on_card)).unwrap_or_default();
  let overrides = [
    llama::BuftOverride { pattern: pattern.as_ptr(), buft: api.cpu_buffer_type() },
    llama::BuftOverride { pattern: std::ptr::null(), buft: std::ptr::null_mut() },
  ];
  let params = ModelParams {
    devices: devices.as_mut_ptr(),
    tensor_buft_overrides: match placed.placement {
      Placement::Card => std::ptr::null(),
      Placement::ExpertsOnProcessor => overrides.as_ptr(),
    },
    n_gpu_layers: -1,
    split_mode: llama::SPLIT_MODE_NONE,
    load_mode: llama::LOAD_MODE_MMAP,
    lazy_mode: llama::LAZY_MODE_OFF,
    main_gpu: 0,
    // No repacking: the experts stay backed by the memory map, not copied into committed memory (decision 5).
    use_extra_bufts: false,
    no_host: options.no_host,
    ..api.model_default_params()
  };
  let model = Model::load(api, model, params).map_err(|e| failure(load_failure_kind(&e), e))?;
  let n_swa = model.n_swa();
  let model = Arc::new(model);
  let threads = options.threads.unwrap_or_else(threads);
  let params = ContextParams {
    n_ctx,
    n_batch: placed.n_ubatch,
    n_ubatch: placed.n_ubatch,
    n_seq_max: 1,
    n_threads: threads,
    n_threads_batch: options.threads_batch.unwrap_or(threads),
    flash_attn_type: llama::FLASH_ATTN_AUTO,
    type_k: options.kv_type,
    type_v: options.kv_type,
    moe_cache_size: options.moe_cache_bytes,
    moe_cache_cpu_share: options.moe_cache_cpu_share,
    // On by default at b12840: a full-size window cache would cost about 13 GB more at 65,536 (local-llm.md).
    swa_full: false,
    kv_unified: false,
    op_offload: options.op_offload,
    ..api.context_default_params()
  };
  let ctx = Context::new(model, params, cancel).map_err(|e| failure(load_failure_kind(&e), e))?;
  Ok(Loaded {
    ctx,
    n_swa,
    // With the experts on the processor every call uploads them, so the prompt goes in whole batches.
    min_chunk: options
      .min_chunk
      .or((placed.placement == Placement::ExpertsOnProcessor).then_some(placed.n_ubatch as usize)),
    card: placed.device,
    placement: placed.placement,
    budget: Budget { card_expert_layers: on_card, ..placed.budget },
    load_sec: started.elapsed().as_secs_f64(),
  })
}

/// Loads `model` from the engine in `runtime` on the saved card, all checks first.
fn load_all(
  model: &Path,
  runtime: &Path,
  device: Option<&Device>,
  n_ctx: u32,
  options: Options,
  cancel: Arc<AtomicBool>,
) -> Result<Loaded, Failure> {
  if !crate::shared::cpu::can_run_engine() {
    return Err(failure(LlmErrorKind::NoCard, "the processor lacks AVX2"));
  }
  let api = Api::load(runtime).map_err(|e| {
    let kind = engine_failure_kind(crate::dll::in_system32("vulkan-1.dll"));
    failure(kind, format!("the Vulkan engine didn't load: {e}"))
  })?;
  let placed = place(api, model, device, n_ctx)?;
  load(api, model, placed, n_ctx, options, cancel)
}

/// The request running now, and cancels that came before theirs began. Shared by the stdin reader and the request.
#[derive(Default)]
pub(super) struct Requests {
  pub(super) current: Option<String>,
  pub(super) early: VecDeque<String>,
}

const EARLY_CANCELS: usize = 8;

/// What the stdin reader passes on.
pub(super) enum Incoming {
  Request(Request),
  Unreadable,
  Gone,
}

/// Reads stdin, line by line. A cancel is acted on at once: it sets the flag if it names the running request, and is
/// remembered for a request not yet begun.
fn read_stdin(requests: Arc<Mutex<Requests>>, cancel: Arc<AtomicBool>) -> Receiver<Incoming> {
  let (tx, rx) = channel();
  std::thread::spawn(move || {
    for line in std::io::stdin().lock().lines() {
      let Ok(line) = line else { break };
      if line.trim().is_empty() {
        continue;
      }
      match Request::from_line(&line) {
        Some(Request::Cancel { id }) => {
          let mut r = requests.lock().unwrap_or_else(|e| e.into_inner());
          if r.current.as_deref() == Some(id.as_str()) {
            cancel.store(true, Ordering::SeqCst);
          } else {
            if r.early.len() == EARLY_CANCELS {
              r.early.pop_front();
            }
            r.early.push_back(id);
          }
        }
        Some(request) => {
          if tx.send(Incoming::Request(request)).is_err() {
            return;
          }
        }
        None => {
          let _ = tx.send(Incoming::Unreadable);
        }
      }
    }
    let _ = tx.send(Incoming::Gone);
  });
  rx
}

/// The worker's entry point. Returns the process's exit code.
pub fn main() -> i32 {
  let mut emitter = Emitter(ToApp::new(std::io::stdout().lock(), || std::process::exit(APP_GONE)));
  let args: Vec<String> = std::env::args().collect();
  if let Some(at) = args.iter().position(|a| a == TEMPLATE_FLAG) {
    return template(args.get(at + 1).map(PathBuf::from), engine_arg(&args));
  }
  if let Some(at) = args.iter().position(|a| a == PROBE_FLAG) {
    return probe(args.get(at + 1).map(PathBuf::from), &args);
  }
  let requests = Arc::new(Mutex::new(Requests::default()));
  let cancel = Arc::new(AtomicBool::new(false));
  let incoming = read_stdin(Arc::clone(&requests), Arc::clone(&cancel));
  serve(&incoming, &requests, &cancel, &mut emitter)
}

fn serve<W: Write>(
  incoming: &Receiver<Incoming>,
  requests: &Mutex<Requests>,
  cancel: &Arc<AtomicBool>,
  emitter: &mut Emitter<W>,
) -> i32 {
  // Wait for the load.
  let (model, runtime, device, n_ctx, fake) = loop {
    match incoming.recv() {
      Ok(Incoming::Request(Request::Load { model, runtime_dir, device, n_ctx, fake })) => {
        break (model, runtime_dir, device, n_ctx, fake);
      }
      Ok(Incoming::Request(Request::Generate(request))) => {
        emitter.emit(&Event::error(Some(&request.id), LlmErrorKind::Engine, "no model is loaded"));
      }
      Ok(Incoming::Request(Request::Cancel { .. })) => {}
      Ok(Incoming::Unreadable) => emitter.emit(&Event::error(None, LlmErrorKind::Engine, "an unreadable message")),
      Ok(Incoming::Gone) | Err(_) => return APP_GONE,
    }
  };
  if let Some(script) = fake.filter(|_| cfg!(debug_assertions)) {
    return super::fake::serve(&script, device.as_ref(), incoming, requests, cancel, emitter);
  }
  emitter.emit(&Event::Loading);
  let mut loaded = match load_all(&model, &runtime, device.as_ref(), n_ctx, Options::default(), Arc::clone(cancel)) {
    Ok(loaded) => loaded,
    Err(f) => {
      let f = clean(f, &model, &runtime);
      emitter.emit(&Event::error(None, f.kind, f.detail));
      return LOAD_FAILED;
    }
  };
  emitter.emit(&Event::Ready {
    card: loaded.card.clone(),
    placement: loaded.placement,
    budget: loaded.budget.clone(),
    load_sec: loaded.load_sec,
    n_ctx: loaded.ctx.n_ctx(),
  });
  let mut session = Session::default();
  loop {
    let request = match incoming.recv() {
      Ok(Incoming::Request(Request::Generate(request))) => request,
      Ok(Incoming::Request(_)) => continue,
      Ok(Incoming::Unreadable) => {
        emitter.emit(&Event::error(None, LlmErrorKind::Engine, "an unreadable message"));
        continue;
      }
      Ok(Incoming::Gone) | Err(_) => return APP_GONE,
    };
    if !begin(requests, cancel, &request.id) {
      emitter.emit(&Event::error(Some(&request.id), LlmErrorKind::Cancelled, "cancelled before it began"));
      continue;
    }
    let result = generate(&mut loaded, &mut session, &request, cancel, &mut |e| emitter.emit(&e));
    end(requests);
    match result {
      Ok(done) => emitter.emit(&done),
      Err(f) => {
        let gpu = f.kind == LlmErrorKind::Gpu;
        let f = clean(f, &model, &runtime);
        emitter.emit(&Event::error(Some(&request.id), f.kind, f.detail));
        if gpu {
          return CARD_FAILED;
        }
      }
    }
  }
}

/// Marks `id` as running, unless a cancel for it came first.
pub(super) fn begin(requests: &Mutex<Requests>, cancel: &AtomicBool, id: &str) -> bool {
  let mut r = requests.lock().unwrap_or_else(|e| e.into_inner());
  if let Some(at) = r.early.iter().position(|c| c == id) {
    r.early.remove(at);
    return false;
  }
  cancel.store(false, Ordering::SeqCst);
  r.current = Some(id.to_owned());
  true
}

pub(super) fn end(requests: &Mutex<Requests>) {
  requests.lock().unwrap_or_else(|e| e.into_inner()).current = None;
}

/// `--engine <dir>`, else `llm\` beside the exe, else (debug builds) `src-tauri/llm-runtime/`.
fn engine_arg(args: &[String]) -> PathBuf {
  if let Some(at) = args.iter().position(|a| a == "--engine")
    && let Some(dir) = args.get(at + 1)
  {
    return PathBuf::from(dir);
  }
  let beside = std::env::current_exe().ok().and_then(|e| e.parent().map(|p| p.join("llm")));
  match beside {
    Some(dir) if dir.join("llama.dll").is_file() => dir,
    _ => PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("llm-runtime"),
  }
}

/// Prints the chat template stored in `model`, exactly (decision 7: saved as `fixtures/local-llm/chat-template.jinja`).
fn template(model: Option<PathBuf>, engine: PathBuf) -> i32 {
  let Some(model) = model else {
    eprintln!("usage: --llm-worker --template <model.gguf> [--engine <dir>]");
    return 2;
  };
  let result = Api::load(&engine).and_then(|api| {
    let params = ModelParams { vocab_only: true, ..api.model_default_params() };
    Model::load(api, &model, params)
  });
  match result.map(|m| m.chat_template()) {
    Ok(Some(text)) => {
      let mut out = std::io::stdout().lock();
      let _ = out.write_all(text.as_bytes());
      let _ = out.flush();
      0
    }
    Ok(None) => {
      eprintln!("the model has no chat template");
      1
    }
    Err(e) => {
      eprintln!("{e}");
      1
    }
  }
}

/// A fixed prompt of about `n` tokens: filler, then a question, in Gemma's turn format.
const SHORT_QUESTION: &str = "In one sentence, what is this text about?";
/// For `--reply-tokens` above 16: a reply long enough to time writing.
const LONG_QUESTION: &str = "Write a long story, of many paragraphs, about the place this text describes.";

/// The probe's prompt: `own` text (`--prompt-file`), or a sentence repeated to about `n` tokens. Real text is slower to
/// read and write: it spreads over more experts than one sentence does.
fn probe_prompt(n: usize, long_reply: bool, own: Option<&str>) -> Vec<super::protocol::Segment> {
  use super::protocol::Segment;
  let filler = "The tide comes in over the flat sand, and the gulls lift off the water one by one. ";
  let text: String = own.map_or_else(|| filler.repeat((n / 20).max(1)), str::to_owned);
  vec![
    Segment { text: "<|turn>user\n".into(), special: true },
    Segment { text: format!("{text}\n{}", if long_reply { LONG_QUESTION } else { SHORT_QUESTION }), special: false },
    Segment { text: "<turn|>\n<|turn>model\n<|channel>thought\n<channel|>".into(), special: true },
  ]
}

/// LM6: loads the model, reads a prompt twice (the second time from the cache, plus a little), writes 16 tokens
/// each, and prints one line of JSON. `--device <name> <nth>`, `--ctx <n>`, `--prompt-tokens <n>`, `--engine <dir>`,
/// `--reply-tokens <n>` (16), `--grammar-file <gbnf>`, `--prompt-file <text>`, and the choices in `Options` against their defaults: `--host`, `--no-op-offload`,
/// `--min-chunk <n>`, `--card-experts <layers>`, `--kv q8_0`, `--threads <n>`, `--threads-batch <n>`,
/// `--moe-cache-mib <n>` and `--moe-cache-cpu-share <f>`.
fn probe(model: Option<PathBuf>, args: &[String]) -> i32 {
  let Some(model) = model else {
    eprintln!("usage: --llm-worker --probe <model.gguf> [--device <name> <nth>] [--ctx <n>] [--prompt-tokens <n>]");
    return 2;
  };
  let value = |flag: &str| args.iter().position(|a| a == flag).and_then(|at| args.get(at + 1));
  let n_ctx: u32 = value("--ctx").and_then(|v| v.parse().ok()).unwrap_or_else(|| crate::packs::llm::compiled().context_tokens);
  let prompt_tokens: usize = value("--prompt-tokens").and_then(|v| v.parse().ok()).unwrap_or(2048);
  let device = args.iter().position(|a| a == "--device").and_then(|at| {
    Some(Device { name: args.get(at + 1)?.clone(), nth: args.get(at + 2)?.parse().ok()? })
  });
  let reply_tokens: u32 = value("--reply-tokens").and_then(|v| v.parse().ok()).unwrap_or(16);
  // A GBNF file the reply must follow, as structured output does (`llama.cpp/grammars/json.gbnf`, say).
  let grammar = value("--grammar-file").and_then(|path| std::fs::read_to_string(path).ok());
  // Real text to read instead of the repeated sentence (`--prompt-tokens` is then ignored).
  let own_prompt = value("--prompt-file").and_then(|path| std::fs::read_to_string(path).ok());
  let options = Options {
    no_host: !args.iter().any(|a| a == "--host"),
    op_offload: !args.iter().any(|a| a == "--no-op-offload"),
    min_chunk: value("--min-chunk").and_then(|v| v.parse().ok()),
    card_expert_layers: value("--card-experts").and_then(|v| v.parse().ok()),
    kv_type: if value("--kv").is_some_and(|v| v == "q8_0") { llama::TYPE_Q8_0 } else { llama::TYPE_F16 },
    threads: value("--threads").and_then(|v| v.parse().ok()),
    threads_batch: value("--threads-batch").and_then(|v| v.parse().ok()),
    moe_cache_bytes: value("--moe-cache-mib").and_then(|v| v.parse::<usize>().ok()).unwrap_or(0) << 20,
    moe_cache_cpu_share: value("--moe-cache-cpu-share").and_then(|v| v.parse().ok()).unwrap_or(0.0),
  };
  llama::collect_sizes();
  let engine = engine_arg(args);
  let cancel = Arc::new(AtomicBool::new(false));
  let report = |value: serde_json::Value| println!("{value}");
  let mut loaded = match load_all(&model, &engine, device.as_ref(), n_ctx, options, Arc::clone(&cancel)) {
    Ok(loaded) => loaded,
    Err(f) => {
      report(serde_json::json!({ "error": f.kind, "detail": f.detail, "log": llama::collected_sizes() }));
      return 1;
    }
  };
  let (peak_after_load, private_after_load) = own_memory();
  let mut session = Session::default();
  let mut runs = Vec::new();
  for (id, extra) in [("cold", ""), ("warm", " And in two words?")] {
    let mut segments = probe_prompt(prompt_tokens, reply_tokens > 16, own_prompt.as_deref());
    if !extra.is_empty() {
      segments.insert(2, super::protocol::Segment { text: extra.into(), special: false });
    }
    if grammar.is_some() {
      segments.insert(2, super::protocol::Segment { text: " Reply with a JSON object.".into(), special: false });
    }
    let request = GenerateRequest {
      id: id.into(),
      segments,
      grammar: grammar.clone(),
      lazy_grammar: None,
      max_tokens: reply_tokens,
      sampling: super::protocol::Sampling { seed: Some(0), ..Default::default() },
    };
    let mut text = String::new();
    let result = generate(&mut loaded, &mut session, &request, &cancel, &mut |e| {
      if let Event::Token { text: t, .. } = e {
        text.push_str(&t);
      }
    });
    match result {
      Ok(Event::Done { usage, timings, .. }) => runs.push(serde_json::json!({ "id": id, "usage": usage, "timings": timings, "reply": text })),
      Ok(_) => {}
      Err(f) => runs.push(serde_json::json!({ "id": id, "error": f.kind, "detail": f.detail })),
    }
  }
  let (peak, private) = own_memory();
  let ram = ram();
  report(serde_json::json!({
    "card": loaded.card,
    "placement": loaded.placement,
    "options": {
      "noHost": options.no_host,
      "opOffload": options.op_offload,
      "minChunk": options.min_chunk,
      "cardExpertLayers": options.card_expert_layers,
      "cardExpertLayersUsed": loaded.budget.card_expert_layers,
      "kvType": options.kv_type,
      "threads": options.threads.unwrap_or_else(threads),
      "threadsBatch": options.threads_batch.or(options.threads).unwrap_or_else(threads),
      "moeCacheMib": options.moe_cache_bytes >> 20,
      "moeCacheCpuShare": options.moe_cache_cpu_share,
    },
    "budget": loaded.budget,
    "nCtx": loaded.ctx.n_ctx(),
    "nSwa": loaded.n_swa,
    "loadSec": loaded.load_sec,
    "runs": runs,
    "checkpoints": session.checkpoints.len(),
    "grammar": {
      "drawn": loaded.ctx.drawn,
      "refused": loaded.ctx.refused,
      "refusals": loaded.ctx.refusals.iter().map(|&(a, b)| {
        let piece = |t| String::from_utf8_lossy(&loaded.ctx.model.piece(t)).into_owned();
        [piece(a), piece(b)]
      }).collect::<Vec<_>>(),
    },
    "memory": {
      "peakWorkingSetAfterLoad": peak_after_load,
      "privateAfterLoad": private_after_load,
      "peakWorkingSet": peak,
      "private": private,
      "ramTotal": ram.total,
      "ramAvailable": ram.available,
    },
    "llamaSizes": llama::collected_sizes(),
  }));
  0
}

#[cfg(test)]
mod tests {
  use super::*;

  fn card(name: &str, kind: GpuKind) -> GpuDevice {
    GpuDevice { name: name.into(), kind, memory_bytes: 1 }
  }

  fn saved(name: &str, nth: u32) -> Device {
    Device { name: name.into(), nth }
  }

  #[test]
  fn the_saved_card_is_used_when_its_there() {
    let cards = [card("Intel(R) UHD Graphics 770", GpuKind::IntegratedGpu), card("NVIDIA RTX A2000", GpuKind::Gpu)];
    assert_eq!(
      choose_card(&cards, Some(&saved("Intel(R) UHD Graphics 770", 0))),
      Some((0, saved("Intel(R) UHD Graphics 770", 0)))
    );
  }

  #[test]
  fn without_a_saved_card_a_dedicated_one_comes_first() {
    let cards = [card("Intel(R) UHD Graphics 770", GpuKind::IntegratedGpu), card("NVIDIA RTX A2000", GpuKind::Gpu)];
    assert_eq!(choose_card(&cards, None), Some((1, saved("NVIDIA RTX A2000", 0))));
    let only_integrated = [card("AMD Radeon 740M Graphics", GpuKind::IntegratedGpu)];
    assert_eq!(choose_card(&only_integrated, None), Some((0, saved("AMD Radeon 740M Graphics", 0))));
  }

  #[test]
  fn a_saved_card_thats_gone_uses_the_default() {
    let cards = [card("AMD Radeon 740M Graphics", GpuKind::IntegratedGpu)];
    assert_eq!(
      choose_card(&cards, Some(&saved("NVIDIA RTX A2000", 0))),
      Some((0, saved("AMD Radeon 740M Graphics", 0))),
      "without a message (as D58)"
    );
  }

  #[test]
  fn the_second_of_two_identical_cards_stays_the_second() {
    let cards = [card("NVIDIA RTX A2000", GpuKind::Gpu), card("NVIDIA RTX A2000", GpuKind::Gpu)];
    assert_eq!(choose_card(&cards, Some(&saved("NVIDIA RTX A2000", 1))), Some((1, saved("NVIDIA RTX A2000", 1))));
    assert_eq!(choose_card(&cards, None), Some((0, saved("NVIDIA RTX A2000", 0))));
  }

  #[test]
  fn no_card_is_none() {
    assert_eq!(choose_card(&[], None), None);
    assert_eq!(choose_card(&[], Some(&saved("x", 0))), None);
  }

  #[test]
  fn the_last_layers_can_keep_their_experts_on_the_card() {
    assert_eq!(processor_experts_pattern(30, 0), EXPERTS_PATTERN);
    // llama.cpp searches each tensor's name with it (std::regex_search): blk.0 and blk.1 keep all their experts on the
    // processor, blk.2 and blk.3 only their down experts.
    assert_eq!(processor_experts_pattern(4, 2), "ffn_down_exps|^blk\\.(0|1)\\.ffn_.*_exps");
    assert_eq!(processor_experts_pattern(4, 4), "ffn_down_exps");
    assert_eq!(processor_experts_pattern(4, 9), "ffn_down_exps");
  }

  #[test]
  fn an_early_cancel_stops_its_request_before_it_begins() {
    let requests = Mutex::new(Requests { current: None, early: VecDeque::from(["b".to_string()]) });
    let cancel = AtomicBool::new(true);
    assert!(begin(&requests, &cancel, "a"), "another request's cancel doesn't count");
    assert!(!cancel.load(Ordering::SeqCst), "a new request starts uncancelled");
    end(&requests);
    assert!(!begin(&requests, &cancel, "b"));
    assert!(begin(&requests, &cancel, "b"), "an early cancel counts once");
  }

  #[test]
  fn a_failed_load_is_memory_only_when_llama_cpp_says_so() {
    let kind = |reason: &str| load_failure_kind(&format!("llama.cpp couldn't load the model: {reason}"));
    assert_eq!(kind("ggml_vulkan: Device memory allocation of size 2147483648 failed"), LlmErrorKind::Memory);
    assert_eq!(kind("vk::Device::allocateMemory: ErrorOutOfDeviceMemory"), LlmErrorKind::Memory);
    assert_eq!(kind("ggml_backend_cpu_buffer_type_alloc_buffer: failed to allocate buffer"), LlmErrorKind::Memory);
    assert_eq!(kind("vk::Queue::submit: ErrorDeviceLost"), LlmErrorKind::Gpu);
    assert_eq!(kind("unknown model architecture: 'gemma5'"), LlmErrorKind::Engine);
    assert_eq!(load_failure_kind("llama.cpp couldn't load the model"), LlmErrorKind::Engine, "no reason logged");
  }

  #[test]
  fn an_engine_that_wont_load_is_no_card_only_without_a_vulkan_driver() {
    assert_eq!(engine_failure_kind(false), LlmErrorKind::NoCard);
    assert_eq!(engine_failure_kind(true), LlmErrorKind::Engine, "the driver is there: llm\\ is missing a file");
  }

  #[test]
  fn details_lose_the_files_paths() {
    let f = clean(
      failure(LlmErrorKind::Engine, r"opening D:\Models\gemma.gguf with C:\App\llm\llama.dll"),
      Path::new(r"D:\Models\gemma.gguf"),
      Path::new(r"C:\App\llm"),
    );
    assert_eq!(f.detail, r"opening <model> with <runtime>\llama.dll");
  }

  /// The real file on the card `DESCRIBE_LLM_TEST_GPU` names (by its place, default the default card), through the
  /// whole worker: placement, load, two requests (the second reusing the first's prefix), 16 tokens each.
  /// `cargo test -- --ignored on_the_real_file --nocapture`.
  #[test]
  #[ignore = "needs src-tauri/llm-runtime, .llm-pack and a graphics card"]
  fn loads_and_writes_on_the_real_file() {
    let (api, model, device) = real();
    let cancel = Arc::new(AtomicBool::new(false));
    let placed = place(api, &model, device.as_ref(), 8192).expect("placed");
    let mut loaded = load(api, &model, placed, 8192, Options::default(), Arc::clone(&cancel)).expect("loaded");
    println!("{:?} {:?} {:.1} s", loaded.card, loaded.placement, loaded.load_sec);
    let mut session = Session::default();
    let ask = |extra: &str| GenerateRequest {
      id: "t".into(),
      segments: vec![
        super::super::protocol::Segment { text: "<|turn>user\n".into(), special: true },
        super::super::protocol::Segment { text: format!("Name three colours.{extra}"), special: false },
        super::super::protocol::Segment { text: "<turn|>\n<|turn>model\n<|channel>thought\n<channel|>".into(), special: true },
      ],
      grammar: None,
      lazy_grammar: None,
      max_tokens: 16,
      sampling: super::super::protocol::Sampling { seed: Some(0), ..Default::default() },
    };
    let mut text = String::new();
    let done = generate(&mut loaded, &mut session, &ask(""), &cancel, &mut |e| {
      if let Event::Token { text: t, .. } = e {
        text.push_str(&t);
      }
    })
    .expect("a reply");
    println!("{done:?}\n{text}");
    assert!(!text.trim().is_empty());
    let Event::Done { usage, .. } = generate(&mut loaded, &mut session, &ask(" Briefly."), &cancel, &mut |_| {}).unwrap()
    else {
      panic!()
    };
    assert!(usage.cached_tokens > 0, "{usage:?}");
  }

  /// A grammar holds the reply to a tiny schema.
  #[test]
  #[ignore = "needs src-tauri/llm-runtime, .llm-pack and a graphics card"]
  fn a_grammar_holds_the_reply_on_the_real_file() {
    let (api, model, device) = real();
    let cancel = Arc::new(AtomicBool::new(false));
    let placed = place(api, &model, device.as_ref(), 4096).expect("placed");
    let mut loaded = load(api, &model, placed, 4096, Options::default(), Arc::clone(&cancel)).expect("loaded");
    let grammar = r#"root ::= "{" ws "\"colour\"" ws ":" ws ("\"red\"" | "\"green\"" | "\"blue\"") ws "}"
ws ::= [ \t\n]*"#;
    let request = GenerateRequest {
      id: "g".into(),
      segments: vec![
        super::super::protocol::Segment { text: "<|turn>user\n".into(), special: true },
        super::super::protocol::Segment { text: "What colour is the sky? Answer in JSON.".into(), special: false },
        super::super::protocol::Segment { text: "<turn|>\n<|turn>model\n<|channel>thought\n<channel|>".into(), special: true },
      ],
      grammar: Some(grammar.into()),
      lazy_grammar: None,
      max_tokens: 64,
      sampling: super::super::protocol::Sampling { seed: Some(0), ..Default::default() },
    };
    let mut text = String::new();
    generate(&mut loaded, &mut Session::default(), &request, &cancel, &mut |e| {
      if let Event::Token { text: t, .. } = e {
        text.push_str(&t);
      }
    })
    .expect("a reply");
    let value: serde_json::Value = serde_json::from_str(text.trim()).unwrap_or_else(|e| panic!("{e}: {text}"));
    assert!(["red", "green", "blue"].contains(&value["colour"].as_str().unwrap()), "{text}");
  }

  /// Restoring a checkpoint gives the same reply as reading the whole prompt again (greedy). A chat's next step: the
  /// first prompt, the model's earlier answer as the template keeps it, a new question.
  #[test]
  #[ignore = "needs src-tauri/llm-runtime, .llm-pack and a graphics card"]
  fn a_restored_checkpoint_reads_as_the_whole_prompt_on_the_real_file() {
    use super::super::prefix::{Reuse, plan};
    use super::super::protocol::Segment;
    let (api, model, device) = real();
    let cancel = Arc::new(AtomicBool::new(false));
    let placed = place(api, &model, device.as_ref(), 16_384).expect("placed");
    let mut loaded = load(api, &model, placed, 16_384, Options::default(), Arc::clone(&cancel)).expect("loaded");
    let base = probe_prompt(3000, false, None);
    let mut follow = base.clone();
    follow.extend([
      Segment { text: "The tide and the gulls.".into(), special: false },
      Segment { text: "<turn|>
<|turn>user
".into(), special: true },
      Segment { text: "Now name the birds in it.".into(), special: false },
      Segment { text: "<turn|>
<|turn>model
<|channel>thought
<channel|>".into(), special: true },
    ]);
    let request = |id: &str, segments: Vec<Segment>, max_tokens| GenerateRequest {
      id: id.into(),
      segments,
      grammar: None,
      lazy_grammar: None,
      max_tokens,
      sampling: super::super::protocol::Sampling { seed: Some(0), top_k: 1, ..Default::default() },
    };
    let reply = |loaded: &mut Loaded, session: &mut Session, r: &GenerateRequest| {
      let mut text = String::new();
      let done = generate(loaded, session, r, &cancel, &mut |e| {
        if let Event::Token { text: t, .. } = e {
          text.push_str(&t);
        }
      })
      .unwrap();
      let Event::Done { usage, .. } = done else { panic!() };
      (text, usage)
    };
    let mut session = Session::default();
    let (_, first) = reply(&mut loaded, &mut session, &request("a", base.clone(), 32));
    assert_eq!(session.checkpoints.len(), 1, "a checkpoint where the prompt ended");
    // As a long answer would, move the window well past the prompt's end.
    let filler = loaded.tokenize(&"More about the sea and the sand. ".repeat(200), false).unwrap();
    for chunk in filler.chunks(256) {
      let at = session.cached.len();
      loaded.decode(chunk, at, true).unwrap();
      session.cached.extend_from_slice(chunk);
    }
    let prompt = super::super::tokens::tokenize_segments(&loaded, &follow).unwrap();
    let marks = session.checkpoints.marks();
    let decided = plan(&session.cached, &prompt, loaded.pos_min(), loaded.n_swa(), &marks);
    assert!(matches!(decided, Reuse::Restore { .. }), "{decided:?}");
    let (restored, usage) = reply(&mut loaded, &mut session, &request("b", follow.clone(), 24));
    println!("restored from {} of {}: {restored}", usage.cached_tokens, usage.prompt_tokens);
    assert_eq!(usage.cached_tokens, first.prompt_tokens, "{usage:?}");
    let (whole, usage) = reply(&mut loaded, &mut Session::default(), &request("c", follow, 24));
    assert_eq!(usage.cached_tokens, 0);
    println!("read whole: {whole}");
    assert!(!restored.trim().is_empty());
    assert_eq!(restored, whole);
  }

  /// The page's grammars (`fixtures/local-llm/grammars/`, which `grammar.spec.ts` keeps equal to what `grammar.ts`
  /// writes) parse in llama.cpp with the real vocabulary: the GBNF, and the special-token terminals such as `<|"|>`.
  /// Only the vocabulary is loaded, so no card is needed. `cargo test -- --ignored the_pages_grammars`.
  #[test]
  #[ignore = "needs src-tauri/llm-runtime and .llm-pack"]
  fn the_pages_grammars_parse_on_the_real_file() {
    use super::super::llama::{Model, ModelParams};
    use super::super::tokens::Tokenizer;
    let (api, model, _) = real();
    let model = Model::load(api, &model, ModelParams { vocab_only: true, ..api.model_default_params() }).expect("vocab");
    let dir = PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("../fixtures/local-llm/grammars");
    let read = |name: &str| std::fs::read_to_string(dir.join(name)).unwrap_or_else(|e| panic!("{name}: {e}"));
    for name in ["translation.gbnf", "summary.gbnf"] {
      assert!(model.parses_grammar(&read(name), None), "{name} doesn't parse");
    }
    let trigger = model.tokenize("<|tool_call>", true).expect("tokenised");
    assert_eq!(trigger.len(), 1, "the trigger is one special token");
    assert!(model.parses_grammar(&read("tools.gbnf"), Some(&trigger)), "tools.gbnf doesn't parse");
    assert!(!model.parses_grammar("root ::= <|not-a-token|>", None), "a token that isn't one is refused");
  }

  fn real() -> (&'static Api, PathBuf, Option<Device>) {
    let here = PathBuf::from(env!("CARGO_MANIFEST_DIR"));
    let def = crate::packs::llm::compiled();
    let model = here.join("../.llm-pack").join(&def.id).join(&def.models[0].file);
    assert!(model.is_file(), "no model: npm run desktop:fetch-models -- --llm");
    let api = Api::load(&here.join("llm-runtime")).expect("llama.cpp loads");
    let device = std::env::var("DESCRIBE_LLM_TEST_GPU").ok().and_then(|v| v.parse::<usize>().ok()).map(|at| {
      let cards: Vec<GpuDevice> = api.cards().into_iter().map(|c| c.device).collect();
      let card = &cards[at];
      Device { name: card.name.clone(), nth: cards[..at].iter().filter(|c| c.name == card.name).count() as u32 }
    });
    (api, model, device)
  }
}
