//! One request, from segments to a finished reply (Phase 40, decisions 6–9), written against `Engine` so the whole
//! loop runs in tests without llama.cpp. `run.rs` gives it the real context.
//!
//! 1. Tokenise the segments, special tokens on only where the page says (`tokens.rs`).
//! 2. **Too long** before any work: the prompt and the reply cap must fit in the context.
//! 3. Reuse the cached prefix (`prefix.rs`), restoring a checkpoint where the window has moved on.
//! 4. Read the rest of the prompt in chunks of about a second, checking the cancel flag between them: on a card the
//!    abort callback is seen only between `llama_process` calls (local-llm.md), and decision 3's cancel must hold.
//! 5. Save a checkpoint of the window layers where the prompt ends.
//! 6. Write until the end of the turn or the cap, checking the cancel flag after each token.

use super::error::LlmErrorKind;
use super::llama::DecodeError;
use super::prefix::{Checkpoints, Mark, Reuse, plan};
use super::protocol::{Event, GenerateRequest, Stop, Timings, Usage};
use super::tokens::{Token, Tokenizer, Utf8Stream, tokenize_segments};
use std::sync::atomic::{AtomicBool, Ordering};
use std::time::{Duration, Instant};

/// The first prompt chunk, before the speed is known.
const FIRST_CHUNK: usize = 128;
/// The smallest chunk: a chunk this small costs more in overhead than it saves in cancel time.
pub const MIN_CHUNK: usize = 32;
/// What a chunk should take, so a cancel is seen within about this.
const CHUNK_TIME: Duration = Duration::from_secs(1);
/// A prompt shorter than this isn't worth a checkpoint (each is about 300 MB for Gemma).
const MIN_CHECKPOINT_TOKENS: usize = 2048;

/// What a request needs from llama.cpp (`llama::Context`), or from a fake in tests.
pub trait Engine: Tokenizer {
  fn n_ctx(&self) -> u32;
  fn n_batch(&self) -> u32;
  /// The sliding window, 0 without one.
  fn n_swa(&self) -> i32;
  /// The smallest prompt chunk worth a `llama_process` call (each call can carry a fixed cost, such as uploading the
  /// experts to the card).
  fn min_chunk(&self) -> usize {
    MIN_CHUNK
  }
  /// The cache's lowest and highest position, -1 when empty.
  fn pos_min(&self) -> i32;
  fn pos_max(&self) -> i32;
  fn clear(&mut self);
  /// Removes positions from `from` on; false if it can't (the window layers').
  fn remove_from(&mut self, from: usize) -> bool;
  fn save_window(&self) -> Option<Vec<u8>>;
  fn restore_window(&mut self, data: &[u8]) -> bool;
  fn decode(&mut self, tokens: &[Token], first_pos: usize, logits: bool) -> Result<(), DecodeError>;
  fn start_sampler(&mut self, request: &GenerateRequest, triggers: &[Token]) -> Result<(), String>;
  fn sample(&mut self) -> Token;
  fn end_sampler(&mut self);
  /// Tokens the grammar has refused since the engine was made.
  fn grammar_refusals(&self) -> u64 {
    0
  }
}

/// What stays between requests: the tokens in the cache and the checkpoints (decision 9: one cache for every request).
#[derive(Debug, Default)]
pub struct Session {
  pub cached: Vec<Token>,
  pub checkpoints: Checkpoints<Vec<u8>>,
}

/// How a request failed.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Failure {
  pub kind: LlmErrorKind,
  pub detail: String,
}

impl Failure {
  fn new(kind: LlmErrorKind, detail: impl Into<String>) -> Self {
    Self { kind, detail: detail.into() }
  }

  fn of_decode(error: DecodeError) -> Self {
    match error {
      DecodeError::NoSlot => Self::new(LlmErrorKind::Memory, "no room in the cache for the batch"),
      DecodeError::Aborted => Self::new(LlmErrorKind::Cancelled, "cancelled"),
      DecodeError::Invalid => Self::new(LlmErrorKind::Engine, "llama.cpp refused the batch"),
      DecodeError::Fatal(status) => Self::new(LlmErrorKind::Gpu, format!("decoding failed (status {status})")),
    }
  }
}

