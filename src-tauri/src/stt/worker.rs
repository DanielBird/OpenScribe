//! Starting the worker process and listening to it (DECISIONS.md D51, D53).
//!
//! The worker is this exe again, with `--stt-worker` (`shared/worker.rs`). Cancel ends it, which frees all the engine's
//! memory at once (Phase 33: 50 ms).

use super::error::{SttError, SttErrorKind};
use super::protocol::{
  CONVERT_FLAG, ConvertJob, Converted, DEVICES_FLAG, Event, Job, WORKER_FLAG, WorkerResult,
};
use crate::shared::detail::without_path;
use crate::shared::gpu::GpuDevice;
use crate::shared::worker::{Running, Worker, hidden_command};
use std::ffi::OsStr;
use std::path::{Path, PathBuf};
use std::process::Command;
use std::sync::mpsc::{Receiver, RecvTimeoutError, channel};
use std::time::{Duration, Instant};

/// How long the Vulkan engine may take to list the graphics cards (Phase 37, decision 2): the probe, and a run on a
/// card until its worker says whether the card is there (audit GPU-2). Listing took 0.23–0.44 s on the maintainer's
/// PC.
pub const LISTING_TIMEOUT: Duration = Duration::from_secs(15);

/// How long a worker that has given its result, failed or been cancelled is waited for. Exiting takes milliseconds, but a
/// driver that hangs might not let it end, and then the app carries on without it (audit BUG-2 of 21 December 2026).
/// With `CANCEL_CHECK`, less than a new run waits for a cancelled one (`CANCELLED_RUN_WAIT`).
const EXIT_WAIT: Duration = Duration::from_secs(2);

/// How often a cancel is looked for while the worker says nothing. Only one that a cancel couldn't end is noticed this
/// way: otherwise its stdout closes at once.
const CANCEL_CHECK: Duration = Duration::from_millis(250);

/// Listing the graphics cards took longer than `LISTING_TIMEOUT`: a driver that hangs while listing.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct ListingHung;

/// What a finished worker gave.
#[derive(Debug)]
pub struct Outcome {
  pub result: WorkerResult,
  pub peak_memory_bytes: Option<u64>,
}

/// How a worker that said why it stopped ended.
#[derive(Debug)]
pub enum Finished {
  Done(Outcome),
  /// The job's card isn't there (Phase 37, decision 5): nothing was done, and the job can run on the processor.
  /// `reason` is the worker's, for the run's record (audit GPU-3).
  DeviceMissing { reason: String },
  /// Listing the cards hung (audit GPU-2): the worker was ended without being waited for, nothing was done, and the
  /// job can run on the processor, as for a missing card.
  ListingHung,
}

/// How the worker's events ended, before its peak memory is read.
#[derive(Debug)]
enum Ending {
  Done(WorkerResult),
  Converted(Converted),
  DeviceMissing(String),
  ListingHung,
}

/// This exe, which is also the worker.
pub fn this_exe() -> Result<PathBuf, SttError> {
  crate::shared::worker::this_exe().map_err(|e| SttError::new(SttErrorKind::Engine, format!("finding the app: {e}")))
}

/// `exe` as a worker, with no window: `--stt-worker` and `args`.
fn worker_command(exe: &Path, args: &[&OsStr]) -> Command {
  let mut command = hidden_command(exe);
  command.arg(WORKER_FLAG).args(args);
  command
}

/// The graphics cards the engine in `runtime_dir` finds (Phase 37, decision 2), listed by a worker so that a driver
/// that crashes or hangs can't take the app with it. Empty if the engine won't load, finds no card, or the worker
/// fails; `ListingHung` if it hasn't answered within `timeout`, and it is ended.
pub fn devices(runtime_dir: &Path, timeout: Duration) -> Result<Vec<GpuDevice>, ListingHung> {
  let Ok(exe) = this_exe() else { return Ok(Vec::new()) };
  let command = worker_command(&exe, &[DEVICES_FLAG.as_ref(), runtime_dir.as_os_str()]);
  let (tx, lines) = channel();
  let Ok(_worker) = Worker::spawn(command, move |line| tx.send(line).is_ok(), |_| {}) else { return Ok(Vec::new()) };
  // Done, or not answering: dropping the worker ends it either way, and it isn't waited for.
  devices_in(&lines, timeout)
}

