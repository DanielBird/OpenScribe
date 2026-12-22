//! The app's side of Gemma's worker (Phase 40, decisions 3 and 14), as a state machine with no processes, threads or
//! clocks: `Host::on` takes what happened and the time, and says what to do. `worker.rs` carries it out with a real
//! process, so every rule here is a plain unit test.
//!
//! - **One request at a time.** The rest wait in order, each told `waiting`.
//! - **The worker is started by the first request** and loads the model once. A request sends its `generate` only once
//!   the worker is `ready`; until then it is told `loading`. A request for another card (or file) ends an idle worker
//!   and starts one for it.
//! - **Cancel doesn't end the worker.** A waiting request is dropped at once, and one waiting for the load is finished
//!   at once while the load carries on. A running one is told to stop; if the worker hasn't confirmed within
//!   `CANCEL_GRACE`, it is ended, and the next request loads again.
//! - **It ends after `IDLE_TIMEOUT` without a request,** for a transcription on its card while it is idle (`MakeWay`),
//!   before **Remove** (`EndForRemoval`), and with the app (its job object).

use super::error::{LlmError, LlmErrorKind};
use super::protocol::{Device, Event, GenerateRequest, Placement, Request, Stop, Usage};
use crate::shared::detail::without_path;
use serde::Serialize;
use std::collections::VecDeque;
use std::path::PathBuf;
use std::time::{Duration, Instant};

/// How long a running request's cancel may take before the worker is ended (decision 3).
pub const CANCEL_GRACE: Duration = Duration::from_secs(5);
/// How long the worker keeps the model loaded after the last request (decision 3).
pub const IDLE_TIMEOUT: Duration = Duration::from_secs(10 * 60);
/// How many cancels that came before their request are remembered (as the speech commands').
const EARLY_CANCELS: usize = 8;

/// Each worker started gets the next number, so what an ended one still says is ignored.
pub type WorkerId = u64;

/// How a worker is loaded: the `load` request's fields. A request that needs other ones ends an idle worker.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct LoadSpec {
  pub model: PathBuf,
  pub runtime_dir: PathBuf,
  /// The card the page saved; none is the default card (decision 5).
  pub device: Option<Device>,
  pub n_ctx: u32,
  /// A debug build's scripted worker.
  pub fake: Option<PathBuf>,
}

impl LoadSpec {
  pub fn request(&self) -> Request {
    Request::Load {
      model: self.model.clone(),
      runtime_dir: self.runtime_dir.clone(),
      device: self.device.clone(),
      n_ctx: self.n_ctx,
      fake: self.fake.clone(),
    }
  }
}

/// What the page hears while its request is going (`onEvent`; `bridge.ts` reads each with a zod schema).
#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(tag = "event", rename_all = "kebab-case")]
pub enum PageEvent {
  /// Another request is running or waiting before this one: "Waiting for Gemma…".
  Waiting,
  /// The model is being loaded for this request: "Loading Gemma…".
  Loading,
  /// Prompt tokens read so far, of those to read.
  Prompt { done: u32, total: u32 },
  /// A piece of the reply; `special` only for the vocabulary's control tokens (decision 7).
  Token { text: String, special: bool },
}

/// A request's timings, for Settings' Timings (decision 12).
#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct LocalLlmTimings {
  /// The card the worker loaded the model on, and where the weights went.
  pub card: Device,
  pub placement: Placement,
  /// How long the worker took to load the model, and whether this request waited for it.
  pub load_sec: f64,
  pub loaded_now: bool,
  pub prompt_sec: f64,
  pub output_sec: f64,
  pub prompt_per_sec: f64,
  pub output_per_sec: f64,
  /// With the experts on the processor, the last layers whose experts went on the card (placement's count).
  pub card_expert_layers: u32,
  /// Tokens the grammar refused and the worker drew again.
  pub grammar_refusals: u64,
}

/// What a finished request gives the page.
#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct LocalLlmResult {
  pub stop: Stop,
  pub usage: Usage,
  pub timings: LocalLlmTimings,
}

pub type Outcome = Result<LocalLlmResult, LlmError>;

#[derive(Debug)]
pub enum Input {
  /// The page's request, with `request.id` set to `id`.
  Generate { id: String, request: GenerateRequest, load: LoadSpec },
  Cancel(String),
  /// A line from worker `wid`.
  Worker(WorkerId, Event),
  /// Worker `wid` exited, with its exit code and the last lines of its stderr.
  Exited { wid: WorkerId, code: Option<i32>, stderr: String },
  /// Time has passed: a cancel's grace or the idle time may be over.
  Tick,
  /// A transcription is about to start on this card (decision 14).
  MakeWay(Device),
  /// **Remove** is about to delete the model's file.
  EndForRemoval,
  /// The page was loaded again (F5): its requests are gone.
  PageGone,
}