/// Sizes prompt chunks to about `CHUNK_TIME` each, from the speed of the last one.
#[derive(Debug, Clone, Copy)]
pub struct ChunkSizer {
  size: usize,
  max: usize,
  min: usize,
}

impl ChunkSizer {
  pub fn new(n_batch: u32, min: usize) -> Self {
    let max = (n_batch as usize).max(MIN_CHUNK);
    let min = min.clamp(MIN_CHUNK, max);
    Self { size: FIRST_CHUNK.clamp(min, max), max, min }
  }

  pub fn size(&self) -> usize {
    self.size
  }

  /// After a chunk of `tokens` took `took`.
  pub fn measured(&mut self, tokens: usize, took: Duration) {
    let secs = took.as_secs_f64().max(1e-3);
    let per_sec = tokens as f64 / secs;
    self.size = ((per_sec * CHUNK_TIME.as_secs_f64()) as usize).clamp(self.min, self.max);
  }
}

fn cancelled(flag: &AtomicBool) -> bool {
  flag.load(Ordering::SeqCst)
}

/// The tokens a lazy grammar's triggers are: each must be one special token.
fn trigger_tokens(engine: &impl Engine, request: &GenerateRequest) -> Result<Vec<Token>, Failure> {
  let Some(lazy) = &request.lazy_grammar else { return Ok(Vec::new()) };
  lazy
    .triggers
    .iter()
    .map(|marker| match engine.tokenize(marker, true).map_err(|e| Failure::new(LlmErrorKind::Engine, e))?[..] {
      [token] if engine.is_special(token) => Ok(token),
      _ => Err(Failure::new(LlmErrorKind::Engine, "a trigger isn't one special token")),
    })
    .collect()
}

/// Serves `request`, emitting `Prompt` and `Token` events, and returns its `Done` (or its failure). The cache and the
/// session stay usable after a failure: they are trimmed to what is really in the cache.
pub fn generate(
  engine: &mut impl Engine,
  session: &mut Session,
  request: &GenerateRequest,
  cancel: &AtomicBool,
  emit: &mut dyn FnMut(Event),
) -> Result<Event, Failure> {
  let prompt = tokenize_segments(engine, &request.segments).map_err(|e| Failure::new(LlmErrorKind::Engine, e))?;
  if prompt.is_empty() {
    return Err(Failure::new(LlmErrorKind::Engine, "the prompt is empty"));
  }
  let n_ctx = engine.n_ctx() as usize;
  if prompt.len() + request.max_tokens as usize > n_ctx {
    return Err(Failure::new(
      LlmErrorKind::TooLong,
      format!("{} prompt tokens and a reply of up to {} for a context of {n_ctx}", prompt.len(), request.max_tokens),
    ));
  }
  let triggers = trigger_tokens(engine, request)?;
  if cancelled(cancel) {
    return Err(Failure::new(LlmErrorKind::Cancelled, "cancelled"));
  }

  let from = reuse(engine, session, &prompt);
  let result = read_and_write(engine, session, request, &prompt, from, &triggers, cancel, emit);
  engine.end_sampler();
  if result.is_err() {
    // What is really cached after a failure or a cancel (processed micro-batches stay).
    let held = (engine.pos_max() + 1).max(0) as usize;
    session.cached.truncate(held);
    session.checkpoints.keep_up_to(held);
  }
  result
}

/// Prepares the cache for `prompt`; returns how many of its tokens are cached.
fn reuse(engine: &mut impl Engine, session: &mut Session, prompt: &[Token]) -> usize {
  let marks = session.checkpoints.marks();
  let decision = plan(&session.cached, prompt, engine.pos_min(), engine.n_swa(), &marks);
  let from = match decision {
    Reuse::Keep { from } => engine.remove_from(from).then_some(from),
    Reuse::Restore { checkpoint, from } => {
      let restored = session.checkpoints.get(checkpoint).is_some_and(|data| engine.restore_window(data));
      (restored && engine.remove_from(from)).then_some(from)
    }
    Reuse::Full => None,
  };
  let from = from.unwrap_or_else(|| {
    engine.clear();
    0
  });
  session.cached.truncate(from);
  session.checkpoints.keep_up_to(from);
  from
}

