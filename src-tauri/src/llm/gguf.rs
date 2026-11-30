//! The GGUF file's header, read without the weights, so placement (`placement.rs`) knows the sizes before anything is
//! loaded (Phase 40, decision 5). llama.cpp's own dry run (`no_alloc` and `llama_get_memory_breakdown`, as
//! `common/fit.cpp` uses) returns a C++ map from `src/llama-ext.h`, which Rust can't call.
//!
//! The format (GGUF v2 and v3, little-endian): magic `GGUF`, version, tensor count, key-value count, the key-values,
//! then each tensor's name, dimensions, type and offset. Only what placement needs is kept: numbers, booleans, short
//! strings, and arrays of numbers or booleans. Token lists and other string arrays are skipped.
//!
//! The KV cache's size follows llama.cpp at the pinned tag (b12840): `src/models/gemma4.cpp` (the window pattern, the
//! layers that share another's KV) and `src/llama-kv-cache-iswa.cpp` (the window layers hold `n_swa + n_ubatch`
//! cells, padded to 256).

use std::collections::HashMap;
use std::io::{BufReader, Read, Seek, SeekFrom};
use std::path::Path;

/// Longer strings are skipped (none that placement needs is long).
const MAX_STRING: u64 = 1 << 20;
/// Longer arrays are skipped (a layer pattern has one entry a layer).
const MAX_ARRAY: u64 = 4096;
/// The KV cache's cells are padded to this (`llama-kv-cache-iswa.cpp`).
const KV_PAD: u64 = 256;

#[derive(Debug, Clone, PartialEq)]
pub enum Value {
  Int(i64),
  Float(f64),
  Bool(bool),
  Str(String),
  Ints(Vec<i64>),
  Bools(Vec<bool>),
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Tensor {
  pub name: String,
  pub ggml_type: u32,
  pub dims: Vec<u64>,
  pub bytes: u64,
}

#[derive(Debug, Clone, PartialEq)]
pub struct Header {
  pub version: u32,
  pub values: HashMap<String, Value>,
  pub tensors: Vec<Tensor>,
}

/// ggml's block size and bytes a block (`type_traits` in `ggml/src/ggml.c`, b12840), for the types a model file can
/// hold. A type not here is refused, not guessed.
fn type_size(ggml_type: u32) -> Option<(u64, u64)> {
  Some(match ggml_type {
    0 => (1, 4),      // F32
    1 => (1, 2),      // F16
    2 => (32, 18),    // Q4_0
    3 => (32, 20),    // Q4_1
    6 => (32, 22),    // Q5_0
    7 => (32, 24),    // Q5_1
    8 => (32, 34),    // Q8_0
    10 => (256, 84),  // Q2_K
    11 => (256, 110), // Q3_K
    12 => (256, 144), // Q4_K
    13 => (256, 176), // Q5_K
    14 => (256, 210), // Q6_K
    20 => (32, 18),   // IQ4_NL
    23 => (256, 136), // IQ4_XS
    24 => (1, 1),     // I8
    25 => (1, 2),     // I16
    26 => (1, 4),     // I32
    27 => (1, 8),     // I64
    28 => (1, 8),     // F64
    30 => (1, 2),     // BF16
    39 => (32, 17),   // MXFP4
    _ => return None,
  })
}

/// A tensor's bytes in the file.
pub fn tensor_bytes(ggml_type: u32, dims: &[u64]) -> Result<u64, String> {
  let (block, size) = type_size(ggml_type).ok_or_else(|| format!("tensor type {ggml_type} isn't known"))?;
  let count = dims.iter().try_fold(1u64, |n, d| n.checked_mul(*d)).ok_or("a tensor's size overflows")?;
  if dims.first().is_some_and(|d| d % block != 0) {
    return Err(format!("a tensor of type {ggml_type} isn't a whole number of blocks"));
  }
  Ok(count / block * size)
}

struct Reader<R: Read + Seek> {
  inner: BufReader<R>,
}

impl<R: Read + Seek> Reader<R> {
  fn bytes<const N: usize>(&mut self) -> Result<[u8; N], String> {
    let mut buf = [0u8; N];
    self.inner.read_exact(&mut buf).map_err(|e| format!("reading the header: {e}"))?;
    Ok(buf)
  }
  fn u8(&mut self) -> Result<u8, String> {
    Ok(self.bytes::<1>()?[0])
  }
  fn u32(&mut self) -> Result<u32, String> {
    Ok(u32::from_le_bytes(self.bytes()?))
  }
  fn u64(&mut self) -> Result<u64, String> {
    Ok(u64::from_le_bytes(self.bytes()?))
  }
  fn skip(&mut self, n: u64) -> Result<(), String> {
    let n = i64::try_from(n).map_err(|_| "a length in the header is too large")?;
    self.inner.seek_relative(n).map_err(|e| format!("reading the header: {e}"))
  }
  fn string(&mut self) -> Result<Option<String>, String> {
    let len = self.u64()?;
    if len > MAX_STRING {
      self.skip(len)?;
      return Ok(None);
    }
    let mut buf = vec![0u8; len as usize];
    self.inner.read_exact(&mut buf).map_err(|e| format!("reading the header: {e}"))?;
    Ok(Some(String::from_utf8_lossy(&buf).into_owned()))
  }