/// The `Devices` line among the probe's output, if it comes within `timeout`.
fn devices_in(lines: &Receiver<String>, timeout: Duration) -> Result<Vec<GpuDevice>, ListingHung> {
  let until = Instant::now() + timeout;
  loop {
    match lines.recv_timeout(until.saturating_duration_since(Instant::now())) {
      Ok(line) => {
        if let Some(Event::Devices { devices }) = Event::from_line(&line) {
          return Ok(devices);
        }
      }
      Err(RecvTimeoutError::Timeout) => return Err(ListingHung),
      Err(RecvTimeoutError::Disconnected) => return Ok(Vec::new()),
    }
  }
}

/// Runs `job` in a worker, which is `exe`: the app, or in a test the app it built. Calls `on_event` for each `Started` and
/// `Progress` event. Blocks until the worker exits, or for `EXIT_WAIT` after it said how it ended or was cancelled. When
/// listing the job's card hangs (audit GPU-2), the worker is ended and not waited for, as the probe isn't.
pub fn run(exe: &Path, job: &Job, running: &Running, on_event: impl FnMut(&Event)) -> Result<Finished, SttError> {
  let request = Request {
    exe,
    args: &[],
    line: serde_json::to_string(job).unwrap_or_default(),
    recording: &job.recording,
    on_a_card: job.device.is_some(),
  };
  let (ending, peak_memory_bytes) = ask(&request, running, on_event)?;
  Ok(match ending {
    Ending::Done(result) => Finished::Done(Outcome { result, peak_memory_bytes }),
    Ending::DeviceMissing(reason) => Finished::DeviceMissing { reason },
    Ending::ListingHung => Finished::ListingHung,
    Ending::Converted(_) => return Err(unexpected()),
  })
}

/// Converts a recording for Microsoft Foundry in a worker, which is `exe`: the app, or in a test the app it built.
/// Calls `on_event` and blocks as `run` does.
pub fn convert(
  exe: &Path,
  job: &ConvertJob,
  running: &Running,
  on_event: impl FnMut(&Event),
) -> Result<Converted, SttError> {
  let request = Request {
    exe,
    args: &[CONVERT_FLAG.as_ref()],
    line: serde_json::to_string(job).unwrap_or_default(),
    recording: &job.recording,
    on_a_card: false,
  };
  match ask(&request, running, on_event)? {
    (Ending::Converted(converted), _) => Ok(converted),
    _ => Err(unexpected()),
  }
}

/// A worker that did something else than it was asked.
fn unexpected() -> SttError {
  SttError::new(SttErrorKind::Engine, "the worker gave another job's result")
}

/// What a worker is started for.
struct Request<'a> {
  exe: &'a Path,
  /// After `WORKER_FLAG`.
  args: &'a [&'a OsStr],
  /// Its one line on stdin.
  line: String,
  /// Left out of a crash's detail.
  recording: &'a Path,
  /// Whether it lists the cards first, which has a deadline, and whose crash is the card's.
  on_a_card: bool,
}