#[derive(Debug, PartialEq)]
pub enum Action {
  /// Start worker `wid` and send it `load`.
  Spawn { wid: WorkerId, load: Request },
  /// Write a line to worker `wid`.
  Send(WorkerId, Request),
  /// End worker `wid` and wait for it to exit.
  Kill(WorkerId),
  Emit(String, PageEvent),
  Finish(String, Outcome),
  /// The answer to `MakeWay` (whether the worker was ended) or `EndForRemoval` (whether removal may go on).
  Answer(bool),
}

#[derive(Debug, Clone, PartialEq)]
enum Phase {
  Loading,
  Ready { card: Device, placement: Placement, load_sec: f64, card_expert_layers: u32 },
}

impl Phase {
  fn card(&self) -> Option<Device> {
    match self {
      Self::Ready { card, .. } => Some(card.clone()),
      Self::Loading => None,
    }
  }
}

#[derive(Debug)]
struct Worker {
  wid: WorkerId,
  load: LoadSpec,
  phase: Phase,
}

#[derive(Debug)]
struct Running {
  id: String,
  request: GenerateRequest,
  /// Its `generate` has gone to the worker (after `ready`).
  sent: bool,
  /// It waited for the worker to load.
  loaded_now: bool,
  /// When the worker is ended if it hasn't confirmed a cancel.
  cancel_by: Option<Instant>,
}

#[derive(Debug)]
struct Pending {
  id: String,
  request: GenerateRequest,
  load: LoadSpec,
}

#[derive(Debug)]
pub struct Host {
  idle_timeout: Duration,
  next_wid: WorkerId,
  worker: Option<Worker>,
  running: Option<Running>,
  queue: VecDeque<Pending>,
  early_cancels: VecDeque<String>,
  /// Since when the worker has been ready with nothing to do.
  idle_since: Option<Instant>,
}

fn cancelled(detail: &str) -> Outcome {
  Err(LlmError::new(LlmErrorKind::Cancelled, detail))
}

/// A worker that exited without saying why (decision 13). Every Gemma worker runs on a card, so it is the card's
/// (`gpu`), unless Windows says it ran out of memory. The engine's own lines are kept, without the files' paths.
pub fn crashed(code: Option<i32>, stderr: &str, load: &LoadSpec) -> LlmError {
  const STATUS_NO_MEMORY: i32 = 0xC000_0017_u32 as i32;
  let kind = if code == Some(STATUS_NO_MEMORY) { LlmErrorKind::Memory } else { LlmErrorKind::Gpu };
  let exit = code.map(|c| format!("0x{:08X}", c as u32)).unwrap_or_else(|| "none".into());
  let detail = format!("Gemma's engine stopped unexpectedly (exit code {exit})\n{}", stderr.trim());
  let detail = without_path(detail.trim(), &load.model, "<model>");
  LlmError::new(kind, without_path(&detail, &load.runtime_dir, "<runtime>"))
}

impl Host {
  pub fn new(idle_timeout: Duration) -> Self {
    Self {
      idle_timeout,
      next_wid: 1,
      worker: None,
      running: None,
      queue: VecDeque::new(),
      early_cancels: VecDeque::new(),
      idle_since: None,
    }
  }

  /// A request is running or waiting: closing the window asks first, and the worker isn't idle.
  pub fn is_busy(&self) -> bool {
    self.running.is_some() || !self.queue.is_empty()
  }

  /// Whether a worker is started (loading or loaded).
  pub fn has_worker(&self) -> bool {
    self.worker.is_some()
  }

  /// When `Tick` next has something to do, if ever.
  pub fn next_deadline(&self) -> Option<Instant> {
    let cancel = self.running.as_ref().and_then(|r| r.cancel_by);
    let idle = self.idle_since.filter(|_| !self.is_busy() && self.is_ready()).map(|t| t + self.idle_timeout);
    match (cancel, idle) {
      (Some(a), Some(b)) => Some(a.min(b)),
      (a, b) => a.or(b),
    }
  }

  fn is_ready(&self) -> bool {
    matches!(self.worker, Some(Worker { phase: Phase::Ready { .. }, .. }))
  }

  /// The card the worker loaded the model on, once it's ready: a failure's `card`.
  fn ready_card(&self) -> Option<Device> {
    self.worker.as_ref().and_then(|w| w.phase.card())
  }