#[allow(clippy::too_many_arguments)]
fn read_and_write(
  engine: &mut impl Engine,
  session: &mut Session,
  request: &GenerateRequest,
  prompt: &[Token],
  from: usize,
  triggers: &[Token],
  cancel: &AtomicBool,
  emit: &mut dyn FnMut(Event),
) -> Result<Event, Failure> {
  let id = request.id.as_str();
  let started = Instant::now();
  let total = (prompt.len() - from) as u32;
  let mut sizer = ChunkSizer::new(engine.n_batch(), engine.min_chunk());
  let mut at = from;
  emit(Event::Prompt { id: id.to_owned(), done: 0, total });
  while at < prompt.len() {
    if cancelled(cancel) {
      return Err(Failure::new(LlmErrorKind::Cancelled, "cancelled"));
    }
    let end = (at + sizer.size()).min(prompt.len());
    let chunk = &prompt[at..end];
    let t = Instant::now();
    engine.decode(chunk, at, end == prompt.len()).map_err(Failure::of_decode)?;
    sizer.measured(chunk.len(), t.elapsed());
    session.cached.extend_from_slice(chunk);
    at = end;
    emit(Event::Prompt { id: id.to_owned(), done: (at - from) as u32, total });
  }
  let prompt_sec = started.elapsed().as_secs_f64();

  if engine.n_swa() > 0
    && prompt.len() >= MIN_CHECKPOINT_TOKENS
    && let Some(data) = engine.save_window()
  {
    let mark = Mark { n_tokens: prompt.len(), pos_min: engine.pos_min(), pos_max: engine.pos_max() };
    session.checkpoints.push(mark, data);
  }

  engine.start_sampler(request, triggers).map_err(|e| Failure::new(LlmErrorKind::Engine, e))?;
  let refusals_before = engine.grammar_refusals();
  let writing = Instant::now();
  let mut text = Utf8Stream::default();
  let mut written = 0u32;
  let stop = loop {
    if cancelled(cancel) {
      return Err(Failure::new(LlmErrorKind::Cancelled, "cancelled"));
    }
    let token = engine.sample();
    if engine.is_end(token) {
      break Stop::End;
    }
    for (piece, special) in text.push(&engine.piece(token), engine.is_special(token)) {
      emit(Event::Token { id: id.to_owned(), text: piece, special });
    }
    written += 1;
    if written >= request.max_tokens {
      break Stop::Length;
    }
    let pos = session.cached.len();
    engine.decode(&[token], pos, true).map_err(Failure::of_decode)?;
    session.cached.push(token);
  };
  if let Some(rest) = text.flush() {
    emit(Event::Token { id: id.to_owned(), text: rest, special: false });
  }
  let output_sec = writing.elapsed().as_secs_f64();
  let per_sec = |n: u32, secs: f64| if secs > 0.0 { n as f64 / secs } else { 0.0 };
  Ok(Event::Done {
    id: id.to_owned(),
    stop,
    usage: Usage { prompt_tokens: prompt.len() as u32, cached_tokens: from as u32, output_tokens: written },
    timings: Timings {
      prompt_sec,
      output_sec,
      prompt_per_sec: per_sec(total, prompt_sec),
      output_per_sec: per_sec(written, output_sec),
      grammar_refusals: engine.grammar_refusals().saturating_sub(refusals_before),
    },
  })
}

#[cfg(test)]
pub(crate) mod tests {
  use super::super::protocol::{LazyGrammar, Sampling, Segment};
  use super::super::tokens::tests::{FakeTokenizer, special};
  use super::*;
  use std::collections::VecDeque;