/// Starts a worker for `request` and listens until it says how it ended, or exits. With that, its peak memory.
fn ask(
  request: &Request,
  running: &Running,
  mut on_event: impl FnMut(&Event),
) -> Result<(Ending, Option<u64>), SttError> {
  if running.is_cancelled() {
    return Err(SttError::new(SttErrorKind::Cancelled, "cancelled before the engine started"));
  }
  let (tx, lines) = channel();
  let mut worker = Worker::spawn(worker_command(request.exe, request.args), move |line| tx.send(line).is_ok(), |_| {})
    .map_err(|e| SttError::new(SttErrorKind::Engine, format!("starting the engine: {e}")))?;
  running.hold(worker.stopper());
  worker.send(&request.line);
  worker.close_stdin();

  // Only a run on a card lists the cards, and only that has a deadline, until the worker says the card is there.
  let deadline = request.on_a_card.then(|| Instant::now() + LISTING_TIMEOUT);
  let outcome = read_events(&lines, running, deadline, &mut on_event);
  // Nobody listens any more: a worker that goes on finds its stdout closed.
  drop(lines);
  // After a hang while listing, it has been ended, but a driver that hangs might not let it end: it isn't waited for.
  let hung = matches!(outcome, Some(Ok(Ending::ListingHung)));
  let exit = if hung { None } else { worker.wait(EXIT_WAIT) };
  let peak_memory_bytes = worker.peak_memory_bytes();
  running.release();
  // One that has nothing more to say but won't exit is ended here, if it can be.
  drop(worker);

  if running.is_cancelled() {
    return Err(SttError::new(SttErrorKind::Cancelled, "cancelled"));
  }
  match outcome {
    Some(Ok(ending)) => Ok((ending, peak_memory_bytes)),
    Some(Err(error)) => Err(error),
    None => {
      let (code, stderr) = exit.map(|e| (e.code, e.stderr)).unwrap_or_default();
      let error = crashed(code, &stderr, request.recording);
      Err(if request.on_a_card { on_a_card(error) } else { error })
    }
  }
}

/// A worker that died during a run on a card, as the page is told it (Phase 37, decision 6): a driver reset ends it,
/// so the engine's crash and out of memory are the card's, with the engine's detail (D41). The rest stays as it is.
/// Only for a crash: the worker says itself which of its failures are the card's (`run.rs`), and the app's own, such as
/// starting the worker, never are (audit GPU-1).
pub fn on_a_card(error: SttError) -> SttError {
  match error.kind {
    SttErrorKind::Engine | SttErrorKind::OutOfMemory => SttError { kind: SttErrorKind::Gpu, ..error },
    _ => error,
  }
}

/// Reads the worker's events, calling `on_event` for each `Started` and `Progress` event, until the worker says how the
/// run ended, which is returned at once: whatever the worker does afterwards can't hold it up. `None` if its stdout closes
/// first, or the run is cancelled. On `Failed` it ends the worker, which would otherwise exit only once its other threads
/// have worked through their queues (`run.rs`). `DeviceMissing` ends it too. After a result it is left to exit by itself.
///
/// With a `deadline`, the worker must say `DeviceFound` (or `DeviceMissing`) by then. If it hasn't, listing the cards
/// has hung: the worker is ended, and the run ends with `ListingHung` without waiting for its stdout (audit GPU-2).
fn read_events(
  lines: &Receiver<String>,
  running: &Running,
  mut deadline: Option<Instant>,
  mut on_event: impl FnMut(&Event),
) -> Option<Result<Ending, SttError>> {
  while !running.is_cancelled() {
    let left = deadline.map(|at| at.saturating_duration_since(Instant::now()));
    let line = match lines.recv_timeout(left.unwrap_or(CANCEL_CHECK).min(CANCEL_CHECK)) {
      Ok(line) => line,
      Err(RecvTimeoutError::Disconnected) => return None,
      Err(RecvTimeoutError::Timeout) if deadline.is_some_and(|at| Instant::now() >= at) => {
        running.end();
        return Some(Ok(Ending::ListingHung));
      }
      Err(RecvTimeoutError::Timeout) => continue,
    };
    match Event::from_line(&line) {
      Some(Event::DeviceFound) => deadline = None,
      Some(Event::Done(result)) => return Some(Ok(Ending::Done(result))),
      Some(Event::Converted(converted)) => return Some(Ok(Ending::Converted(converted))),
      Some(Event::Failed { kind, detail }) => {
        running.end();
        return Some(Err(SttError::new(kind, detail)));
      }
      Some(Event::DeviceMissing { reason }) => {
        running.end();
        return Some(Ok(Ending::DeviceMissing(reason)));
      }
      Some(event) => on_event(&event),
      None => {}
    }
  }
  None
}