  pub fn on(&mut self, input: Input, now: Instant) -> Vec<Action> {
    let mut out = Vec::new();
    match input {
      Input::Generate { id, request, load } => self.generate(id, request, load, now, &mut out),
      Input::Cancel(id) => self.cancel(&id, now, &mut out),
      Input::Worker(wid, event) if self.worker.as_ref().is_some_and(|w| w.wid == wid) => {
        self.event(event, now, &mut out);
      }
      Input::Worker(..) => {}
      Input::Exited { wid, code, stderr } if self.worker.as_ref().is_some_and(|w| w.wid == wid) => {
        self.exited(code, &stderr, now, &mut out);
      }
      Input::Exited { .. } => {}
      Input::Tick => self.tick(now, &mut out),
      Input::MakeWay(device) => {
        let on_its_card = self.worker.as_ref().is_some_and(|w| match &w.phase {
          Phase::Ready { card, .. } => *card == device,
          // Loading for the default card, which isn't known until it's ready: it may be this one. Nothing waits for an
          // idle load, so ending it costs only a load later.
          Phase::Loading => w.load.device.as_ref().is_none_or(|d| *d == device),
        });
        let end = on_its_card && !self.is_busy();
        if end {
          self.end_worker(&mut out);
        }
        out.push(Action::Answer(end));
      }
      Input::EndForRemoval => {
        let free = !self.is_busy();
        if free && self.worker.is_some() {
          self.end_worker(&mut out);
        }
        out.push(Action::Answer(free));
      }
      Input::PageGone => {
        for pending in std::mem::take(&mut self.queue) {
          out.push(Action::Finish(pending.id, cancelled("the page was loaded again")));
        }
        if let Some(id) = self.running.as_ref().map(|r| r.id.clone()) {
          self.cancel(&id, now, &mut out);
        }
      }
    }
    out
  }

  fn generate(&mut self, id: String, request: GenerateRequest, load: LoadSpec, now: Instant, out: &mut Vec<Action>) {
    if let Some(at) = self.early_cancels.iter().position(|c| *c == id) {
      self.early_cancels.remove(at);
      out.push(Action::Finish(id, cancelled("cancelled before it began")));
      return;
    }
    let pending = Pending { id, request, load };
    if self.is_busy() {
      out.push(Action::Emit(pending.id.clone(), PageEvent::Waiting));
      self.queue.push_back(pending);
    } else {
      self.start(pending, now, out);
    }
  }

  /// Starts `pending` on the worker, starting one first if there's none or it was loaded otherwise.
  fn start(&mut self, pending: Pending, _now: Instant, out: &mut Vec<Action>) {
    if self.worker.as_ref().is_some_and(|w| w.load != pending.load) {
      self.end_worker(out);
    }
    if self.worker.is_none() {
      let wid = self.next_wid;
      self.next_wid += 1;
      out.push(Action::Spawn { wid, load: pending.load.request() });
      self.worker = Some(Worker { wid, load: pending.load, phase: Phase::Loading });
    }
    self.idle_since = None;
    let ready = self.is_ready();
    let mut running =
      Running { id: pending.id, request: pending.request, sent: false, loaded_now: !ready, cancel_by: None };
    if ready {
      self.send_generate(&mut running, out);
    } else {
      out.push(Action::Emit(running.id.clone(), PageEvent::Loading));
    }
    self.running = Some(running);
  }

  fn send_generate(&self, running: &mut Running, out: &mut Vec<Action>) {
    if let Some(worker) = &self.worker {
      out.push(Action::Send(worker.wid, Request::Generate(running.request.clone())));
      running.sent = true;
    }
  }

  /// The running request has ended: the next one starts, or the worker is idle from now.
  fn after_request(&mut self, now: Instant, out: &mut Vec<Action>) {
    match self.queue.pop_front() {
      Some(next) => self.start(next, now, out),
      None => self.idle_since = self.worker.as_ref().map(|_| now),
    }
  }

  fn end_worker(&mut self, out: &mut Vec<Action>) {
    if let Some(worker) = self.worker.take() {
      out.push(Action::Kill(worker.wid));
    }
    self.idle_since = None;
  }

  fn finish_running(&mut self, outcome: Outcome, out: &mut Vec<Action>) {
    if let Some(running) = self.running.take() {
      out.push(Action::Finish(running.id, outcome));
    }
  }