  /// A cache of tokens with a sliding window, and a scripted reply.
  pub struct FakeEngine {
    pub n_ctx: u32,
    pub n_batch: u32,
    pub n_swa: i32,
    /// What the cache holds, by position.
    pub kv: Vec<Token>,
    /// The window layers hold positions from here (they drop what falls out of the window).
    pub window_from: usize,
    pub reply: VecDeque<Token>,
    /// Calls to `decode`, with their first position and length.
    pub decodes: Vec<(usize, usize)>,
    /// Fail the decode after this many calls.
    pub fail_after: Option<(usize, DecodeError)>,
    /// Set the cancel flag when the nth decode happens.
    pub cancel_at_decode: Option<(usize, &'static AtomicBool)>,
    pub sampler_started: Option<(Option<String>, Vec<Token>)>,
  }

  impl FakeEngine {
    pub fn new(reply: &str) -> Self {
      let mut reply: VecDeque<Token> = FakeTokenizer.tokenize(reply, true).unwrap().into();
      reply.push_back(special("<turn|>"));
      Self {
        n_ctx: 4096,
        n_batch: 512,
        n_swa: 0,
        kv: Vec::new(),
        window_from: 0,
        reply,
        decodes: Vec::new(),
        fail_after: None,
        cancel_at_decode: None,
        sampler_started: None,
      }
    }
  }

  impl Tokenizer for FakeEngine {
    fn tokenize(&self, text: &str, parse_special: bool) -> Result<Vec<Token>, String> {
      FakeTokenizer.tokenize(text, parse_special)
    }
    fn piece(&self, token: Token) -> Vec<u8> {
      FakeTokenizer.piece(token)
    }
    fn is_special(&self, token: Token) -> bool {
      FakeTokenizer.is_special(token)
    }
    fn is_end(&self, token: Token) -> bool {
      FakeTokenizer.is_end(token)
    }
  }

  impl Engine for FakeEngine {
    fn n_ctx(&self) -> u32 {
      self.n_ctx
    }
    fn n_batch(&self) -> u32 {
      self.n_batch
    }
    fn n_swa(&self) -> i32 {
      self.n_swa
    }
    fn pos_min(&self) -> i32 {
      if self.kv.is_empty() { -1 } else { self.window_from as i32 }
    }
    fn pos_max(&self) -> i32 {
      self.kv.len() as i32 - 1
    }
    fn clear(&mut self) {
      self.kv.clear();
      self.window_from = 0;
    }
    fn remove_from(&mut self, from: usize) -> bool {
      if self.n_swa > 0 && from < self.window_from && from < self.kv.len() {
        return false;
      }
      self.kv.truncate(from);
      true
    }
    fn save_window(&self) -> Option<Vec<u8>> {
      Some(self.kv.iter().flat_map(|t| t.to_le_bytes()).collect())
    }
    fn restore_window(&mut self, data: &[u8]) -> bool {
      self.kv = data.chunks(4).map(|b| Token::from_le_bytes([b[0], b[1], b[2], b[3]])).collect();
      self.window_from = self.kv.len().saturating_sub(self.n_swa as usize + 64);
      true
    }
    fn decode(&mut self, tokens: &[Token], first_pos: usize, _logits: bool) -> Result<(), DecodeError> {
      self.decodes.push((first_pos, tokens.len()));
      if let Some((n, flag)) = self.cancel_at_decode
        && self.decodes.len() == n
      {
        flag.store(true, Ordering::SeqCst);
      }
      if let Some((n, error)) = self.fail_after
        && self.decodes.len() > n
      {
        return Err(error);
      }
      assert_eq!(first_pos, self.kv.len(), "positions follow the cache");
      self.kv.extend_from_slice(tokens);
      if self.n_swa > 0 {
        self.window_from = self.kv.len().saturating_sub(self.n_swa as usize + 64);
      }
      Ok(())
    }
    fn start_sampler(&mut self, request: &GenerateRequest, triggers: &[Token]) -> Result<(), String> {
      if request.grammar.as_deref() == Some("bad") {
        return Err("the grammar doesn't parse".into());
      }
      self.sampler_started = Some((request.grammar.clone(), triggers.to_vec()));
      Ok(())
    }
    fn sample(&mut self) -> Token {
      self.reply.pop_front().unwrap_or(special("<turn|>"))
    }
    fn end_sampler(&mut self) {}
  }