  /// A scalar of GGUF type `t`, or None for a type that's skipped.
  fn scalar(&mut self, t: u32) -> Result<Option<Value>, String> {
    Ok(Some(match t {
      0 => Value::Int(self.u8()? as i64),
      1 => Value::Int(self.u8()? as i8 as i64),
      2 => Value::Int(u16::from_le_bytes(self.bytes()?) as i64),
      3 => Value::Int(i16::from_le_bytes(self.bytes()?) as i64),
      4 => Value::Int(self.u32()? as i64),
      5 => Value::Int(i32::from_le_bytes(self.bytes()?) as i64),
      6 => Value::Float(f32::from_le_bytes(self.bytes()?) as f64),
      7 => Value::Bool(self.u8()? != 0),
      8 => return Ok(self.string()?.map(Value::Str)),
      10 => Value::Int(self.u64()? as i64),
      11 => Value::Int(i64::from_le_bytes(self.bytes()?)),
      12 => Value::Float(f64::from_le_bytes(self.bytes()?)),
      _ => return Err(format!("value type {t} isn't known")),
    }))
  }

  fn value(&mut self, t: u32) -> Result<Option<Value>, String> {
    if t != 9 {
      return self.scalar(t);
    }
    let item = self.u32()?;
    let n = self.u64()?;
    let fixed = match item {
      0 | 1 | 7 => Some(1),
      2 | 3 => Some(2),
      4..=6 => Some(4),
      10..=12 => Some(8),
      _ => None,
    };
    match (item, fixed) {
      (7 | 0..=5 | 10 | 11, Some(_)) if n <= MAX_ARRAY => {
        let mut ints = Vec::with_capacity(n as usize);
        for _ in 0..n {
          match self.scalar(item)? {
            Some(Value::Int(v)) => ints.push(v),
            Some(Value::Bool(b)) => ints.push(b as i64),
            _ => return Err("an array item didn't read".into()),
          }
        }
        Ok(Some(if item == 7 { Value::Bools(ints.into_iter().map(|v| v != 0).collect()) } else { Value::Ints(ints) }))
      }
      (_, Some(size)) => {
        self.skip(n.checked_mul(size).ok_or("an array is too large")?)?;
        Ok(None)
      }
      (8, None) => {
        for _ in 0..n {
          let len = self.u64()?;
          self.skip(len)?;
        }
        Ok(None)
      }
      _ => Err(format!("array item type {item} isn't supported")),
    }
  }
}

/// Reads the header of the GGUF file at `path`.
pub fn read(path: &Path) -> Result<Header, String> {
  let file = std::fs::File::open(path).map_err(|e| format!("opening the model: {e}"))?;
  parse(file)
}

pub fn parse<R: Read + Seek>(source: R) -> Result<Header, String> {
  let mut r = Reader { inner: BufReader::with_capacity(1 << 16, source) };
  if &r.bytes::<4>()? != b"GGUF" {
    return Err("the model isn't a GGUF file".into());
  }
  let version = r.u32()?;
  if !(2..=3).contains(&version) {
    return Err(format!("GGUF version {version} isn't supported"));
  }
  let n_tensors = r.u64()?;
  let n_values = r.u64()?;
  let mut values = HashMap::new();
  for _ in 0..n_values {
    let key = r.string()?.ok_or("a key is too long")?;
    let t = r.u32()?;
    if let Some(value) = r.value(t)? {
      values.insert(key, value);
    }
  }
  let mut tensors = Vec::with_capacity(n_tensors.min(1 << 16) as usize);
  for _ in 0..n_tensors {
    let name = r.string()?.ok_or("a tensor's name is too long")?;
    let n_dims = r.u32()?;
    if n_dims > 8 {
      return Err(format!("tensor {name} has {n_dims} dimensions"));
    }
    let dims = (0..n_dims).map(|_| r.u64()).collect::<Result<Vec<_>, _>>()?;
    let ggml_type = r.u32()?;
    let _offset = r.u64()?;
    let bytes = tensor_bytes(ggml_type, &dims).map_err(|e| format!("{name}: {e}"))?;
    tensors.push(Tensor { name, ggml_type, dims, bytes });
  }
  // SeekFrom is only used to keep the reader's type honest; the weights after the header are never read.
  let _ = SeekFrom::Current(0);
  Ok(Header { version, values, tensors })
}

/// The tensors llama.cpp's `ffn_.*_exps` override puts on the processor (decision 5): the experts' weights and their
/// scales, never the shared expert (`ffn_gate`, `ffn_up`, `ffn_down`) or the router (`ffn_gate_inp`).
pub fn is_expert(name: &str) -> bool {
  name.split('.').any(|part| part.starts_with("ffn_") && part.ends_with("_exps"))
}

/// What Gemma needs to know about its own shape, for the KV cache.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Shape {
  pub arch: String,
  pub n_layer: u32,
  pub n_swa: u32,
  /// Per layer: whether it uses the sliding window.
  pub swa: Vec<bool>,
  /// Per layer: KV heads.
  pub head_count_kv: Vec<u32>,
  pub key_length: u32,
  pub value_length: u32,
  pub key_length_swa: u32,
  pub value_length_swa: u32,
  /// The last layers read another layer's KV and have none of their own.
  pub shared_kv_layers: u32,
  pub n_ctx_train: u32,
  pub n_vocab: u32,
  pub n_embd: u32,
}

