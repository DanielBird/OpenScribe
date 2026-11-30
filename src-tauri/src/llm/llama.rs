//! llama.cpp at the pinned tag (b12840, `src-tauri/llm-runtime.json`) through its C API, loaded from the `llm\` engine
//! folder at run time with `LoadLibraryExW` (`crate::dll`, as `stt/nemo.rs` loads the speech engine), so nothing
//! links against it. Used only in the worker process.
//!
//! The `#[repr(C)]` structs follow `include/llama.h` **at that tag** (field by field, listed in
//! `docs/reference/local-llm.md`); updating the tag means reading them again. `llama_decode` and `llama_batch_*` are
//! deprecated there: this uses `llama_batch_ext_*` and `llama_process`, and sets every position itself.

#[cfg(windows)]
use crate::dll::open;
use crate::stt::protocol::{GpuDevice, GpuKind};
use std::ffi::{CStr, CString, c_char, c_void};
use std::path::Path;
use std::sync::Arc;
use std::sync::atomic::{AtomicBool, Ordering};

use super::tokens::{Token, Tokenizer};

type Opaque = *mut c_void;

// Enums and flags from llama.h and ggml.h at b12840.
pub const SPLIT_MODE_NONE: i32 = 0;
pub const LOAD_MODE_MMAP: i32 = 1;
pub const LAZY_MODE_OFF: i32 = 0;
pub const FLASH_ATTN_AUTO: i32 = -1;
pub const TYPE_F16: i32 = 1;
pub const TYPE_Q8_0: i32 = 8;
const PROCESS_DECODE: i32 = 1;
const STATE_SEQ_PARTIAL_ONLY: u32 = 1;
const TOKEN_ATTR_CONTROL: i32 = 1 << 3;
const TOKEN_ATTR_USER_DEFINED: i32 = 1 << 4;
const LOG_LEVEL_ERROR: i32 = 4;
const DEFAULT_SEED: u32 = 0xFFFF_FFFF;
const DEV_TYPE_GPU: i32 = 1;
const DEV_TYPE_IGPU: i32 = 2;
/// The one sequence the worker uses.
const SEQ: i32 = 0;

#[repr(C)]
pub struct BuftOverride {
  pub pattern: *const c_char,
  pub buft: Opaque,
}

#[repr(C)]
#[derive(Clone, Copy)]
pub struct ModelParams {
  pub devices: *mut Opaque,
  pub tensor_buft_overrides: *const BuftOverride,
  pub n_gpu_layers: i32,
  pub split_mode: i32,
  pub load_mode: i32,
  pub lazy_mode: i32,
  pub main_gpu: i32,
  pub tensor_split: *const f32,
  pub progress_callback: Option<unsafe extern "C" fn(f32, *mut c_void) -> bool>,
  pub progress_callback_user_data: *mut c_void,
  pub kv_overrides: *const c_void,
  pub vocab_only: bool,
  pub check_tensors: bool,
  pub use_extra_bufts: bool,
  pub no_host: bool,
  pub no_alloc: bool,
  pub load_mtp: bool,
}

#[repr(C)]
#[derive(Clone, Copy)]
pub struct ContextParams {
  pub n_ctx: u32,
  pub n_batch: u32,
  pub n_ubatch: u32,
  pub n_seq_max: u32,
  pub n_rs_seq: u32,
  pub n_outputs_max: u32,
  pub n_outputs_max_per_seq: u32,
  pub n_threads: i32,
  pub n_threads_batch: i32,
  pub ctx_type: i32,
  pub rope_scaling_type: i32,
  pub pooling_type: i32,
  pub attention_type: i32,
  pub flash_attn_type: i32,
  pub rope_freq_base: f32,
  pub rope_freq_scale: f32,
  pub yarn_ext_factor: f32,
  pub yarn_attn_factor: f32,
  pub yarn_beta_fast: f32,
  pub yarn_beta_slow: f32,
  pub yarn_orig_ctx: u32,
  pub cb_eval: *const c_void,
  pub cb_eval_user_data: *mut c_void,
  pub type_k: i32,
  pub type_v: i32,
  pub moe_cache_size: usize,
  pub moe_cache_cpu_share: f32,
  pub abort_callback: Option<unsafe extern "C" fn(*mut c_void) -> bool>,
  pub abort_callback_data: *mut c_void,
  pub embeddings: bool,
  pub offload_kqv: bool,
  pub no_perf: bool,
  pub op_offload: bool,
  pub swa_full: bool,
  pub kv_unified: bool,
  pub samplers: *mut c_void,
  pub n_samplers: usize,
  pub ctx_other: *mut c_void,
}

/// `llama_token_data`: a candidate for the samplers.
#[repr(C)]
#[derive(Clone, Copy)]
struct TokenData {
  id: i32,
  logit: f32,
  p: f32,
}

/// `llama_token_data_array`, over a buffer the caller owns.
#[repr(C)]
struct TokenDataArray {
  data: *mut TokenData,
  size: usize,
  selected: i64,
  sorted: bool,
}

#[repr(C)]
#[derive(Clone, Copy)]
struct SamplerChainParams {
  no_perf: bool,
}