  pub fn request(id: &str, segments: &[(&str, bool)], max_tokens: u32) -> GenerateRequest {
    GenerateRequest {
      id: id.into(),
      segments: segments.iter().map(|(t, s)| Segment { text: (*t).into(), special: *s }).collect(),
      grammar: None,
      lazy_grammar: None,
      max_tokens,
      sampling: Sampling::default(),
    }
  }

  fn run(engine: &mut FakeEngine, session: &mut Session, req: &GenerateRequest) -> (Result<Event, Failure>, Vec<Event>) {
    let cancel = AtomicBool::new(false);
    run_with(engine, session, req, &cancel)
  }

  fn run_with(
    engine: &mut FakeEngine,
    session: &mut Session,
    req: &GenerateRequest,
    cancel: &AtomicBool,
  ) -> (Result<Event, Failure>, Vec<Event>) {
    let mut events = Vec::new();
    let result = generate(engine, session, req, cancel, &mut |e| events.push(e));
    (result, events)
  }

  fn reply_of(events: &[Event]) -> String {
    events.iter().filter_map(|e| if let Event::Token { text, .. } = e { Some(text.as_str()) } else { None }).collect()
  }

  #[test]
  fn a_reply_streams_and_ends_with_the_turn() {
    let mut engine = FakeEngine::new("{\"a\":1}");
    let req = request("r1", &[("<|turn>user\n", true), ("Hej", false), ("<turn|>\n<|turn>model\n", true)], 100);
    let (result, events) = run(&mut engine, &mut Session::default(), &req);
    let Ok(Event::Done { stop, usage, .. }) = result else { panic!("{result:?}") };
    assert_eq!(stop, Stop::End);
    assert_eq!(reply_of(&events), "{\"a\":1}");
    assert_eq!(usage.output_tokens, 7);
    assert_eq!(usage.cached_tokens, 0);
    assert!(matches!(events.first(), Some(Event::Prompt { done: 0, .. })));
    assert!(events.iter().any(|e| matches!(e, Event::Prompt { done, total, .. } if done == total && *total > 0)));
  }

  #[test]
  fn a_prompt_too_long_for_the_context_fails_before_any_work() {
    let mut engine = FakeEngine::new("x");
    engine.n_ctx = 100;
    let (result, events) = run(&mut engine, &mut Session::default(), &request("r", &[("a".repeat(60).as_str(), false)], 50));
    assert_eq!(result.unwrap_err().kind, LlmErrorKind::TooLong);
    assert!(engine.decodes.is_empty(), "nothing decoded");
    assert!(events.is_empty());
    // Exactly at the context fits.
    let mut engine = FakeEngine::new("x");
    engine.n_ctx = 110;
    assert!(run(&mut engine, &mut Session::default(), &request("r", &[("a".repeat(60).as_str(), false)], 50)).0.is_ok());
  }

  #[test]
  fn the_cap_stops_the_reply() {
    let mut engine = FakeEngine::new("abcdefghij");
    let (result, events) = run(&mut engine, &mut Session::default(), &request("r", &[("q", false)], 4));
    let Ok(Event::Done { stop, usage, .. }) = result else { panic!() };
    assert_eq!((stop, usage.output_tokens), (Stop::Length, 4));
    assert_eq!(reply_of(&events), "abcd");
  }

  #[test]
  fn a_cancel_mid_prompt_stops_between_chunks_and_keeps_what_was_read() {
    static CANCEL: AtomicBool = AtomicBool::new(false);
    let mut engine = FakeEngine::new("x");
    engine.n_batch = 32;
    engine.cancel_at_decode = Some((2, &CANCEL));
    let mut session = Session::default();
    let long = "a".repeat(1000);
    let (result, _) = run_with(&mut engine, &mut session, &request("r", &[(long.as_str(), false)], 10), &CANCEL);
    assert_eq!(result.unwrap_err().kind, LlmErrorKind::Cancelled);
    assert_eq!(engine.decodes.len(), 2, "the cancel is seen before the third chunk");
    assert_eq!(session.cached.len(), engine.kv.len(), "the session knows what is cached");
    assert!(engine.kv.len() < 1000);
  }

