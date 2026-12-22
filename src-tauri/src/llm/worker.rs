//! Carrying out `host.rs` with real worker processes (Phase 40, decision 3): one thread owns the host, the workers and
//! the requests' channels. Commands send it what the page asked; each worker's stdout reader sends it what the worker
//! said. It wakes for the host's deadlines (a cancel's grace, the idle time).
//!
//! A worker is this exe again with `--llm-worker`, with no window, in a job object that ends it with the app, as the
//! speech worker is (`stt/worker.rs`). Ending one terminates its job and waits for it to exit, so the memory and the
//! model file's mapping are free when `make_way_for` and `end_for_removal` answer.

use super::error::{LlmError, LlmErrorKind};
use super::host::{Action, WorkerId, Host, Input, LoadSpec, Outcome, PageEvent};
use super::protocol::{Device, Event, GenerateRequest, Request, WORKER_FLAG};
use crate::packs::lock::PackLock;
use crate::stt::power::KeepAwake;
use crate::stt::worker::{Stopper, hidden_command};
use std::collections::HashMap;
use std::io::{BufRead, BufReader, Write};
use std::path::PathBuf;
use std::process::{ChildStdin, Stdio};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::mpsc::{Receiver, RecvTimeoutError, Sender, SyncSender, channel, sync_channel};
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};

/// The last lines of the worker's stderr (llama.cpp's error lines only), kept for a crash's detail.
const STDERR_LINES: usize = 12;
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
  stdin: Option<ChildStdin>,
  stopper: Option<Stopper>,
  /// Told when the process has exited and its stdout has been read.
  exited: Receiver<()>,
  /// The model's file is mapped until the process ends.
  _model: Option<Arc<PackLock>>,
}

impl Proc {
  fn send(&mut self, request: &Request) {
    if let Some(stdin) = &mut self.stdin {
      // A worker that has gone shows as its stdout closing, which the reader reports.
      let _ = writeln!(stdin, "{}", request.to_line());
      let _ = stdin.flush();
    }
  }

  /// Ends it and waits, up to `EXIT_WAIT`, for it to exit. Closing stdin ends a worker even without a stopper.
  fn end(mut self) {
    if let Some(stopper) = &self.stopper {
      stopper.stop();
    }
    drop(self.stdin.take());
    let _ = self.exited.recv_timeout(EXIT_WAIT);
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
      for action in host.on(input, now) {
        self.carry_out(action, answer.as_ref());
      }
      // A busy thread may never time out: what is due is done after each message.
      if host.next_deadline().is_some_and(|at| at <= now) {
        for action in host.on(Input::Tick, now) {
          self.carry_out(action, None);
        }
      }
      let busy = host.is_busy();
      self.busy.store(busy, Ordering::SeqCst);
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
    let mut command = hidden_command(&self.exe);
    command.arg(WORKER_FLAG).stdin(Stdio::piped()).stdout(Stdio::piped()).stderr(Stdio::piped());
    let mut child = match command.spawn() {
      Ok(child) => child,
      Err(e) => {
        say(Input::Worker(wid, Event::error(None, LlmErrorKind::Engine, format!("starting Gemma's engine: {e}"))));
        return;
      }
    };
    let stopper = Stopper::for_child(&child);
    let stderr_tail = Arc::new(Mutex::new(Vec::<String>::new()));
    let stderr_thread = child.stderr.take().map(|stderr| {
      let tail = Arc::clone(&stderr_tail);
      std::thread::spawn(move || {
        for line in BufReader::new(stderr).lines().map_while(Result::ok) {
          let mut tail = tail.lock().unwrap_or_else(|e| e.into_inner());
          tail.push(line);
          let excess = tail.len().saturating_sub(STDERR_LINES);
          tail.drain(..excess);
        }
      })
    });
    let (exited_tx, exited) = sync_channel(1);
    let stdin = child.stdin.take();
    let stdout = child.stdout.take();
    // The reader owns the child: it waits for it once its stdout closes. Ending it goes through the stopper.
    std::thread::spawn(move || {
      if let Some(stdout) = stdout {
        for line in BufReader::new(stdout).lines().map_while(Result::ok) {
          if let Some(event) = Event::from_line(&line) {
            say(Input::Worker(wid, event));
          }
        }
      }
      let code = child.wait().ok().and_then(|s| s.code());
      if let Some(thread) = stderr_thread {
        let _ = thread.join();
      }
      let stderr = stderr_tail.lock().map(|t| t.join("\n")).unwrap_or_default();
      say(Input::Exited { wid, code, stderr });
      let _ = exited_tx.send(());
    });
    // A worker is started for a request that waits, so there is one to share its lock.
    let model = self.sinks.values().find_map(|sink| sink.model.clone());
    let mut proc = Proc { stdin, stopper, exited, _model: model };
    proc.send(load);
    self.workers.insert(wid, proc);
  }
}