/// llama.cpp's and ggml's functions, from `llama.dll`, `ggml.dll` and `ggml-base.dll`.
#[allow(clippy::type_complexity)]
pub struct Api {
  backend_init: unsafe extern "C" fn(),
  log_set: unsafe extern "C" fn(Option<unsafe extern "C" fn(i32, *const c_char, *mut c_void)>, *mut c_void),
  model_default_params: unsafe extern "C" fn() -> ModelParams,
  model_load: unsafe extern "C" fn(*const c_char, ModelParams) -> Opaque,
  model_free: unsafe extern "C" fn(Opaque),
  model_get_vocab: unsafe extern "C" fn(Opaque) -> Opaque,
  model_chat_template: unsafe extern "C" fn(Opaque, *const c_char) -> *const c_char,
  model_n_swa: unsafe extern "C" fn(Opaque) -> i32,
  context_default_params: unsafe extern "C" fn() -> ContextParams,
  init_from_model: unsafe extern "C" fn(Opaque, ContextParams) -> Opaque,
  free: unsafe extern "C" fn(Opaque),
  n_ctx: unsafe extern "C" fn(Opaque) -> u32,
  n_batch: unsafe extern "C" fn(Opaque) -> u32,
  get_memory: unsafe extern "C" fn(Opaque) -> Opaque,
  memory_clear: unsafe extern "C" fn(Opaque, bool),
  memory_seq_rm: unsafe extern "C" fn(Opaque, i32, i32, i32) -> bool,
  memory_seq_pos_min: unsafe extern "C" fn(Opaque, i32) -> i32,
  memory_seq_pos_max: unsafe extern "C" fn(Opaque, i32) -> i32,
  state_seq_get_size_ext: unsafe extern "C" fn(Opaque, i32, u32) -> usize,
  state_seq_get_data_ext: unsafe extern "C" fn(Opaque, *mut u8, usize, i32, u32) -> usize,
  state_seq_set_data_ext: unsafe extern "C" fn(Opaque, *const u8, usize, i32, u32) -> usize,
  batch_ext_init: unsafe extern "C" fn(Opaque) -> Opaque,
  batch_ext_free: unsafe extern "C" fn(Opaque),
  batch_ext_clear: unsafe extern "C" fn(Opaque),
  batch_ext_add_token: unsafe extern "C" fn(Opaque, i32, i32) -> i32,
  batch_ext_set_pos: unsafe extern "C" fn(Opaque, i32, *const i32) -> bool,
  batch_ext_set_output_logits: unsafe extern "C" fn(Opaque, i32, bool) -> bool,
  process: unsafe extern "C" fn(Opaque, i32, Opaque) -> i32,
  tokenize: unsafe extern "C" fn(Opaque, *const c_char, i32, *mut i32, i32, bool, bool) -> i32,
  token_to_piece: unsafe extern "C" fn(Opaque, i32, *mut c_char, i32, i32, bool) -> i32,
  vocab_get_attr: unsafe extern "C" fn(Opaque, i32) -> i32,
  vocab_is_eog: unsafe extern "C" fn(Opaque, i32) -> bool,
  sampler_chain_default_params: unsafe extern "C" fn() -> SamplerChainParams,
  sampler_chain_init: unsafe extern "C" fn(SamplerChainParams) -> Opaque,
  sampler_chain_add: unsafe extern "C" fn(Opaque, Opaque),
  sampler_init_top_k: unsafe extern "C" fn(i32) -> Opaque,
  sampler_init_top_p: unsafe extern "C" fn(f32, usize) -> Opaque,
  sampler_init_temp: unsafe extern "C" fn(f32) -> Opaque,
  sampler_init_dist: unsafe extern "C" fn(u32) -> Opaque,
  sampler_init_grammar: unsafe extern "C" fn(Opaque, *const c_char, *const c_char) -> Opaque,
  sampler_init_grammar_lazy:
    unsafe extern "C" fn(Opaque, *const c_char, *const c_char, *const *const c_char, usize, *const i32, usize) -> Opaque,
  sampler_sample: unsafe extern "C" fn(Opaque, Opaque, i32) -> i32,
  sampler_apply: unsafe extern "C" fn(Opaque, *mut TokenDataArray),
  sampler_accept: unsafe extern "C" fn(Opaque, i32),
  sampler_free: unsafe extern "C" fn(Opaque),
  get_logits_ith: unsafe extern "C" fn(Opaque, i32) -> *mut f32,
  vocab_n_tokens: unsafe extern "C" fn(Opaque) -> i32,
  dev_count: unsafe extern "C" fn() -> usize,
  dev_get: unsafe extern "C" fn(usize) -> Opaque,
  dev_type: unsafe extern "C" fn(Opaque) -> i32,
  dev_description: unsafe extern "C" fn(Opaque) -> *const c_char,
  dev_memory: unsafe extern "C" fn(Opaque, *mut usize, *mut usize),
  cpu_buffer_type: unsafe extern "C" fn() -> Opaque,
}

// SAFETY: plain C entry points; the worker calls them from one thread at a time (the generating one), except the
// device list, which llama.cpp keeps for the process's lifetime.
unsafe impl Send for Api {}
unsafe impl Sync for Api {}

/// What llama.cpp's log may say: only errors reach stderr, for the app's crash detail (Task 5). Its info lines hold no
/// prompt or reply text, but they're dropped anyway, except the sizes the probe reports (`collect_sizes`).
static COLLECT_SIZES: AtomicBool = AtomicBool::new(false);
static SIZES: std::sync::Mutex<Vec<String>> = std::sync::Mutex::new(Vec::new());
/// llama.cpp's last error line, so a load that fails can say why (decision 13).
static LAST_ERROR: std::sync::Mutex<Option<String>> = std::sync::Mutex::new(None);