  /// The worker failed while loading: the request that waited for it, and every one after it, fail the same way. Each
  /// would load 14 GB again to fail as this one did (decision 13: the pipeline's queue stops on these too).
  fn fail_all(&mut self, error: &LlmError, out: &mut Vec<Action>) {
    self.finish_running(Err(error.clone()), out);
    for pending in std::mem::take(&mut self.queue) {
      out.push(Action::Finish(pending.id, Err(error.clone())));
    }
  }

  fn running_id(&self) -> Option<&str> {
    self.running.as_ref().filter(|r| r.sent).map(|r| r.id.as_str())
  }

  fn event(&mut self, event: Event, now: Instant, out: &mut Vec<Action>) {
    match event {
      Event::Loading => {}
      Event::Ready { card, placement, load_sec, budget, .. } => {
        if let Some(worker) = &mut self.worker {
          worker.phase = Phase::Ready { card, placement, load_sec, card_expert_layers: budget.card_expert_layers };
        }
        match self.running.take() {
          Some(mut running) if !running.sent => {
            self.send_generate(&mut running, out);
            self.running = Some(running);
          }
          Some(running) => self.running = Some(running),
          None => self.after_request(now, out),
        }
      }
      Event::Prompt { id, done, total } if self.running_id() == Some(id.as_str()) => {
        out.push(Action::Emit(id, PageEvent::Prompt { done, total }));
      }
      Event::Token { id, text, special } if self.running_id() == Some(id.as_str()) => {
        out.push(Action::Emit(id, PageEvent::Token { text, special }));
      }
      Event::Done { id, stop, usage, timings } if self.running_id() == Some(id.as_str()) => {
        let loaded_now = self.running.as_ref().is_some_and(|r| r.loaded_now);
        let outcome = match self.worker.as_ref().map(|w| &w.phase) {
          Some(Phase::Ready { card, placement, load_sec, card_expert_layers }) => Ok(LocalLlmResult {
            stop,
            usage,
            timings: LocalLlmTimings {
              card: card.clone(),
              placement: *placement,
              load_sec: *load_sec,
              loaded_now,
              prompt_sec: timings.prompt_sec,
              output_sec: timings.output_sec,
              prompt_per_sec: timings.prompt_per_sec,
              output_per_sec: timings.output_per_sec,
              card_expert_layers: *card_expert_layers,
              grammar_refusals: timings.grammar_refusals,
            },
          }),
          _ => Err(LlmError::new(LlmErrorKind::Engine, "a reply before the model was loaded")),
        };
        self.finish_running(outcome, out);
        self.after_request(now, out);
      }
      Event::Error { id: Some(id), kind, detail } if self.running_id() == Some(id.as_str()) => {
        let card = self.ready_card();
        self.finish_running(Err(LlmError::new(kind, detail).on(card)), out);
        if kind == LlmErrorKind::Gpu {
          // The worker exits after a card's failure (the device may be lost); the next request loads again.
          self.end_worker(out);
        }
        self.after_request(now, out);
      }
      Event::Error { id: None, kind, detail } if !self.is_ready() => {
        // The load failed, and the worker exits.
        self.end_worker(out);
        self.fail_all(&LlmError::new(kind, detail), out);
      }
      // A request's events that came after it was finished (cancelled while loading, say), or an unreadable message.
      _ => {}
    }
  }

  fn exited(&mut self, code: Option<i32>, stderr: &str, now: Instant, out: &mut Vec<Action>) {
    let Some(worker) = self.worker.take() else { return };
    self.idle_since = None;
    let error = crashed(code, stderr, &worker.load).on(worker.phase.card());
    if worker.phase == Phase::Loading {
      self.fail_all(&error, out);
    } else if self.running.is_some() {
      self.finish_running(Err(error), out);
      self.after_request(now, out);
    }
  }

  fn cancel(&mut self, id: &str, now: Instant, out: &mut Vec<Action>) {
    if let Some(at) = self.queue.iter().position(|p| p.id == id) {
      if let Some(pending) = self.queue.remove(at) {
        out.push(Action::Finish(pending.id, cancelled("cancelled while waiting")));
      }
      return;
    }
    match &mut self.running {
      Some(running) if running.id == id && !running.sent => {
        // Waiting for the load, which carries on for the next request.
        self.finish_running(cancelled("cancelled while Gemma was loading"), out);
        self.after_request(now, out);
      }
      Some(running) if running.id == id => {
        if running.cancel_by.is_none() {
          running.cancel_by = Some(now + CANCEL_GRACE);
          if let Some(worker) = &self.worker {
            out.push(Action::Send(worker.wid, Request::Cancel { id: id.to_owned() }));
          }
        }
      }
      _ => {
        if self.early_cancels.len() == EARLY_CANCELS {
          self.early_cancels.pop_front();
        }
        self.early_cancels.push_back(id.to_owned());
      }
    }
  }

