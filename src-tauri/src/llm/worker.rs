//! Carrying out `host.rs` with real worker processes (Phase 40, decision 3): one thread owns the host, the workers and
//! the requests' channels. Commands send it what the page asked; each worker's stdout reader sends it what the worker
//! said. It wakes for the host's deadlines (a cancel's grace, the idle time).
//!
//! A worker is this exe again with `--llm-worker`, with no window, in a job object that ends it with the app, as the
//! speech worker is (`shared/worker.rs`). Ending one terminates its job and waits for it to exit, so the memory and the
//! model file's mapping are free when `make_way_for` and `end_for_removal` answer.

use super::error::{LlmError, LlmErrorKind};
use super::host::{Action, WorkerId, Host, Input, LoadSpec, Outcome, PageEvent};
use super::protocol::{Device, Event, GenerateRequest, Request, WORKER_FLAG};
use crate::packs::lock::PackLock;
use crate::shared::power::KeepAwake;
use crate::shared::worker::{Worker, hidden_command};
use std::collections::HashMap;
use std::path::PathBuf;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::mpsc::{Receiver, RecvTimeoutError, Sender, SyncSender, channel, sync_channel};
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};

/// How long ending a worker waits for it to exit. Terminating a job takes milliseconds; a driver that hangs may not
/// let it go, and then the app carries on without it.
const EXIT_WAIT: Duration = Duration::from_secs(5);

type OnEvent = Box<dyn FnMut(PageEvent) + Send>;

enum Msg {
  Generate {
    id: String,
    request: GenerateRequest,
    load: LoadSpec,
    model: Option<Arc<PackLock>>,
    on_event: OnEvent,
    done: SyncSender<Outcome>,
  },
  Input(Input),
  /// `MakeWay` or `EndForRemoval`, answered once any worker it ended has exited.
  Ask(Input, SyncSender<bool>),
  Shutdown,
}

/// The page's way to Gemma's workers: one per app, inside `Llm` (`commands.rs`).
pub struct LlmHost {
  tx: Mutex<Sender<Msg>>,
  busy: Arc<AtomicBool>,
}

impl LlmHost {
  /// Starts the host's thread. `exe` is started as each worker (the app's own exe; a test's built one).
  pub fn start(exe: PathBuf, idle_timeout: Duration) -> Self {
    let (tx, rx) = channel();
    let busy = Arc::new(AtomicBool::new(false));
    let thread = Thread { exe, tx: tx.clone(), busy: Arc::clone(&busy), sinks: HashMap::new(), workers: HashMap::new() };
    std::thread::Builder::new()
      .name("gemma-host".into())
      .spawn(move || thread.run(Host::new(idle_timeout), &rx))
      .expect("starting Gemma's host thread");
    Self { tx: Mutex::new(tx), busy }
  }

  fn send(&self, msg: Msg) -> bool {
    self.tx.lock().unwrap_or_else(|e| e.into_inner()).send(msg).is_ok()
  }

  /// Queues `request` (its id is set to `id`), loading a worker as `load` says if needed. `on_event` hears its
  /// progress; the receiver gets its outcome once. `model` keeps other copies of the app from changing the model's file
  /// (`packs/lock.rs`), until the request is done and any worker loaded for it has ended.
  pub fn generate(
    &self,
    id: String,
    mut request: GenerateRequest,
    load: LoadSpec,
    model: Option<Arc<PackLock>>,
    on_event: impl FnMut(PageEvent) + Send + 'static,
  ) -> Receiver<Outcome> {
    let (done, outcome) = sync_channel(1);
    request.id = id.clone();
    let failed = done.clone();
    if !self.send(Msg::Generate { id, request, load, model, on_event: Box::new(on_event), done }) {
      let _ = failed.send(Err(LlmError::new(LlmErrorKind::Engine, "Gemma's host has stopped")));
    }
    outcome
  }

  pub fn cancel(&self, id: &str) {
    self.send(Msg::Input(Input::Cancel(id.to_owned())));
  }

  /// The page was loaded again: its requests are cancelled; the model stays loaded.
  pub fn page_gone(&self) {
    self.send(Msg::Input(Input::PageGone));
  }

  /// A transcription is starting on `device` (decision 14): an idle worker on that card is ended, and this returns once
  /// it has exited. Whether one was.
  pub fn make_way_for(&self, device: &Device) -> bool {
    self.ask(Input::MakeWay(device.clone()))
  }

  /// Before **Remove**: false while a request runs or waits; otherwise any worker is ended, and this returns once it
  /// has exited.
  pub fn end_for_removal(&self) -> bool {
    self.ask(Input::EndForRemoval)
  }

  fn ask(&self, input: Input) -> bool {
    let (answer, answered) = sync_channel(1);
    self.send(Msg::Ask(input, answer)) && answered.recv().unwrap_or(false)
  }

  /// A request is running or waiting.
  pub fn is_busy(&self) -> bool {
    self.busy.load(Ordering::SeqCst)
  }
}

impl Drop for LlmHost {
  /// Ends the workers and the thread (tests; the app's end ends the workers through their jobs anyway).
  fn drop(&mut self) {
    self.send(Msg::Shutdown);
  }
}