unsafe extern "C" fn log(level: i32, text: *const c_char, _user: *mut c_void) {
  if text.is_null() {
    return;
  }
  // SAFETY: llama.cpp passes a NUL-terminated line, valid for the call.
  let line = unsafe { CStr::from_ptr(text) }.to_string_lossy();
  if level == LOG_LEVEL_ERROR {
    eprint!("{line}");
    let line = line.trim();
    if !line.is_empty() {
      *LAST_ERROR.lock().unwrap_or_else(|e| e.into_inner()) = Some(line.to_owned());
    }
  } else if COLLECT_SIZES.load(Ordering::Relaxed) && line.contains("MiB") {
    SIZES.lock().unwrap_or_else(|e| e.into_inner()).push(line.trim().to_owned());
  }
}

/// llama.cpp's last error line since the last call, if it logged one.
fn take_last_error() -> Option<String> {
  LAST_ERROR.lock().unwrap_or_else(|e| e.into_inner()).take()
}

/// `what` failed: with llama.cpp's own reason when it logged one.
fn failed(what: &str) -> String {
  match take_last_error() {
    Some(reason) => format!("{what}: {reason}"),
    None => what.to_owned(),
  }
}

/// Keeps llama.cpp's lines that give a buffer's size in MiB, for the probe (LM6).
pub fn collect_sizes() {
  COLLECT_SIZES.store(true, Ordering::Relaxed);
}

pub fn collected_sizes() -> Vec<String> {
  SIZES.lock().unwrap_or_else(|e| e.into_inner()).clone()
}

unsafe extern "C" fn abort_requested(data: *mut c_void) -> bool {
  // SAFETY: `data` is the `AtomicBool` the context's `cancel` holds for as long as the context lives.
  unsafe { (*(data as *const AtomicBool)).load(Ordering::SeqCst) }
}