  fn tick(&mut self, now: Instant, out: &mut Vec<Action>) {
    if self.running.as_ref().and_then(|r| r.cancel_by).is_some_and(|by| by <= now) {
      self.end_worker(out);
      self.finish_running(cancelled("Gemma's engine didn't stop in time, so it was ended"), out);
      self.after_request(now, out);
    }
    if self.idle_since.is_some_and(|t| t + self.idle_timeout <= now) && !self.is_busy() && self.is_ready() {
      self.end_worker(out);
    }
  }
}

#[cfg(test)]
mod tests {
  use super::*;
  use crate::llm::protocol::{Sampling, Segment, Timings};

  const IDLE: Duration = Duration::from_secs(600);

  fn rtx() -> Device {
    Device { name: "NVIDIA GeForce RTX 2070 SUPER".into(), nth: 0 }
  }

  fn uhd() -> Device {
    Device { name: "Intel(R) UHD Graphics 770".into(), nth: 0 }
  }

  fn load(device: Option<Device>) -> LoadSpec {
    LoadSpec { model: r"C:\pack\gemma.gguf".into(), runtime_dir: r"C:\app\llm".into(), device, n_ctx: 65_536, fake: None }
  }

  fn request(id: &str) -> GenerateRequest {
    GenerateRequest {
      id: id.into(),
      segments: vec![Segment { text: "q".into(), special: false }],
      grammar: None,
      lazy_grammar: None,
      max_tokens: 8,
      sampling: Sampling::default(),
    }
  }

  fn generate(id: &str) -> Input {
    Input::Generate { id: id.into(), request: request(id), load: load(None) }
  }

  fn ready(card: Device) -> Event {
    Event::Ready { card, placement: Placement::ExpertsOnProcessor, budget: Default::default(), load_sec: 2.0, n_ctx: 65_536 }
  }

  fn done(id: &str) -> Event {
    Event::Done {
      id: id.into(),
      stop: Stop::End,
      usage: Usage { prompt_tokens: 10, cached_tokens: 4, output_tokens: 2 },
      timings: Timings { prompt_sec: 1.0, output_sec: 2.0, prompt_per_sec: 6.0, output_per_sec: 1.0, grammar_refusals: 0 },
    }
  }

  /// A host, a clock that starts now, and helpers to feed it.
  struct T {
    host: Host,
    now: Instant,
  }

  impl T {
    fn new() -> Self {
      Self { host: Host::new(IDLE), now: Instant::now() }
    }

    fn on(&mut self, input: Input) -> Vec<Action> {
      self.host.on(input, self.now)
    }

    fn after(&mut self, d: Duration) -> Vec<Action> {
      self.now += d;
      self.host.on(Input::Tick, self.now)
    }

    /// A worker started and ready for `a`, which is sent.
    fn running(&mut self, id: &str) -> WorkerId {
      let started = self.on(generate(id));
      let Some(Action::Spawn { wid, .. }) = started.first() else { panic!("{started:?}") };
      let wid = *wid;
      self.on(Input::Worker(wid, ready(rtx())));
      wid
    }
  }

  fn finished(actions: &[Action]) -> Vec<(&str, Result<(), LlmErrorKind>)> {
    actions
      .iter()
      .filter_map(|a| match a {
        Action::Finish(id, outcome) => Some((id.as_str(), outcome.as_ref().map(|_| ()).map_err(|e| e.kind))),
        _ => None,
      })
      .collect()
  }

  #[test]
  fn the_first_request_starts_the_worker_and_sends_only_once_it_is_ready() {
    let mut t = T::new();
    let started = t.on(generate("a"));
    assert_eq!(started, vec![
      Action::Spawn { wid: 1, load: load(None).request() },
      Action::Emit("a".into(), PageEvent::Loading)
    ]);
    assert!(t.host.is_busy());
    assert_eq!(t.on(Input::Worker(1, Event::Loading)), vec![]);
    assert_eq!(t.on(Input::Worker(1, ready(rtx()))), vec![Action::Send(1, Request::Generate(request("a")))]);
    let streamed = t.on(Input::Worker(1, Event::Token { id: "a".into(), text: "Hej".into(), special: false }));
    assert_eq!(streamed, vec![Action::Emit("a".into(), PageEvent::Token { text: "Hej".into(), special: false })]);
    let ended = t.on(Input::Worker(1, done("a")));
    let [Action::Finish(id, Ok(result))] = ended.as_slice() else { panic!("{ended:?}") };
    assert_eq!(id, "a");
    assert_eq!(result.timings.card, rtx());
    assert_eq!((result.timings.placement, result.timings.load_sec, result.timings.loaded_now), (Placement::ExpertsOnProcessor, 2.0, true));
    assert_eq!((result.usage.cached_tokens, result.timings.prompt_per_sec), (4, 6.0));
    assert!(!t.host.is_busy());

    // The next request finds the model loaded.
    assert_eq!(t.on(generate("b")), vec![Action::Send(1, Request::Generate(request("b")))]);
    let ended = t.on(Input::Worker(1, done("b")));
    let [Action::Finish(_, Ok(result))] = ended.as_slice() else { panic!("{ended:?}") };
    assert!(!result.timings.loaded_now);
  }