  #[test]
  fn a_cancel_mid_reply_stops_after_the_token() {
    static CANCEL: AtomicBool = AtomicBool::new(false);
    let mut engine = FakeEngine::new("abcdefghijklmnop");
    // The prompt is one decode, then each token is sampled, sent, and decoded: the cancel comes with c's decode, and is
    // seen before d is sampled.
    engine.cancel_at_decode = Some((4, &CANCEL));
    let mut session = Session::default();
    let (result, events) = run_with(&mut engine, &mut session, &request("r", &[("q", false)], 100), &CANCEL);
    assert_eq!(result.unwrap_err().kind, LlmErrorKind::Cancelled);
    assert_eq!(reply_of(&events), "abc");
    assert_eq!(session.cached, engine.kv);
  }

  #[test]
  fn decodes_fail_with_their_kind() {
    for (error, kind) in [
      (DecodeError::NoSlot, LlmErrorKind::Memory),
      (DecodeError::Aborted, LlmErrorKind::Cancelled),
      (DecodeError::Invalid, LlmErrorKind::Engine),
      (DecodeError::Fatal(-3), LlmErrorKind::Gpu),
    ] {
      let mut engine = FakeEngine::new("abc");
      engine.fail_after = Some((1, error));
      let (result, _) = run(&mut engine, &mut Session::default(), &request("r", &[("q", false)], 10));
      assert_eq!(result.unwrap_err().kind, kind, "{error:?}");
    }
  }

  #[test]
  fn the_next_request_reads_only_what_differs() {
    let mut engine = FakeEngine::new("yes");
    let mut session = Session::default();
    let first = request("r1", &[("<|turn>user\n", true), ("one", false), ("<turn|>\n", true)], 10);
    run(&mut engine, &mut session, &first).0.unwrap();
    // The turn marker and "user" with its newline (1 + 5), "one" (3), the end marker and a newline (2); the reply's
    // "yes" follows in the cache.
    let first_len = 6 + 3 + 2;
    engine.reply = FakeTokenizer.tokenize("ok<turn|>", true).unwrap().into();
    engine.decodes.clear();
    let second = request("r2", &[("<|turn>user\n", true), ("one", false), ("<turn|>\n", true), ("two", false)], 10);
    let (result, _) = run(&mut engine, &mut session, &second);
    let Ok(Event::Done { usage, .. }) = result else { panic!() };
    assert_eq!(usage.cached_tokens as usize, first_len);
    assert_eq!(usage.prompt_tokens as usize, first_len + 3);
    assert_eq!(engine.decodes[0], (first_len, 3), "only the new part was read");
  }

  #[test]
  fn past_the_window_a_checkpoint_is_restored() {
    let long_reply = "r".repeat(600);
    let mut engine = FakeEngine::new(&long_reply);
    engine.n_swa = 256;
    engine.n_ctx = 16_384;
    let mut session = Session::default();
    let base = "a".repeat(3000);
    run(&mut engine, &mut session, &request("r1", &[(base.as_str(), false)], 1000)).0.unwrap();
    assert_eq!(session.checkpoints.len(), 1, "a checkpoint where the prompt ended");
    assert_eq!(session.cached.len(), 3600);
    // The 600-token reply moved the window past the prompt's end. The next prompt shares the first 3000 tokens, then
    // differs (the reply rendered as the template keeps it): only the checkpoint can serve it.
    engine.reply = FakeTokenizer.tokenize("ok<turn|>", true).unwrap().into();
    engine.decodes.clear();
    let next = format!("{base}XYZ");
    let (result, _) = run(&mut engine, &mut session, &request("r2", &[(next.as_str(), false)], 10));
    let Ok(Event::Done { usage, .. }) = result else { panic!("{result:?}") };
    assert_eq!(usage.cached_tokens, 3000);
    assert_eq!(engine.decodes[0], (3000, 3), "only the new part was read");
    // Without the checkpoint, the same step reads everything again.
    session.checkpoints.clear();
    engine.reply = FakeTokenizer.tokenize(&format!("{long_reply}<turn|>"), true).unwrap().into();
    run(&mut engine, &mut session, &request("r3", &[(next.as_str(), false)], 1000)).0.unwrap();
    session.checkpoints.clear();
    let (result, _) = run(&mut engine, &mut session, &request("r4", &[(base.as_str(), false), ("Q", false)], 10));
    let Ok(Event::Done { usage, .. }) = result else { panic!() };
    assert_eq!(usage.cached_tokens, 0);
  }