impl Api {
  /// Loads llama.cpp from `dir`, the `llm\` folder, which holds its ggml and runtimes. Fails without a Vulkan driver
  /// (`ggml-vulkan.dll` imports `vulkan-1.dll`), which the caller treats as no card, or with a file of the folder
  /// missing or damaged, which it doesn't (`run::engine_failure_kind`).
  #[cfg(windows)]
  pub fn load(dir: &Path) -> Result<&'static Self, String> {
    let ggml = open(dir, "ggml.dll")?;
    let base = open(dir, "ggml-base.dll")?;
    let m = open(dir, "llama.dll")?;
    let api = Self {
      backend_init: sym!(m, "llama_backend_init"),
      log_set: sym!(m, "llama_log_set"),
      model_default_params: sym!(m, "llama_model_default_params"),
      model_load: sym!(m, "llama_model_load_from_file"),
      model_free: sym!(m, "llama_model_free"),
      model_get_vocab: sym!(m, "llama_model_get_vocab"),
      model_chat_template: sym!(m, "llama_model_chat_template"),
      model_n_swa: sym!(m, "llama_model_n_swa"),
      context_default_params: sym!(m, "llama_context_default_params"),
      init_from_model: sym!(m, "llama_init_from_model"),
      free: sym!(m, "llama_free"),
      n_ctx: sym!(m, "llama_n_ctx"),
      n_batch: sym!(m, "llama_n_batch"),
      get_memory: sym!(m, "llama_get_memory"),
      memory_clear: sym!(m, "llama_memory_clear"),
      memory_seq_rm: sym!(m, "llama_memory_seq_rm"),
      memory_seq_pos_min: sym!(m, "llama_memory_seq_pos_min"),
      memory_seq_pos_max: sym!(m, "llama_memory_seq_pos_max"),
      state_seq_get_size_ext: sym!(m, "llama_state_seq_get_size_ext"),
      state_seq_get_data_ext: sym!(m, "llama_state_seq_get_data_ext"),
      state_seq_set_data_ext: sym!(m, "llama_state_seq_set_data_ext"),
      batch_ext_init: sym!(m, "llama_batch_ext_init"),
      batch_ext_free: sym!(m, "llama_batch_ext_free"),
      batch_ext_clear: sym!(m, "llama_batch_ext_clear"),
      batch_ext_add_token: sym!(m, "llama_batch_ext_add_token"),
      batch_ext_set_pos: sym!(m, "llama_batch_ext_set_pos"),
      batch_ext_set_output_logits: sym!(m, "llama_batch_ext_set_output_logits"),
      process: sym!(m, "llama_process"),
      tokenize: sym!(m, "llama_tokenize"),
      token_to_piece: sym!(m, "llama_token_to_piece"),
      vocab_get_attr: sym!(m, "llama_vocab_get_attr"),
      vocab_is_eog: sym!(m, "llama_vocab_is_eog"),
      sampler_chain_default_params: sym!(m, "llama_sampler_chain_default_params"),
      sampler_chain_init: sym!(m, "llama_sampler_chain_init"),
      sampler_chain_add: sym!(m, "llama_sampler_chain_add"),
      sampler_init_top_k: sym!(m, "llama_sampler_init_top_k"),
      sampler_init_top_p: sym!(m, "llama_sampler_init_top_p"),
      sampler_init_temp: sym!(m, "llama_sampler_init_temp"),
      sampler_init_dist: sym!(m, "llama_sampler_init_dist"),
      sampler_init_grammar: sym!(m, "llama_sampler_init_grammar"),
      sampler_init_grammar_lazy: sym!(m, "llama_sampler_init_grammar_lazy_patterns"),
      sampler_sample: sym!(m, "llama_sampler_sample"),
      sampler_apply: sym!(m, "llama_sampler_apply"),
      sampler_accept: sym!(m, "llama_sampler_accept"),
      sampler_free: sym!(m, "llama_sampler_free"),
      get_logits_ith: sym!(m, "llama_get_logits_ith"),
      vocab_n_tokens: sym!(m, "llama_vocab_n_tokens"),
      dev_count: sym!(ggml, "ggml_backend_dev_count"),
      dev_get: sym!(ggml, "ggml_backend_dev_get"),
      dev_type: sym!(base, "ggml_backend_dev_type"),
      dev_description: sym!(base, "ggml_backend_dev_description"),
      dev_memory: sym!(base, "ggml_backend_dev_memory"),
      cpu_buffer_type: sym!(base, "ggml_backend_cpu_buffer_type"),
    };
    let api: &'static Self = Box::leak(Box::new(api));
    // SAFETY: once per process, before any other call; the log callback is a plain function.
    unsafe {
      (api.log_set)(Some(log), std::ptr::null_mut());
      (api.backend_init)();
    }
    Ok(api)
  }

  #[cfg(not(windows))]
  pub fn load(_dir: &Path) -> Result<&'static Self, String> {
    Err("the engine runs on Windows only".into())
  }

  pub fn model_default_params(&self) -> ModelParams {
    // SAFETY: returns a plain struct.
    unsafe { (self.model_default_params)() }
  }

  pub fn context_default_params(&self) -> ContextParams {
    // SAFETY: returns a plain struct.
    unsafe { (self.context_default_params)() }
  }

  /// The graphics cards among ggml's devices, in its order and named as the speech worker names them
  /// (`stt::nemo::gpus`), each with what it reports free and its handle.
  pub fn cards(&self) -> Vec<Card> {
    // SAFETY: the registry's devices live as long as the process; descriptions are copied.
    let raw: Vec<(crate::stt::nemo::RawDevice, u64, Opaque)> = unsafe {
      (0..(self.dev_count)())
        .filter_map(|i| {
          let dev = (self.dev_get)(i);
          if dev.is_null() {
            return None;
          }
          let text = (self.dev_description)(dev);
          let name = if text.is_null() { String::new() } else { CStr::from_ptr(text).to_string_lossy().trim().to_owned() };
          let (mut free, mut total) = (0usize, 0usize);
          (self.dev_memory)(dev, &mut free, &mut total);
          Some((crate::stt::nemo::RawDevice { name, kind: (self.dev_type)(dev), total_bytes: total as u64 }, free as u64, dev))
        })
        .collect()
    };
    let devices: Vec<_> = raw.iter().map(|(d, _, _)| d.clone()).collect();
    let named = crate::stt::nemo::gpus(&devices);
    let handles = raw.iter().filter(|(d, _, _)| d.kind == DEV_TYPE_GPU || d.kind == DEV_TYPE_IGPU);
    named.into_iter().zip(handles).map(|(device, (_, free, handle))| Card { device, free_bytes: *free, handle: *handle }).collect()
  }

  /// The processor's plain buffer type, for the experts' override: not an extra (repacking) one, so the experts stay
  /// backed by the memory map (decision 5).
  pub fn cpu_buffer_type(&self) -> Opaque {
    // SAFETY: a static buffer type.
    unsafe { (self.cpu_buffer_type)() }
  }
}

/// A graphics card, with its handle for `ModelParams::devices`.
#[derive(Debug, Clone)]
pub struct Card {
  pub device: GpuDevice,
  pub free_bytes: u64,
  pub handle: Opaque,
}

impl Card {
  pub fn kind(&self) -> GpuKind {
    self.device.kind
  }
}

/// A model path as llama.cpp wants it: UTF-8 (it opens files with `ggml_fopen`, which converts to wide characters),
/// so a user folder with ø or ü works, as for the speech engine.
fn c_path(path: &Path) -> Result<CString, String> {
  CString::new(path.to_string_lossy().into_owned()).map_err(|_| "the model's path holds a NUL".to_string())
}

/// A loaded model, freed on drop.
pub struct Model {
  api: &'static Api,
  ptr: Opaque,
  vocab: Opaque,
}

impl Model {
  /// Loads `path` with `params`. `None` from llama.cpp (out of memory, a card that failed, an unreadable file) is an
  /// error whose detail is llama.cpp's last error line, if it logged one (`run::load_failure_kind` reads it).
  pub fn load(api: &'static Api, path: &Path, params: ModelParams) -> Result<Self, String> {
    let path = c_path(path)?;
    take_last_error();
    // SAFETY: the path and params outlive the call.
    let ptr = unsafe { (api.model_load)(path.as_ptr(), params) };
    if ptr.is_null() {
      return Err(failed("llama.cpp couldn't load the model"));
    }
    // SAFETY: the model is valid; its vocabulary lives as long as it does.
    let vocab = unsafe { (api.model_get_vocab)(ptr) };
    Ok(Self { api, ptr, vocab })
  }