  #[test]
  fn requests_wait_their_turn_in_order() {
    let mut t = T::new();
    t.running("a");
    assert_eq!(t.on(generate("b")), vec![Action::Emit("b".into(), PageEvent::Waiting)]);
    assert_eq!(t.on(generate("c")), vec![Action::Emit("c".into(), PageEvent::Waiting)]);
    // Only the running request's events reach the page.
    assert_eq!(t.on(Input::Worker(1, Event::Prompt { id: "b".into(), done: 1, total: 2 })), vec![]);
    let next = t.on(Input::Worker(1, done("a")));
    assert_eq!(&next[1..], [Action::Send(1, Request::Generate(request("b")))]);
    let next = t.on(Input::Worker(1, Event::error(Some("b"), LlmErrorKind::TooLong, "x")));
    assert_eq!(finished(&next), [("b", Err(LlmErrorKind::TooLong))], "too long fails only its request");
    assert_eq!(&next[1..], [Action::Send(1, Request::Generate(request("c")))]);
  }

  #[test]
  fn another_card_ends_the_idle_worker_and_starts_one_for_it() {
    let mut t = T::new();
    t.running("a");
    t.on(Input::Worker(1, done("a")));
    let other = t.on(Input::Generate { id: "b".into(), request: request("b"), load: load(Some(uhd())) });
    assert_eq!(other, vec![
      Action::Kill(1),
      Action::Spawn { wid: 2, load: load(Some(uhd())).request() },
      Action::Emit("b".into(), PageEvent::Loading)
    ]);
  }

  #[test]
  fn a_waiting_request_is_dropped_when_cancelled() {
    let mut t = T::new();
    t.running("a");
    t.on(generate("b"));
    assert_eq!(finished(&t.on(Input::Cancel("b".into()))), [("b", Err(LlmErrorKind::Cancelled))]);
    let next = t.on(Input::Worker(1, done("a")));
    assert_eq!(finished(&next), [("a", Ok(()))]);
    assert_eq!(next.len(), 1, "nothing else waited");
  }

  #[test]
  fn a_request_cancelled_while_loading_ends_at_once_and_the_load_carries_on() {
    let mut t = T::new();
    t.on(generate("a"));
    assert_eq!(finished(&t.on(Input::Cancel("a".into()))), [("a", Err(LlmErrorKind::Cancelled))]);
    assert!(!t.host.is_busy());
    assert!(t.host.has_worker(), "the load isn't wasted");
    assert_eq!(t.host.next_deadline(), None, "idle only once it's ready");
    assert_eq!(t.on(Input::Worker(1, ready(rtx()))), vec![]);
    assert_eq!(t.host.next_deadline(), Some(t.now + IDLE));
    // A new request uses it.
    assert_eq!(t.on(generate("b")), vec![Action::Send(1, Request::Generate(request("b")))]);
  }

  #[test]
  fn a_running_request_is_told_to_stop_and_its_confirmation_ends_it() {
    let mut t = T::new();
    t.running("a");
    assert_eq!(t.on(Input::Cancel("a".into())), vec![Action::Send(1, Request::Cancel { id: "a".into() })]);
    assert_eq!(t.on(Input::Cancel("a".into())), vec![], "asked once");
    assert_eq!(t.host.next_deadline(), Some(t.now + CANCEL_GRACE));
    let ended = t.on(Input::Worker(1, Event::error(Some("a"), LlmErrorKind::Cancelled, "cancelled")));
    assert_eq!(finished(&ended), [("a", Err(LlmErrorKind::Cancelled))]);
    assert!(t.host.has_worker(), "cancel doesn't end the worker");
    assert_eq!(t.on(generate("b")), vec![Action::Send(1, Request::Generate(request("b")))]);
  }