/// Where the weights' bytes lie.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Default)]
pub struct Sizes {
  pub experts: u64,
  pub rest: u64,
  /// The largest of one layer's experts that can go on the card: all but `ffn_down_exps`, which the Vulkan engine
  /// keeps on the processor (local-llm.md, *Speeding up the RTX*).
  pub card_experts_per_layer: u64,
}

/// The expert tensor that always stays on the processor with the experts placed there.
pub const DOWN_EXPERTS: &str = "ffn_down_exps";

/// The layer a tensor belongs to (`blk.<n>.…`).
fn layer_of(name: &str) -> Option<u32> {
  name.strip_prefix("blk.")?.split('.').next()?.parse().ok()
}

impl Header {
  fn int(&self, key: &str) -> Option<i64> {
    match self.values.get(key)? {
      Value::Int(v) => Some(*v),
      _ => None,
    }
  }

  fn u32_of(&self, key: &str) -> Result<u32, String> {
    self.int(key).and_then(|v| u32::try_from(v).ok()).ok_or_else(|| format!("the model has no {key}"))
  }

  pub fn str(&self, key: &str) -> Option<&str> {
    match self.values.get(key)? {
      Value::Str(s) => Some(s),
      _ => None,
    }
  }

  pub fn sizes(&self) -> Sizes {
    let mut per_layer: HashMap<u32, u64> = HashMap::new();
    let mut sizes = self.tensors.iter().fold(Sizes::default(), |mut s, t| {
      if is_expert(&t.name) {
        s.experts += t.bytes;
        if let Some(il) = layer_of(&t.name).filter(|_| !t.name.split('.').any(|part| part == DOWN_EXPERTS)) {
          *per_layer.entry(il).or_default() += t.bytes;
        }
      } else {
        s.rest += t.bytes;
      }
      s
    });
    sizes.card_experts_per_layer = per_layer.into_values().max().unwrap_or(0);
    sizes
  }