  /// The model's default chat template, as stored in the file.
  pub fn chat_template(&self) -> Option<String> {
    // SAFETY: a string the model owns, copied at once.
    unsafe {
      let p = (self.api.model_chat_template)(self.ptr, std::ptr::null());
      (!p.is_null()).then(|| CStr::from_ptr(p).to_string_lossy().into_owned())
    }
  }

  pub fn n_swa(&self) -> i32 {
    // SAFETY: a plain accessor.
    unsafe { (self.api.model_n_swa)(self.ptr) }
  }

  /// Whether llama.cpp parses `grammar` with this vocabulary, as `Context::start_sampler` would make it: lazy when
  /// `triggers` are given (Phase 40, Task 6: the page's grammars, checked on the real file).
  #[cfg(test)]
  pub fn parses_grammar(&self, grammar: &str, triggers: Option<&[Token]>) -> bool {
    let (Ok(text), Ok(root)) = (CString::new(grammar), CString::new("root")) else {
      return false;
    };
    // SAFETY: the strings and the triggers outlive the calls; a sampler made here is freed here.
    unsafe {
      let g = match triggers {
        None => (self.api.sampler_init_grammar)(self.vocab, text.as_ptr(), root.as_ptr()),
        Some(triggers) => (self.api.sampler_init_grammar_lazy)(
          self.vocab,
          text.as_ptr(),
          root.as_ptr(),
          std::ptr::null(),
          0,
          triggers.as_ptr(),
          triggers.len(),
        ),
      };
      if g.is_null() {
        return false;
      }
      (self.api.sampler_free)(g);
    }
    true
  }
}

impl Drop for Model {
  fn drop(&mut self) {
    // SAFETY: loaded once, freed once, after its contexts (`Context` holds an `Arc<Model>`).
    unsafe { (self.api.model_free)(self.ptr) }
  }
}

// SAFETY: used from one thread at a time.
unsafe impl Send for Model {}
unsafe impl Sync for Model {}

impl Tokenizer for Model {
  fn tokenize(&self, text: &str, parse_special: bool) -> Result<Vec<Token>, String> {
    let len = i32::try_from(text.len()).map_err(|_| "a segment is too long")?;
    let mut tokens = vec![0i32; text.len() + 8];
    for _ in 0..2 {
      // SAFETY: the text and the buffer outlive the call; the buffer's length is passed.
      let n = unsafe {
        (self.api.tokenize)(
          self.vocab,
          text.as_ptr() as *const c_char,
          len,
          tokens.as_mut_ptr(),
          tokens.len() as i32,
          false,
          parse_special,
        )
      };
      if n >= 0 {
        tokens.truncate(n as usize);
        return Ok(tokens);
      }
      if n == i32::MIN {
        return Err("a segment has too many tokens".into());
      }
      tokens.resize((-n) as usize, 0);
    }
    Err("tokenising a segment failed".into())
  }

  fn piece(&self, token: Token) -> Vec<u8> {
    let special = self.is_special(token);
    let mut buf = vec![0u8; 64];
    for _ in 0..2 {
      // SAFETY: the buffer's length is passed; no NUL is written.
      let n = unsafe {
        (self.api.token_to_piece)(self.vocab, token, buf.as_mut_ptr() as *mut c_char, buf.len() as i32, 0, special)
      };
      if n >= 0 {
        buf.truncate(n as usize);
        return buf;
      }
      buf.resize((-n) as usize, 0);
    }
    Vec::new()
  }

  fn is_special(&self, token: Token) -> bool {
    // SAFETY: a plain accessor.
    let attr = unsafe { (self.api.vocab_get_attr)(self.vocab, token) };
    attr & (TOKEN_ATTR_CONTROL | TOKEN_ATTR_USER_DEFINED) != 0
  }

  fn is_end(&self, token: Token) -> bool {
    // SAFETY: a plain accessor.
    unsafe { (self.api.vocab_is_eog)(self.vocab, token) }
  }
}

/// How `llama_process` failed: its return value, as `llama_decode`'s.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum DecodeError {
  /// 1: no KV slot for the batch.
  NoSlot,
  /// 2: the abort callback said stop (processed micro-batches stay in the cache).
  Aborted,
  /// -1: the batch was invalid.
  Invalid,
  /// Below -1: a fatal error, on a card the card's.
  Fatal(i32),
}

/// A context on a loaded model, with one batch and the current sampler. Freed on drop.
pub struct Context {
  api: &'static Api,
  pub model: Arc<Model>,
  ptr: Opaque,
  batch: Opaque,
  /// The reply's chain (top-k, top-p, temperature, the draw) and, apart from it, its grammar (null for none).
  sampler: Opaque,
  grammar: Opaque,
  /// The candidates, one per token of the vocabulary, refilled for each token.
  candidates: Vec<TokenData>,
  /// Tokens drawn and tokens the grammar refused (redrawn over the whole vocabulary), since the context was made.
  pub drawn: u64,
  pub refused: u64,
  /// The first refusals, for the probe: the token drawn and the one drawn again.
  pub refusals: Vec<(Token, Token)>,
  /// Read by llama.cpp's abort callback (on the processor's share) and between `llama_process` calls.
  pub cancel: Arc<AtomicBool>,
}