/// The error for a worker that exited without saying why.
pub fn crashed(code: Option<i32>, stderr_tail: &str, recording: &std::path::Path) -> SttError {
  const STATUS_NO_MEMORY: i32 = 0xC000_0017_u32 as i32;
  const STATUS_ILLEGAL_INSTRUCTION: i32 = 0xC000_001D_u32 as i32;
  let kind = match code {
    Some(STATUS_NO_MEMORY) => SttErrorKind::OutOfMemory,
    Some(STATUS_ILLEGAL_INSTRUCTION) => SttErrorKind::Cpu,
    _ => SttErrorKind::Engine,
  };
  let exit = code.map(|c| format!("0x{:08X}", c as u32)).unwrap_or_else(|| "none".into());
  let detail = format!("the engine stopped unexpectedly (exit code {exit})\n{}", stderr_tail.trim());
  SttError::new(kind, without_path(detail.trim(), recording, "<recording>"))
}

#[cfg(test)]
mod tests {
  use super::*;
  use std::sync::Arc;

  #[test]
  fn a_crash_says_how_the_engine_ended() {
    let recording = std::path::Path::new(r"D:\x\P01.m4a");
    let error = crashed(Some(0xC000_0017_u32 as i32), r"loading D:\x\P01.m4a", recording);
    assert_eq!(error.kind, SttErrorKind::OutOfMemory);
    assert!(error.detail.contains("0xC0000017") && error.detail.contains("<recording>"));
    assert!(!error.detail.contains("P01"));
    assert_eq!(crashed(Some(0xC000_001D_u32 as i32), "", recording).kind, SttErrorKind::Cpu);
    assert_eq!(crashed(Some(-1073740791), "", recording).kind, SttErrorKind::Engine);
    assert_eq!(crashed(None, "", recording).kind, SttErrorKind::Engine);
  }

  #[test]
  fn a_crash_on_a_card_is_the_cards() {
    let recording = std::path::Path::new("a.m4a");
    let crash = crashed(Some(0xC000_0409_u32 as i32), "vkCreateFence: Invalid device", recording);
    let error = on_a_card(crash.clone());
    assert_eq!((error.kind, error.detail), (SttErrorKind::Gpu, crash.detail), "a worker that dies on a card");
    assert_eq!(on_a_card(crashed(Some(0xC000_0017_u32 as i32), "", recording)).kind, SttErrorKind::Gpu);
    assert_eq!(on_a_card(crashed(Some(0xC000_001D_u32 as i32), "", recording)).kind, SttErrorKind::Cpu);
    for kind in [SttErrorKind::Unreadable, SttErrorKind::Cancelled, SttErrorKind::Gpu] {
      assert_eq!(on_a_card(SttError::new(kind, "x")).kind, kind);
    }
  }

  /// The worker's stdout carrying `lines`, then closed.
  fn lines_of(lines: impl IntoIterator<Item = String>) -> Receiver<String> {
    let (tx, stdout) = channel();
    lines.into_iter().for_each(|line| tx.send(line).unwrap());
    stdout
  }

  /// The worker's stdout carrying `events`, one per line, then closed.
  fn stdout_of(events: &[Event]) -> Receiver<String> {
    lines_of(events.iter().map(Event::to_line))
  }

  fn result() -> WorkerResult {
    use super::super::protocol::Timings;
    let timings =
      Timings { decode_sec: 0.0, words_sec: 0.0, speakers_sec: 0.0, total_sec: 0.0, threads: None, device: None };
    WorkerResult { language: None, duration_sec: 1.0, words: vec![], speaker_segments: vec![], timings }
  }

  /// A worker that says `events` after `pause`, then exits.
  fn says_after(pause: Duration, events: Vec<Event>) -> Receiver<String> {
    let (tx, lines) = channel();
    std::thread::spawn(move || {
      std::thread::sleep(pause);
      for event in events {
        let _ = tx.send(event.to_line());
      }
    });
    lines
  }