  pub fn shape(&self) -> Result<Shape, String> {
    let arch = self.str("general.architecture").ok_or("the model names no architecture")?.to_owned();
    let key = |k: &str| format!("{arch}.{k}");
    let n_layer = self.u32_of(&key("block_count"))?;
    let per_layer = |k: &str| -> Result<Vec<u32>, String> {
      match self.values.get(&key(k)) {
        Some(Value::Int(v)) => Ok(vec![u32::try_from(*v).map_err(|_| format!("{k} is negative"))?; n_layer as usize]),
        Some(Value::Ints(v)) if v.len() == n_layer as usize => {
          v.iter().map(|x| u32::try_from(*x).map_err(|_| format!("{k} is negative"))).collect()
        }
        _ => Err(format!("the model has no usable {}", key(k))),
      }
    };
    let swa = match self.values.get(&key("attention.sliding_window_pattern")) {
      Some(Value::Bools(b)) if b.len() == n_layer as usize => b.clone(),
      None => vec![false; n_layer as usize],
      _ => return Err("the model's sliding-window pattern doesn't read".into()),
    };
    let key_length = self.u32_of(&key("attention.key_length"))?;
    let value_length = self.u32_of(&key("attention.value_length"))?;
    let n_vocab = match self.int(&key("vocab_size")) {
      Some(v) => v as u32,
      None => self.tensors.iter().find(|t| t.name == "token_embd.weight").and_then(|t| t.dims.get(1)).copied().unwrap_or(0)
        as u32,
    };
    Ok(Shape {
      n_layer,
      n_swa: self.int(&key("attention.sliding_window")).unwrap_or(0) as u32,
      swa,
      head_count_kv: per_layer("attention.head_count_kv")?,
      key_length,
      value_length,
      key_length_swa: self.int(&key("attention.key_length_swa")).map_or(key_length, |v| v as u32),
      value_length_swa: self.int(&key("attention.value_length_swa")).map_or(value_length, |v| v as u32),
      shared_kv_layers: self.int(&key("attention.shared_kv_layers")).unwrap_or(0) as u32,
      n_ctx_train: self.int(&key("context_length")).unwrap_or(0) as u32,
      n_vocab,
      n_embd: self.u32_of(&key("embedding_length"))?,
      arch,
    })
  }
}

fn pad(n: u64) -> u64 {
  n.div_ceil(KV_PAD) * KV_PAD
}

impl Shape {
  /// The KV cache's bytes at a context of `n_ctx` with micro-batches of `n_ubatch`, for a cache of `bytes_per_value`
  /// (2 for f16, the default). With `swa_full`, the window layers hold the whole context too.
  pub fn kv_bytes(&self, n_ctx: u32, n_ubatch: u32, bytes_per_value: u64, swa_full: bool) -> u64 {
    let base = pad(n_ctx as u64);
    let window = if swa_full || self.n_swa == 0 { base } else { pad(base.min(self.n_swa as u64 + n_ubatch as u64)) };
    let own = self.n_layer.saturating_sub(self.shared_kv_layers) as usize;
    (0..own)
      .map(|il| {
        let is_swa = self.swa.get(il).copied().unwrap_or(false);
        let (k, v) =
          if is_swa { (self.key_length_swa, self.value_length_swa) } else { (self.key_length, self.value_length) };
        let cells = if is_swa { window } else { base };
        cells * self.head_count_kv[il] as u64 * (k as u64 + v as u64) * bytes_per_value
      })
      .sum()
  }