// SAFETY: used from one thread at a time.
unsafe impl Send for Context {}

impl Context {
  /// A context on `model` with `params`, its abort callback on `cancel`.
  pub fn new(model: Arc<Model>, mut params: ContextParams, cancel: Arc<AtomicBool>) -> Result<Self, String> {
    let api = model.api;
    params.abort_callback = Some(abort_requested);
    params.abort_callback_data = Arc::as_ptr(&cancel) as *mut c_void;
    take_last_error();
    // SAFETY: the model outlives the context (held here); `cancel` outlives it too.
    let ptr = unsafe { (api.init_from_model)(model.ptr, params) };
    if ptr.is_null() {
      return Err(failed("llama.cpp couldn't make a context"));
    }
    // SAFETY: as above.
    let batch = unsafe { (api.batch_ext_init)(ptr) };
    if batch.is_null() {
      // SAFETY: made above, freed once.
      unsafe { (api.free)(ptr) };
      return Err("llama.cpp couldn't make a batch".into());
    }
    let null = std::ptr::null_mut();
    Ok(Self { api, model, ptr, batch, sampler: null, grammar: null, candidates: Vec::new(), drawn: 0, refused: 0, refusals: Vec::new(), cancel })
  }

  fn memory(&self) -> Opaque {
    // SAFETY: a plain accessor.
    unsafe { (self.api.get_memory)(self.ptr) }
  }

  pub fn n_ctx(&self) -> u32 {
    // SAFETY: a plain accessor.
    unsafe { (self.api.n_ctx)(self.ptr) }
  }

  pub fn n_batch(&self) -> u32 {
    // SAFETY: a plain accessor.
    unsafe { (self.api.n_batch)(self.ptr) }
  }

  pub fn pos_min(&self) -> i32 {
    // SAFETY: a plain accessor.
    unsafe { (self.api.memory_seq_pos_min)(self.memory(), SEQ) }
  }

  pub fn pos_max(&self) -> i32 {
    // SAFETY: a plain accessor.
    unsafe { (self.api.memory_seq_pos_max)(self.memory(), SEQ) }
  }

  pub fn clear(&mut self) {
    // SAFETY: a plain call on the context's memory.
    unsafe { (self.api.memory_clear)(self.memory(), true) }
  }

  /// Removes positions from `from` on; false if the sliding-window layers can't (decision 9).
  pub fn remove_from(&mut self, from: usize) -> bool {
    // SAFETY: as above.
    unsafe { (self.api.memory_seq_rm)(self.memory(), SEQ, from as i32, -1) }
  }

  /// The window layers' state (`PARTIAL_ONLY`), for a checkpoint.
  pub fn save_window(&self) -> Option<Vec<u8>> {
    // SAFETY: the buffer has the size llama.cpp asked for.
    unsafe {
      let size = (self.api.state_seq_get_size_ext)(self.ptr, SEQ, STATE_SEQ_PARTIAL_ONLY);
      if size == 0 {
        return None;
      }
      let mut data = vec![0u8; size];
      let n = (self.api.state_seq_get_data_ext)(self.ptr, data.as_mut_ptr(), size, SEQ, STATE_SEQ_PARTIAL_ONLY);
      (n == size).then_some(data)
    }
  }

  pub fn restore_window(&mut self, data: &[u8]) -> bool {
    // SAFETY: the data is what `save_window` returned for this context.
    unsafe { (self.api.state_seq_set_data_ext)(self.ptr, data.as_ptr(), data.len(), SEQ, STATE_SEQ_PARTIAL_ONLY) != 0 }
  }

  /// Decodes `tokens` at positions from `first_pos`, with logits for the last one only if `logits`. At most
  /// `n_batch` tokens.
  pub fn decode(&mut self, tokens: &[Token], first_pos: usize, logits: bool) -> Result<(), DecodeError> {
    let api = self.api;
    // SAFETY: the batch belongs to this context; positions are passed by pointer for the call only.
    let status = unsafe {
      (api.batch_ext_clear)(self.batch);
      for (i, token) in tokens.iter().enumerate() {
        let idx = (api.batch_ext_add_token)(self.batch, SEQ, *token);
        if idx < 0 {
          return Err(DecodeError::Invalid);
        }
        let pos = (first_pos + i) as i32;
        if !(api.batch_ext_set_pos)(self.batch, idx, &pos) {
          return Err(DecodeError::Invalid);
        }
        let out = logits && i + 1 == tokens.len();
        if !(api.batch_ext_set_output_logits)(self.batch, idx, out) {
          return Err(DecodeError::Invalid);
        }
      }
      (api.process)(self.ptr, PROCESS_DECODE, self.batch)
    };
    match status {
      0 => Ok(()),
      1 => Err(DecodeError::NoSlot),
      2 => Err(DecodeError::Aborted),
      -1 => Err(DecodeError::Invalid),
      other => Err(DecodeError::Fatal(other)),
    }
  }