  #[test]
  fn a_cancel_that_isnt_confirmed_in_five_seconds_ends_the_worker() {
    let mut t = T::new();
    t.running("a");
    t.on(generate("b"));
    t.on(Input::Cancel("a".into()));
    assert_eq!(t.after(Duration::from_millis(4_900)), vec![]);
    let ended = t.after(Duration::from_millis(100));
    assert_eq!(ended[0], Action::Kill(1));
    assert_eq!(finished(&ended), [("a", Err(LlmErrorKind::Cancelled))]);
    assert_eq!(&ended[2..], [
      Action::Spawn { wid: 2, load: load(None).request() },
      Action::Emit("b".into(), PageEvent::Loading)
    ]);
    // What the ended worker still says is ignored.
    assert_eq!(t.on(Input::Worker(1, Event::error(Some("a"), LlmErrorKind::Cancelled, "x"))), vec![]);
    assert_eq!(t.on(Input::Exited { wid: 1, code: Some(1), stderr: String::new() }), vec![]);
    assert!(t.host.is_busy(), "b still waits for its load");
  }

  #[test]
  fn an_early_cancel_counts_once() {
    let mut t = T::new();
    assert_eq!(t.on(Input::Cancel("a".into())), vec![]);
    assert_eq!(finished(&t.on(generate("a"))), [("a", Err(LlmErrorKind::Cancelled))]);
    assert!(!t.host.has_worker(), "nothing was started for it");
    assert!(matches!(t.on(generate("a"))[0], Action::Spawn { .. }));
  }

  #[test]
  fn the_idle_worker_ends_after_ten_minutes_and_a_busy_one_never_does() {
    let mut t = T::new();
    t.running("a");
    assert_eq!(t.host.next_deadline(), None, "busy");
    assert_eq!(t.after(IDLE * 2), vec![], "a long request isn't idle time");
    t.on(Input::Worker(1, done("a")));
    assert_eq!(t.after(IDLE - Duration::from_secs(1)), vec![]);
    assert_eq!(t.after(Duration::from_secs(1)), vec![Action::Kill(1)]);
    assert!(!t.host.has_worker());
    assert_eq!(t.host.next_deadline(), None);
    // The next request loads again.
    assert!(matches!(t.on(generate("b"))[0], Action::Spawn { wid: 2, .. }));
  }

  #[test]
  fn a_request_restarts_the_idle_clock() {
    let mut t = T::new();
    t.running("a");
    t.on(Input::Worker(1, done("a")));
    t.after(IDLE / 2);
    t.on(generate("b"));
    t.on(Input::Worker(1, done("b")));
    assert_eq!(t.after(IDLE / 2 + Duration::from_secs(1)), vec![]);
    assert_eq!(t.after(IDLE / 2), vec![Action::Kill(1)]);
  }

  #[test]
  fn a_transcription_on_its_card_ends_an_idle_worker_but_not_a_busy_one() {
    let mut t = T::new();
    t.running("a");
    assert_eq!(t.on(Input::MakeWay(rtx())), vec![Action::Answer(false)], "busy: the transcription doesn't wait or end it");
    t.on(Input::Worker(1, done("a")));
    assert_eq!(t.on(Input::MakeWay(uhd())), vec![Action::Answer(false)], "another card");
    assert_eq!(t.on(Input::MakeWay(rtx())), vec![Action::Kill(1), Action::Answer(true)]);
    assert!(!t.host.has_worker());
    assert_eq!(t.on(Input::MakeWay(rtx())), vec![Action::Answer(false)], "nothing left to end");
  }

  #[test]
  fn a_load_left_idle_makes_way_unless_its_for_another_card() {
    // Cancelled while loading for the default card: the card isn't known yet, so it may be the transcription's.
    let mut t = T::new();
    t.on(generate("a"));
    t.on(Input::Cancel("a".into()));
    assert_eq!(t.on(Input::MakeWay(rtx())), vec![Action::Kill(1), Action::Answer(true)]);
    assert!(!t.host.has_worker());
    // Loading for a saved card: another card's transcription leaves it.
    t.on(Input::Generate { id: "b".into(), request: request("b"), load: load(Some(uhd())) });
    t.on(Input::Cancel("b".into()));
    assert_eq!(t.on(Input::MakeWay(rtx())), vec![Action::Answer(false)]);
    assert_eq!(t.on(Input::MakeWay(uhd())), vec![Action::Kill(2), Action::Answer(true)]);
    // A load that a request waits for is busy: it carries on.
    t.on(generate("c"));
    assert_eq!(t.on(Input::MakeWay(rtx())), vec![Action::Answer(false)]);
  }