  /// The window layers' state at one checkpoint (`prefix.rs`): their cells, with no full-attention layer.
  pub fn checkpoint_bytes(&self, n_ctx: u32, n_ubatch: u32, bytes_per_value: u64) -> u64 {
    let window = pad((n_ctx as u64).min(self.n_swa as u64 + n_ubatch as u64));
    let own = self.n_layer.saturating_sub(self.shared_kv_layers) as usize;
    (0..own)
      .filter(|il| self.swa.get(*il).copied().unwrap_or(false))
      .map(|il| window * self.head_count_kv[il] as u64 * (self.key_length_swa as u64 + self.value_length_swa as u64))
      .sum::<u64>()
      * bytes_per_value
  }
}

#[cfg(test)]
pub(crate) mod tests {
  use super::*;
  use std::io::Cursor;

  /// Writes a small GGUF header, for tests.
  #[derive(Default)]
  pub struct Writer {
    values: Vec<u8>,
    n_values: u64,
    tensors: Vec<u8>,
    n_tensors: u64,
  }

  fn string(out: &mut Vec<u8>, s: &str) {
    out.extend((s.len() as u64).to_le_bytes());
    out.extend(s.as_bytes());
  }

  impl Writer {
    fn key(&mut self, key: &str, t: u32) -> &mut Vec<u8> {
      self.n_values += 1;
      string(&mut self.values, key);
      self.values.extend(t.to_le_bytes());
      &mut self.values
    }
    pub fn u32(mut self, key: &str, v: u32) -> Self {
      self.key(key, 4).extend(v.to_le_bytes());
      self
    }
    pub fn str(mut self, key: &str, v: &str) -> Self {
      let out = self.key(key, 8);
      string(out, v);
      self
    }
    pub fn bools(mut self, key: &str, v: &[bool]) -> Self {
      let out = self.key(key, 9);
      out.extend(7u32.to_le_bytes());
      out.extend((v.len() as u64).to_le_bytes());
      out.extend(v.iter().map(|b| *b as u8));
      self
    }
    pub fn i32s(mut self, key: &str, v: &[i32]) -> Self {
      let out = self.key(key, 9);
      out.extend(5u32.to_le_bytes());
      out.extend((v.len() as u64).to_le_bytes());
      v.iter().for_each(|x| out.extend(x.to_le_bytes()));
      self
    }
    pub fn strings(mut self, key: &str, v: &[&str]) -> Self {
      let out = self.key(key, 9);
      out.extend(8u32.to_le_bytes());
      out.extend((v.len() as u64).to_le_bytes());
      v.iter().for_each(|s| string(out, s));
      self
    }
    pub fn floats(mut self, key: &str, n: usize) -> Self {
      let out = self.key(key, 9);
      out.extend(6u32.to_le_bytes());
      out.extend((n as u64).to_le_bytes());
      (0..n).for_each(|i| out.extend((i as f32).to_le_bytes()));
      self
    }
    pub fn tensor(mut self, name: &str, ggml_type: u32, dims: &[u64]) -> Self {
      self.n_tensors += 1;
      string(&mut self.tensors, name);
      self.tensors.extend((dims.len() as u32).to_le_bytes());
      dims.iter().for_each(|d| self.tensors.extend(d.to_le_bytes()));
      self.tensors.extend(ggml_type.to_le_bytes());
      self.tensors.extend(0u64.to_le_bytes());
      self
    }
    pub fn bytes(&self) -> Vec<u8> {
      let mut out = b"GGUF".to_vec();
      out.extend(3u32.to_le_bytes());
      out.extend(self.n_tensors.to_le_bytes());
      out.extend(self.n_values.to_le_bytes());
      out.extend(&self.values);
      out.extend(&self.tensors);
      out.extend([0u8; 64]); // where the weights would start
      out
    }
  }