/// A request's channels to the page.
struct Sink {
  on_event: OnEvent,
  done: SyncSender<Outcome>,
  model: Option<Arc<PackLock>>,
}

/// A worker process, as the host's thread holds it.
struct Proc {
  worker: Worker,
  /// The model's file is mapped until the process ends.
  _model: Option<Arc<PackLock>>,
}

impl Proc {
  fn send(&mut self, request: &Request) {
    self.worker.send(&request.to_line());
  }

  /// Ends it and waits, up to `EXIT_WAIT`, for it to exit.
  fn end(mut self) {
    self.worker.stop();
    self.worker.close_stdin();
    let _ = self.worker.wait(EXIT_WAIT);
  }
}

struct Thread {
  exe: PathBuf,
  tx: Sender<Msg>,
  busy: Arc<AtomicBool>,
  sinks: HashMap<String, Sink>,
  workers: HashMap<WorkerId, Proc>,
}

impl Thread {
  fn run(mut self, mut host: Host, rx: &Receiver<Msg>) {
    let mut awake: Option<KeepAwake> = None;
    loop {
      let msg = match host.next_deadline() {
        Some(at) => match rx.recv_timeout(at.saturating_duration_since(Instant::now())) {
          Ok(msg) => Some(msg),
          Err(RecvTimeoutError::Timeout) => None,
          Err(RecvTimeoutError::Disconnected) => break,
        },
        None => match rx.recv() {
          Ok(msg) => Some(msg),
          Err(_) => break,
        },
      };
      let mut answer = None;
      let input = match msg {
        None => Input::Tick,
        Some(Msg::Generate { id, request, load, model, on_event, done }) => {
          self.sinks.insert(id.clone(), Sink { on_event, done, model });
          Input::Generate { id, request, load }
        }
        Some(Msg::Input(input)) => {
          if let Input::Exited { wid, .. } = &input {
            // It exited on its own (or after being ended): nothing is left to end.
            self.workers.remove(wid);
          }
          input
        }
        Some(Msg::Ask(input, reply)) => {
          answer = Some(reply);
          input
        }
        Some(Msg::Shutdown) => break,
      };
      let now = Instant::now();
      self.handle(&mut host, input, now, answer.as_ref());
      // A busy thread may never time out: what is due is done after each message.
      if host.next_deadline().is_some_and(|at| at <= now) {
        self.handle(&mut host, Input::Tick, now, None);
      }
      let busy = host.is_busy();
      if busy && awake.is_none() {
        // A summary can take ten minutes on the laptop: it mustn't die because the laptop went to sleep.
        awake = KeepAwake::new("DeScribe is running Gemma");
      } else if !busy {
        awake = None;
      }
    }
    for (_, proc) in self.workers.drain() {
      proc.end();
    }
  }

  /// Tells `host` and does what it asks. `busy` is set first, so whoever gets a reply finds it already up to date.
  fn handle(&mut self, host: &mut Host, input: Input, now: Instant, answer: Option<&SyncSender<bool>>) {
    let actions = host.on(input, now);
    self.busy.store(host.is_busy(), Ordering::SeqCst);
    for action in actions {
      self.carry_out(action, answer);
    }
  }

  fn carry_out(&mut self, action: Action, answer: Option<&SyncSender<bool>>) {
    match action {
      Action::Spawn { wid, load } => self.spawn(wid, &load),
      Action::Send(wid, request) => {
        if let Some(proc) = self.workers.get_mut(&wid) {
          proc.send(&request);
        }
      }
      Action::Kill(wid) => {
        if let Some(proc) = self.workers.remove(&wid) {
          proc.end();
        }
      }
      Action::Emit(id, event) => {
        if let Some(sink) = self.sinks.get_mut(&id) {
          (sink.on_event)(event);
        }
      }
      Action::Finish(id, outcome) => {
        if let Some(sink) = self.sinks.remove(&id) {
          let _ = sink.done.send(outcome);
        }
      }
      Action::Answer(yes) => {
        if let Some(answer) = answer {
          let _ = answer.send(yes);
        }
      }
    }
  }

  /// Starts worker `wid` and sends it `load`. A worker that can't start reports it as its load's failure.
  fn spawn(&mut self, wid: WorkerId, load: &Request) {
    let tx = self.tx.clone();
    let say = move |input: Input| {
      let _ = tx.send(Msg::Input(input));
    };
    let (heard, ended) = (say.clone(), say.clone());
    let mut command = hidden_command(&self.exe);
    command.arg(WORKER_FLAG);
    let started = Worker::spawn(
      command,
      move |line| {
        if let Some(event) = Event::from_line(&line) {
          heard(Input::Worker(wid, event));
        }
        true
      },
      move |exit| ended(Input::Exited { wid, code: exit.code, stderr: exit.stderr }),
    );
    let worker = match started {
      Ok(worker) => worker,
      Err(e) => {
        say(Input::Worker(wid, Event::error(None, LlmErrorKind::Engine, format!("starting Gemma's engine: {e}"))));
        return;
      }
    };
    // A worker is started for a request that waits, so there is one to share its lock.
    let model = self.sinks.values().find_map(|sink| sink.model.clone());
    let mut proc = Proc { worker, _model: model };
    proc.send(load);
    self.workers.insert(wid, proc);
  }
}