  /// Audit GPU-2: a driver that hangs while listing the cards ends the run on a card at the deadline, without waiting
  /// for the worker's stdout to close.
  #[test]
  fn a_card_that_takes_too_long_to_list_ends_the_run() {
    let (_still_open, lines) = channel::<String>();
    let running = Running::default();
    let started = Instant::now();
    let mut seen = 0;
    let outcome = read_events(&lines, &running, Some(Instant::now() + Duration::from_millis(50)), |_| seen += 1);
    assert!(matches!(outcome, Some(Ok(Ending::ListingHung))), "{outcome:?}");
    assert!(started.elapsed() < Duration::from_secs(5));
    assert_eq!(seen, 0);
    assert!(!running.is_cancelled());
  }

  #[test]
  fn once_the_card_is_found_the_run_has_no_deadline() {
    let running = Running::default();
    let events = vec![Event::DeviceFound, Event::Started { duration_sec: None }];
    let (tx, lines) = channel();
    for event in events {
      tx.send(event.to_line()).unwrap();
    }
    std::thread::spawn(move || {
      std::thread::sleep(Duration::from_millis(300));
      let _ = tx.send(Event::Done(result()).to_line());
    });
    let mut seen = Vec::new();
    let outcome =
      read_events(&lines, &running, Some(Instant::now() + Duration::from_millis(50)), |e| seen.push(e.clone()));
    assert!(matches!(outcome, Some(Ok(Ending::Done(_)))), "{outcome:?}");
    assert_eq!(seen, vec![Event::Started { duration_sec: None }], "device-found isn't passed on");
  }

  /// Audit BUG-2 of 21 December 2026: a worker that a driver won't let end keeps its stdout open.
  #[test]
  fn a_worker_that_wont_exit_holds_up_neither_its_result_nor_a_cancel() {
    let (still_open, lines) = channel::<String>();
    still_open.send(Event::Done(result()).to_line()).unwrap();
    assert!(matches!(read_events(&lines, &Running::default(), None, |_| {}), Some(Ok(Ending::Done(_)))));

    let running = Arc::new(Running::default());
    let cancelling = Arc::clone(&running);
    std::thread::spawn(move || {
      std::thread::sleep(Duration::from_millis(50));
      cancelling.cancel();
    });
    let started = Instant::now();
    assert!(read_events(&lines, &running, None, |_| {}).is_none());
    assert!(started.elapsed() < Duration::from_secs(5));
    // So Start again finds the place free.
    assert!(EXIT_WAIT + CANCEL_CHECK < crate::shared::runs::CANCELLED_RUN_WAIT);
  }

  #[test]
  fn a_card_found_missing_before_the_deadline_is_missing() {
    let lines = says_after(Duration::from_millis(20), vec![Event::DeviceMissing { reason: "x".into() }]);
    let outcome = read_events(&lines, &Running::default(), Some(Instant::now() + Duration::from_secs(5)), |_| {});
    assert!(matches!(outcome, Some(Ok(Ending::DeviceMissing(_)))), "{outcome:?}");
  }

  #[test]
  fn a_run_on_the_processor_has_no_deadline() {
    let events = vec![Event::Started { duration_sec: None }, Event::Done(result())];
    let lines = says_after(Duration::from_millis(200), events);
    assert!(matches!(read_events(&lines, &Running::default(), None, |_| {}), Some(Ok(Ending::Done(_)))));
    // A worker that dies before its card is listed is a crash, not a hang.
    let lines = says_after(Duration::from_millis(20), vec![]);
    assert!(read_events(&lines, &Running::default(), Some(Instant::now() + Duration::from_secs(5)), |_| {}).is_none());
  }