  /// A small Gemma 4: 6 layers, the last of each 3 global, the last 2 sharing KV.
  pub fn small_gemma() -> Writer {
    Writer::default()
      .str("general.architecture", "gemma4")
      .u32("general.alignment", 32)
      .u32("gemma4.block_count", 6)
      .u32("gemma4.context_length", 262_144)
      .u32("gemma4.embedding_length", 64)
      .u32("gemma4.attention.sliding_window", 1024)
      .bools("gemma4.attention.sliding_window_pattern", &[true, true, false, true, true, false])
      .i32s("gemma4.attention.head_count_kv", &[8, 8, 2, 8, 8, 2])
      .u32("gemma4.attention.key_length", 512)
      .u32("gemma4.attention.value_length", 512)
      .u32("gemma4.attention.key_length_swa", 256)
      .u32("gemma4.attention.value_length_swa", 256)
      .u32("gemma4.attention.shared_kv_layers", 2)
      .strings("tokenizer.ggml.tokens", &["<pad>", "<|turn>", "hello"])
      .floats("tokenizer.ggml.scores", 5000)
      .str("tokenizer.chat_template", "{{ bos_token }}")
      .tensor("token_embd.weight", 2, &[64, 3])
      .tensor("blk.0.attn_q.weight", 2, &[64, 64])
      .tensor("blk.0.ffn_gate_inp.weight", 0, &[64, 4])
      .tensor("blk.0.ffn_gate.weight", 1, &[64, 32])
      .tensor("blk.0.ffn_gate_up_exps.weight", 2, &[64, 64, 4])
      .tensor("blk.0.ffn_down_exps.weight", 2, &[32, 64, 4])
      .tensor("blk.0.ffn_down_exps.scale", 0, &[4])
  }

  fn header(w: &Writer) -> Header {
    parse(Cursor::new(w.bytes())).unwrap()
  }

  #[test]
  fn the_header_reads_without_the_weights() {
    let h = header(&small_gemma());
    assert_eq!(h.version, 3);
    assert_eq!(h.str("general.architecture"), Some("gemma4"));
    assert_eq!(h.str("tokenizer.chat_template"), Some("{{ bos_token }}"));
    assert!(!h.values.contains_key("tokenizer.ggml.tokens"), "string arrays are skipped");
    assert!(!h.values.contains_key("tokenizer.ggml.scores"), "long arrays are skipped");
    assert_eq!(h.tensors.len(), 7);
    assert_eq!(h.tensors[0], Tensor { name: "token_embd.weight".into(), ggml_type: 2, dims: vec![64, 3], bytes: 2 * 3 * 18 });
  }

  #[test]
  fn tensor_sizes_follow_ggml_blocks() {
    assert_eq!(tensor_bytes(2, &[4096, 4096]), Ok(4096 * 4096 / 32 * 18), "Q4_0");
    assert_eq!(tensor_bytes(0, &[10]), Ok(40), "F32");
    assert_eq!(tensor_bytes(30, &[3, 5]), Ok(30), "BF16");
    assert_eq!(tensor_bytes(12, &[512]), Ok(2 * 144), "Q4_K");
    assert!(tensor_bytes(2, &[33]).is_err(), "not whole blocks");
    assert!(tensor_bytes(99, &[32]).unwrap_err().contains("isn't known"));
  }

  #[test]
  fn an_unknown_tensor_type_is_refused() {
    let w = Writer::default().str("general.architecture", "gemma4").tensor("x", 41, &[32]);
    assert!(parse(Cursor::new(w.bytes())).unwrap_err().contains("x: tensor type 41"));
  }

  #[test]
  fn not_a_gguf_file() {
    assert!(parse(Cursor::new(b"PK\x03\x04 a zip".to_vec())).is_err());
    assert!(parse(Cursor::new(b"GGUF\x09\0\0\0".to_vec())).unwrap_err().contains("version 9"));
    assert!(parse(Cursor::new(b"GG".to_vec())).is_err());
  }