  #[test]
  fn a_failed_load_fails_every_waiting_request() {
    let mut t = T::new();
    t.on(generate("a"));
    t.on(generate("b"));
    let failed = t.on(Input::Worker(1, Event::error(None, LlmErrorKind::Memory, "needs 9 GB")));
    assert_eq!(failed[0], Action::Kill(1));
    assert_eq!(finished(&failed), [("a", Err(LlmErrorKind::Memory)), ("b", Err(LlmErrorKind::Memory))]);
    assert!(!t.host.is_busy() && !t.host.has_worker());
    assert_eq!(t.on(Input::Exited { wid: 1, code: Some(1), stderr: String::new() }), vec![]);
    assert!(matches!(t.on(generate("c"))[0], Action::Spawn { wid: 2, .. }), "the next request tries again");
  }

  #[test]
  fn a_cards_failure_drops_the_worker_and_the_next_request_loads_again() {
    let mut t = T::new();
    t.running("a");
    t.on(generate("b"));
    let failed = t.on(Input::Worker(1, Event::error(Some("a"), LlmErrorKind::Gpu, "decoding failed (status -3)")));
    assert_eq!(finished(&failed), [("a", Err(LlmErrorKind::Gpu))]);
    let Action::Finish(_, Err(error)) = &failed[0] else { panic!("{failed:?}") };
    assert_eq!(error.card, Some(rtx()), "the card it ran on, for the message");
    assert_eq!(&failed[1..], [
      Action::Kill(1),
      Action::Spawn { wid: 2, load: load(None).request() },
      Action::Emit("b".into(), PageEvent::Loading)
    ]);
  }

  #[test]
  fn a_crash_is_the_cards_unless_memory_ran_out() {
    let mut t = T::new();
    t.running("a");
    t.on(generate("b"));
    let stderr = r"ggml_vulkan: device lost reading C:\pack\gemma.gguf";
    let crashed = t.on(Input::Exited { wid: 1, code: Some(0xC000_0409_u32 as i32), stderr: stderr.into() });
    let Action::Finish(id, Err(error)) = &crashed[0] else { panic!("{crashed:?}") };
    assert_eq!((id.as_str(), error.kind), ("a", LlmErrorKind::Gpu));
    assert!(error.detail.contains("0xC0000409") && error.detail.contains("<model>"), "{}", error.detail);
    assert!(!error.detail.contains("pack"), "no path: {}", error.detail);
    assert_eq!(error.card, Some(rtx()));
    assert!(matches!(crashed[1], Action::Spawn { wid: 2, .. }), "a crash mid-request fails only that request");

    // While loading: everything waiting fails, and out of memory says so.
    let crashed = t.on(Input::Exited { wid: 2, code: Some(0xC000_0017_u32 as i32), stderr: String::new() });
    assert_eq!(finished(&crashed), [("b", Err(LlmErrorKind::Memory))]);
    let Action::Finish(_, Err(error)) = &crashed[0] else { panic!("{crashed:?}") };
    assert_eq!(error.card, None, "not known before the load");

    // An idle worker that dies is just gone.
    t.running("c");
    t.on(Input::Worker(3, done("c")));
    assert_eq!(t.on(Input::Exited { wid: 3, code: Some(1), stderr: String::new() }), vec![]);
    assert!(!t.host.has_worker());
  }

  #[test]
  fn loading_the_page_again_cancels_its_requests_and_keeps_the_model() {
    let mut t = T::new();
    t.running("a");
    t.on(generate("b"));
    let gone = t.on(Input::PageGone);
    assert_eq!(finished(&gone), [("b", Err(LlmErrorKind::Cancelled))]);
    assert_eq!(gone[1], Action::Send(1, Request::Cancel { id: "a".into() }));
    t.on(Input::Worker(1, Event::error(Some("a"), LlmErrorKind::Cancelled, "cancelled")));
    assert!(!t.host.is_busy() && t.host.has_worker());
  }

  #[test]
  fn removal_waits_for_no_request_and_ends_the_worker() {
    let mut t = T::new();
    assert_eq!(t.on(Input::EndForRemoval), vec![Action::Answer(true)], "no worker: nothing to end");
    t.running("a");
    assert_eq!(t.on(Input::EndForRemoval), vec![Action::Answer(false)], "refused while Gemma works");
    t.on(Input::Worker(1, done("a")));
    t.on(generate("b"));
    t.on(Input::Worker(1, done("b")));
    assert_eq!(t.on(Input::EndForRemoval), vec![Action::Kill(1), Action::Answer(true)]);
  }
}