  /// Starts a sampler for one reply: a chain of top-k, top-p, temperature and the draw, and the grammar (or the lazy
  /// one, which `triggers`' token ids start) apart from it, for `sample`. `triggers` are token ids.
  pub fn start_sampler(
    &mut self,
    grammar: Option<&str>,
    lazy: Option<(&str, &[Token])>,
    top_k: i32,
    top_p: f32,
    temperature: f32,
    seed: Option<u32>,
  ) -> Result<(), String> {
    self.end_sampler();
    let api = self.api;
    let vocab = self.model.vocab;
    let root = CString::new("root").unwrap_or_default();
    // SAFETY: each sampler is added to the chain, which owns it; the chain and the grammar are freed in `end_sampler`.
    unsafe {
      let chain = (api.sampler_chain_init)((api.sampler_chain_default_params)());
      if chain.is_null() {
        return Err("llama.cpp couldn't make a sampler".into());
      }
      self.sampler = chain;
      if let Some(grammar) = grammar {
        let text = CString::new(grammar).map_err(|_| "the grammar holds a NUL")?;
        self.grammar = (api.sampler_init_grammar)(vocab, text.as_ptr(), root.as_ptr());
        if self.grammar.is_null() {
          return Err("the grammar doesn't parse".into());
        }
      } else if let Some((grammar, triggers)) = lazy {
        let text = CString::new(grammar).map_err(|_| "the grammar holds a NUL")?;
        self.grammar = (api.sampler_init_grammar_lazy)(
          vocab,
          text.as_ptr(),
          root.as_ptr(),
          std::ptr::null(),
          0,
          triggers.as_ptr(),
          triggers.len(),
        );
        if self.grammar.is_null() {
          return Err("the tool-call grammar doesn't parse".into());
        }
      }
      (api.sampler_chain_add)(chain, (api.sampler_init_top_k)(top_k));
      (api.sampler_chain_add)(chain, (api.sampler_init_top_p)(top_p, 1));
      (api.sampler_chain_add)(chain, (api.sampler_init_temp)(temperature));
      (api.sampler_chain_add)(chain, (api.sampler_init_dist)(seed.unwrap_or(DEFAULT_SEED)));
    }
    Ok(())
  }

  /// Fills the candidates from the last decode's logits and runs the grammar and then the chain over them: the token
  /// drawn, if one was. Only after the grammar refused the chain's own draw.
  fn draw_with_grammar(&mut self) -> Option<Token> {
    let api = self.api;
    // SAFETY: -1 is the last token with logits, which the last decode asked for; the vocabulary's size is its row's.
    let logits = unsafe {
      let n_vocab = (api.vocab_n_tokens)(self.model.vocab).max(0) as usize;
      let row = (api.get_logits_ith)(self.ptr, -1);
      if row.is_null() {
        return None;
      }
      std::slice::from_raw_parts(row, n_vocab)
    };
    self.candidates.clear();
    self.candidates.extend(logits.iter().enumerate().map(|(id, &logit)| TokenData { id: id as i32, logit, p: 0.0 }));
    let mut array =
      TokenDataArray { data: self.candidates.as_mut_ptr(), size: self.candidates.len(), selected: -1, sorted: false };
    // SAFETY: the array points into `candidates`, which outlives the calls; samplers may reorder and shrink it.
    unsafe {
      (api.sampler_apply)(self.grammar, &mut array);
      (api.sampler_apply)(self.sampler, &mut array);
      let at = usize::try_from(array.selected).ok().filter(|&at| at < array.size)?;
      Some((*array.data.add(at)).id)
    }
  }

  /// Whether the grammar allows `token` next.
  fn allows(&self, token: Token) -> bool {
    let mut one = TokenData { id: token, logit: 1.0, p: 0.0 };
    let mut array = TokenDataArray { data: &mut one, size: 1, selected: -1, sorted: false };
    // SAFETY: an array of one candidate on the stack; the grammar sets its logit to -inf if it doesn't allow it.
    unsafe { (self.api.sampler_apply)(self.grammar, &mut array) };
    one.logit != f32::NEG_INFINITY
  }

  /// Samples the next token from the last decode's logits, and accepts it into the grammar and the chain.
  ///
  /// The grammar is checked against the token drawn, and only applied to the whole vocabulary when it refuses it (as
  /// llama.cpp's `common_sampler_sample` does by default). Applied first, it checked all 262,144 of Gemma's tokens for
  /// each one written: 8.6 tokens a second on the RTX against 23.7 without a grammar (local-llm.md). The usual draw
  /// stays in llama.cpp (`llama_sampler_sample`, which accepts into the chain): copying the logits here for each token
  /// cost 15 % in a debug build.
  pub fn sample(&mut self) -> Token {
    // SAFETY: a chain made by `start_sampler`; -1 is the last token with logits.
    let drawn = unsafe { (self.api.sampler_sample)(self.sampler, self.ptr, -1) };
    if self.grammar.is_null() {
      return drawn;
    }
    self.drawn += 1;
    let token = if self.allows(drawn) {
      drawn
    } else {
      self.refused += 1;
      let again = self.draw_with_grammar().unwrap_or(drawn);
      if self.refusals.len() < 60 {
        self.refusals.push((drawn, again));
      }
      again
    };
    // SAFETY: samplers made by `start_sampler`. A token the grammar refused (only if it refused everything) isn't
    // given to it: llama.cpp's grammar can't accept one. The chain's samplers keep no state from what they accept.
    unsafe {
      if self.allows(token) {
        (self.api.sampler_accept)(self.grammar, token);
      }
      if token != drawn {
        (self.api.sampler_accept)(self.sampler, token);
      }
    }
    token
  }