  #[test]
  fn the_experts_are_the_exps_tensors() {
    assert!(is_expert("blk.3.ffn_gate_up_exps.weight"));
    assert!(is_expert("blk.3.ffn_down_exps.scale"));
    assert!(is_expert("blk.29.ffn_up_exps.weight"));
    assert!(!is_expert("blk.3.ffn_gate.weight"), "the shared expert stays on the card");
    assert!(!is_expert("blk.3.ffn_gate_inp.weight"), "the router stays on the card");
    assert!(!is_expert("token_embd.weight"));
    let s = header(&small_gemma()).sizes();
    assert_eq!(s.experts, 64 * 64 * 4 / 32 * 18 + 32 * 64 * 4 / 32 * 18 + 4 * 4);
    assert_eq!(s.rest, 2 * 3 * 18 + 64 * 64 / 32 * 18 + 64 * 4 * 4 + 64 * 32 * 2);
    assert_eq!(s.card_experts_per_layer, 64 * 64 * 4 / 32 * 18, "the gate and up experts, not the down ones or their scale");
  }

  #[test]
  fn the_shape_and_its_kv_cache() {
    let shape = header(&small_gemma()).shape().unwrap();
    assert_eq!((shape.n_layer, shape.n_swa, shape.shared_kv_layers, shape.n_embd), (6, 1024, 2, 64));
    assert_eq!(shape.head_count_kv, [8, 8, 2, 8, 8, 2]);
    assert_eq!(shape.n_vocab, 3, "from token_embd without a vocab_size");
    // Layers 0–3 have their own KV: three window layers (8 heads × (256 + 256)) and one global (2 × (512 + 512)).
    let window = (1024u64 + 512).div_ceil(256) * 256;
    let global = 65_536u64;
    let expected = 3 * window * 8 * 512 * 2 + global * 2 * 1024 * 2;
    assert_eq!(shape.kv_bytes(65_536, 512, 2, false), expected);
    // A full-size window cache gives every window layer the whole context.
    assert_eq!(shape.kv_bytes(65_536, 512, 2, true), 3 * global * 8 * 512 * 2 + global * 2 * 1024 * 2);
    // A short context: the window is no larger than it.
    assert_eq!(shape.kv_bytes(1000, 512, 2, false), 3 * 1024 * 8 * 512 * 2 + 1024 * 2 * 1024 * 2);
    assert_eq!(shape.checkpoint_bytes(65_536, 512, 2), 3 * window * 8 * 512 * 2);
  }

  #[test]
  fn a_model_without_its_shape_says_what_is_missing() {
    let w = Writer::default().str("general.architecture", "gemma4");
    assert!(header(&w).shape().unwrap_err().contains("gemma4.block_count"));
  }

  /// The real file: its shape and sizes, for local-llm.md. `cargo test -- --ignored the_real_files_header`.
  #[test]
  #[ignore = "needs .llm-pack: npm run desktop:fetch-models -- --llm"]
  fn the_real_files_header() {
    let def = crate::packs::llm::compiled();
    let path = std::path::PathBuf::from(env!("CARGO_MANIFEST_DIR"))
      .join("../.llm-pack")
      .join(&def.id)
      .join(&def.models[0].file);
    let h = read(&path).unwrap();
    let shape = h.shape().unwrap();
    let sizes = h.sizes();
    let types: std::collections::BTreeMap<u32, usize> =
      h.tensors.iter().fold(Default::default(), |mut m, t| {
        *m.entry(t.ggml_type).or_default() += 1;
        m
      });
    println!("{shape:#?}");
    println!("tensors {}, by type {types:?}", h.tensors.len());
    println!("experts {} rest {} (file {})", sizes.experts, sizes.rest, def.models[0].bytes);
    for n_ctx in [32_768, 65_536] {
      println!("kv at {n_ctx}: {} (swa_full {})", shape.kv_bytes(n_ctx, 512, 2, false), shape.kv_bytes(n_ctx, 512, 2, true));
    }
    println!("checkpoint {}", shape.checkpoint_bytes(65_536, 512, 2));
    assert_eq!(shape.arch, "gemma4");
    assert_eq!(shape.n_layer, 30);
    assert!(sizes.experts + sizes.rest < def.models[0].bytes);
    assert!(sizes.experts > sizes.rest);
    assert_eq!(sizes.card_experts_per_layer, 285_474_816, "ffn_gate_up_exps, 272.25 MiB");
  }
}