  #[test]
  fn a_lazy_grammars_triggers_are_special_tokens() {
    let mut engine = FakeEngine::new("hi");
    let mut req = request("r", &[("q", false)], 10);
    req.lazy_grammar = Some(LazyGrammar { grammar: "root ::= x".into(), triggers: vec!["<|tool_call>".into()] });
    run(&mut engine, &mut Session::default(), &req).0.unwrap();
    assert_eq!(engine.sampler_started.as_ref().unwrap().1, [special("<|tool_call>")]);
    // A trigger that isn't one special token is the page's mistake.
    let mut engine = FakeEngine::new("hi");
    req.lazy_grammar = Some(LazyGrammar { grammar: "root ::= x".into(), triggers: vec!["call:".into()] });
    assert_eq!(run(&mut engine, &mut Session::default(), &req).0.unwrap_err().kind, LlmErrorKind::Engine);
    assert!(engine.decodes.is_empty());
  }

  #[test]
  fn a_grammar_that_doesnt_parse_is_the_engines() {
    let mut engine = FakeEngine::new("hi");
    let mut req = request("r", &[("q", false)], 10);
    req.grammar = Some("bad".into());
    assert_eq!(run(&mut engine, &mut Session::default(), &req).0.unwrap_err().kind, LlmErrorKind::Engine);
  }

  #[test]
  fn a_tool_call_streams_its_markers_as_special() {
    let mut engine = FakeEngine::new("<|tool_call>call:search{q:<|\"|>x<|\"|>}<tool_call|>");
    let (_, events) = run(&mut engine, &mut Session::default(), &request("r", &[("q", false)], 100));
    let specials: Vec<&str> = events
      .iter()
      .filter_map(|e| if let Event::Token { text, special: true, .. } = e { Some(text.as_str()) } else { None })
      .collect();
    assert_eq!(specials, ["<|tool_call>", "<|\"|>", "<|\"|>", "<tool_call|>"]);
  }

  #[test]
  fn chunks_are_sized_to_about_a_second() {
    let mut s = ChunkSizer::new(512, MIN_CHUNK);
    assert_eq!(s.size(), 128);
    s.measured(128, Duration::from_millis(500));
    assert_eq!(s.size(), 256);
    s.measured(256, Duration::from_secs(4));
    assert_eq!(s.size(), 64);
    s.measured(64, Duration::from_secs(4));
    assert_eq!(s.size(), MIN_CHUNK, "a slow card reads small chunks");
    s.measured(32, Duration::from_millis(1));
    assert_eq!(s.size(), 512, "never more than a batch");
    assert_eq!(ChunkSizer::new(16, MIN_CHUNK).size(), MIN_CHUNK);
    let mut whole = ChunkSizer::new(512, 512);
    assert_eq!(whole.size(), 512, "a fixed cost a call: whole batches");
    whole.measured(512, Duration::from_secs(10));
    assert_eq!(whole.size(), 512);
  }

  #[test]
  fn an_empty_prompt_is_refused() {
    let mut engine = FakeEngine::new("x");
    assert_eq!(run(&mut engine, &mut Session::default(), &request("r", &[("", false)], 5)).0.unwrap_err().kind, LlmErrorKind::Engine);
  }
}