  pub fn end_sampler(&mut self) {
    // SAFETY: the chain, which frees what it owns, and the grammar, each once.
    unsafe {
      if !self.sampler.is_null() {
        (self.api.sampler_free)(self.sampler);
      }
      if !self.grammar.is_null() {
        (self.api.sampler_free)(self.grammar);
      }
    }
    self.sampler = std::ptr::null_mut();
    self.grammar = std::ptr::null_mut();
  }
}

impl Drop for Context {
  fn drop(&mut self) {
    self.end_sampler();
    // SAFETY: made once, freed once: the batch, then the context.
    unsafe {
      (self.api.batch_ext_free)(self.batch);
      (self.api.free)(self.ptr);
    }
  }
}

#[cfg(test)]
mod tests {
  use super::*;

  #[test]
  fn structs_match_the_c_api_on_x64() {
    // The sizes and offsets of llama.h's structs at b12840 with MSVC on x64: a mismatch would corrupt every call.
    assert_eq!(size_of::<ModelParams>(), 80);
    assert_eq!(std::mem::offset_of!(ModelParams, tensor_split), 40);
    assert_eq!(std::mem::offset_of!(ModelParams, vocab_only), 72);
    assert_eq!(std::mem::offset_of!(ModelParams, load_mtp), 77);
    assert_eq!(size_of::<ContextParams>(), 176);
    assert_eq!(std::mem::offset_of!(ContextParams, flash_attn_type), 52);
    assert_eq!(std::mem::offset_of!(ContextParams, yarn_orig_ctx), 80);
    assert_eq!(std::mem::offset_of!(ContextParams, cb_eval), 88);
    assert_eq!(std::mem::offset_of!(ContextParams, type_k), 104);
    assert_eq!(std::mem::offset_of!(ContextParams, moe_cache_size), 112);
    assert_eq!(std::mem::offset_of!(ContextParams, abort_callback), 128);
    assert_eq!(std::mem::offset_of!(ContextParams, embeddings), 144);
    assert_eq!(std::mem::offset_of!(ContextParams, swa_full), 148);
    assert_eq!(std::mem::offset_of!(ContextParams, samplers), 152);
    assert_eq!(size_of::<BuftOverride>(), 16);
    assert_eq!(size_of::<SamplerChainParams>(), 1);
  }

  fn engine_dir() -> std::path::PathBuf {
    let dir = std::path::PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("llm-runtime");
    assert!(dir.join("llama.dll").is_file(), "no engine in {}: run npm run desktop:llm-runtime", dir.display());
    dir
  }

  /// The defaults read back through these structs are llama.cpp's own (`llama_model_default_params` in
  /// `src/llama-model.cpp`, `llama_context_default_params` in `src/llama-context.cpp`, b12840), which a field out of
  /// order would garble.
  #[test]
  #[ignore = "needs src-tauri/llm-runtime: npm run desktop:llm-runtime"]
  fn the_defaults_read_back_as_llama_cpp_sets_them() {
    let api = Api::load(&engine_dir()).expect("llama.cpp loads");
    let m = api.model_default_params();
    assert!(m.devices.is_null() && m.tensor_buft_overrides.is_null() && m.tensor_split.is_null());
    assert_eq!((m.n_gpu_layers, m.split_mode, m.load_mode, m.lazy_mode, m.main_gpu), (-1, 1, -1, 1, 0));
    assert!(m.progress_callback.is_none() && m.kv_overrides.is_null());
    assert_eq!(
      (m.vocab_only, m.check_tensors, m.use_extra_bufts, m.no_host, m.no_alloc, m.load_mtp),
      (false, false, true, false, false, false)
    );
    let c = api.context_default_params();
    assert_eq!((c.n_ctx, c.n_batch, c.n_ubatch, c.n_seq_max, c.n_rs_seq), (512, 2048, 512, 1, 0));
    assert_eq!((c.n_outputs_max, c.n_outputs_max_per_seq), (0, 1));
    assert_eq!(c.flash_attn_type, FLASH_ATTN_AUTO);
    assert_eq!((c.rope_freq_base, c.yarn_ext_factor, c.yarn_beta_slow, c.yarn_orig_ctx), (0.0, -1.0, -1.0, 0));
    assert!(c.cb_eval.is_null());
    assert_eq!((c.type_k, c.type_v, c.moe_cache_size, c.moe_cache_cpu_share), (1, 1, 0, 0.0), "F16 caches");
    assert!(c.abort_callback.is_none());
    assert_eq!(
      (c.embeddings, c.offload_kqv, c.no_perf, c.op_offload, c.swa_full, c.kv_unified),
      (false, true, true, true, true, false),
      "swa_full defaults to on: the worker turns it off"
    );
    assert!(c.samplers.is_null() && c.n_samplers == 0 && c.ctx_other.is_null());
  }

  #[test]
  #[ignore = "needs src-tauri/llm-runtime and a graphics card"]
  fn the_engine_lists_the_cards() {
    let api = Api::load(&engine_dir()).expect("llama.cpp loads");
    let cards = api.cards();
    println!("{cards:#?}");
    assert!(!cards.is_empty());
    assert!(cards.iter().all(|c| !c.device.name.is_empty() && c.device.memory_bytes > 0));
    assert!(!api.cpu_buffer_type().is_null());
  }
}