  #[test]
  fn the_probe_reads_its_one_line_among_the_engines_logging() {
    use crate::shared::gpu::GpuKind;
    let card = GpuDevice { name: "AMD Radeon 740M Graphics".into(), kind: GpuKind::IntegratedGpu, memory_bytes: 1 };
    let logging = |line: &str| line.to_owned();
    let soon = Duration::from_secs(5);
    let out = [logging("ggml_vulkan: Found 1 Vulkan devices"), Event::Devices { devices: vec![card.clone()] }.to_line()];
    assert_eq!(devices_in(&lines_of(out), soon), Ok(vec![card]));
    assert_eq!(devices_in(&lines_of([logging("ggml_vulkan: no devices")]), soon), Ok(vec![]));
    assert_eq!(devices_in(&lines_of([]), soon), Ok(vec![]));
    let (_still_open, lines) = channel::<String>();
    assert_eq!(devices_in(&lines, Duration::from_millis(50)), Err(ListingHung));
  }

  #[cfg(windows)]
  mod stopping {
    use super::super::*;
    use super::stdout_of;
    use crate::shared::worker::testing::{exit_within, its_process, long_child};

    /// Audit DES-4: the worker's other threads would keep it running after a failure, so reading one ends it.
    #[test]
    fn a_failure_ends_the_worker_at_once() {
      let mut child = long_child();
      let running = Running::default();
      running.hold(its_process(&child));
      let stdout = stdout_of(&[
        Event::Started { duration_sec: Some(60.0) },
        Event::Progress { done_sec: 5.0 },
        Event::Failed { kind: SttErrorKind::Unreadable, detail: "x".into() },
      ]);
      let mut seen = 0;
      let outcome = read_events(&stdout, &running, None, |_| seen += 1);
      assert!(matches!(outcome, Some(Err(SttError { kind: SttErrorKind::Unreadable, .. }))));
      assert_eq!(seen, 2);
      assert!(exit_within(&mut child, Duration::from_secs(5)).is_some());
      assert!(!running.is_cancelled());
      running.release();
    }

    /// Phase 37, decision 5: the card isn't there, so the worker has nothing to do; the app runs the job again on the
    /// processor.
    #[test]
    fn a_missing_card_ends_the_worker_at_once() {
      let mut child = long_child();
      let running = Running::default();
      running.hold(its_process(&child));
      let reason = "the Vulkan engine found no graphics card";
      let stdout = stdout_of(&[Event::DeviceMissing { reason: reason.into() }, Event::Started { duration_sec: None }]);
      let mut seen = 0;
      let outcome = read_events(&stdout, &running, None, |_| seen += 1);
      assert!(matches!(&outcome, Some(Ok(Ending::DeviceMissing(r))) if r == reason), "audit GPU-3: {outcome:?}");
      assert_eq!(seen, 0);
      assert!(exit_within(&mut child, Duration::from_secs(5)).is_some());
      assert!(!running.is_cancelled());
      running.release();
    }

    /// Audit GPU-2: the worker that hangs while listing is ended, though the run doesn't wait for it.
    #[test]
    fn a_hang_while_listing_ends_the_worker() {
      let mut child = long_child();
      let running = Running::default();
      running.hold(its_process(&child));
      let (_still_open, lines) = channel::<String>();
      let outcome = read_events(&lines, &running, Some(Instant::now() + Duration::from_millis(50)), |_| {});
      assert!(matches!(outcome, Some(Ok(Ending::ListingHung))), "{outcome:?}");
      assert!(exit_within(&mut child, Duration::from_secs(5)).is_some());
      assert!(!running.is_cancelled());
      running.release();
    }

    #[test]
    fn progress_leaves_the_worker_running() {
      let mut child = long_child();
      let running = Running::default();
      running.hold(its_process(&child));
      let stdout = stdout_of(&[Event::Started { duration_sec: None }, Event::Progress { done_sec: 1.0 }]);
      assert!(read_events(&stdout, &running, None, |_| {}).is_none());
      assert!(exit_within(&mut child, Duration::from_millis(300)).is_none());
      running.release();
      let _ = child.kill();
      let _ = child.wait();
    }
  }
}
