//! Asking a worker process for one thing: a transcription or a conversion. It gets one line, says how it is getting on,
//! gives its answer and exits.

use super::worker::{Exit, Running, Worker};
use std::process::Command;
use std::sync::mpsc::{Receiver, RecvTimeoutError, channel};
use std::time::{Duration, Instant};

/// How long a worker that has given its answer or been cancelled is waited for. Exiting takes milliseconds, but a driver
/// that hangs might not let it end, and then the app carries on without it (audit BUG-2 of 21 December 2026). With
/// `CANCEL_CHECK`, less than a new run waits for a cancelled one (`CANCELLED_RUN_WAIT`).
const EXIT_WAIT: Duration = Duration::from_secs(2);

/// How often a cancel is looked for while the worker says nothing. Only one that a cancel couldn't end is noticed this
/// way: otherwise its stdout closes at once.
const CANCEL_CHECK: Duration = Duration::from_millis(250);

/// What one line of a worker's means to who asked.
pub enum Step<T> {
  /// Go on listening.
  Listen,
  /// Go on listening, for as long as it takes: the deadline no longer counts.
  NoDeadline,
  /// The answer. The worker exits by itself.
  Answer(T),
  /// The answer, from a worker that would go on: it is ended.
  AnswerAndEnd(T),
}

/// What came of listening.
#[derive(Debug)]
pub enum Heard<T> {
  Answer(T),
  /// The deadline passed first. The worker is ended.
  TimedOut,
  /// Its stdout closed first, or the run was cancelled.
  Nothing,
}

/// What came of asking.
#[derive(Debug)]
pub enum Asked<T> {
  Answer {
    answer: T,
    peak_memory_bytes: Option<u64>,
  },
  /// The deadline passed first. The worker was ended, and not waited for.
  TimedOut,
  /// The worker ended without an answer: how, if it did so in time.
  Died(Option<Exit>),
}

/// Why there was nothing to ask, or nobody to tell.
#[derive(Debug)]
pub enum NotAsked {
  /// Before the worker started, or since.
  Cancelled,
  Start(std::io::Error),
}

/// Starts `command`, sends it `line`, and takes its lines to `on_line` until that has the answer. Blocks until the worker
/// exits, or for `EXIT_WAIT` after its answer or a cancel. With a `deadline`, `on_line` must have said `NoDeadline` or
/// answered by then.
pub fn ask<T>(
  command: Command,
  line: &str,
  running: &Running,
  deadline: Option<Duration>,
  on_line: impl FnMut(&str) -> Step<T>,
) -> Result<Asked<T>, NotAsked> {
  if running.is_cancelled() {
    return Err(NotAsked::Cancelled);
  }
  let (tx, lines) = channel();
  let mut worker = Worker::spawn(command, move |line| tx.send(line).is_ok(), |_| {}).map_err(NotAsked::Start)?;
  running.hold(worker.stopper());
  worker.send(line);
  worker.close_stdin();

  let heard = listen(&lines, running, deadline.map(|d| Instant::now() + d), on_line);
  // Nobody listens any more: a worker that goes on finds its stdout closed.
  drop(lines);
  // After the deadline it has been ended, but a driver that hangs might not let it end: it isn't waited for.
  let exit = if matches!(heard, Heard::TimedOut) { None } else { worker.wait(EXIT_WAIT) };
  let peak_memory_bytes = worker.peak_memory_bytes();
  running.release();
  // One that has nothing more to say but won't exit is ended here, if it can be.
  drop(worker);

  if running.is_cancelled() {
    return Err(NotAsked::Cancelled);
  }
  Ok(match heard {
    Heard::Answer(answer) => Asked::Answer { answer, peak_memory_bytes },
    Heard::TimedOut => Asked::TimedOut,
    Heard::Nothing => Asked::Died(exit),
  })
}

/// Takes the worker's lines to `on_line` until it has the answer, which is returned at once: whatever the worker does
/// afterwards can't hold it up. With a `deadline`, a worker that hasn't got that far is ended, without waiting for its
/// stdout to close (audit GPU-2).
pub fn listen<T>(
  lines: &Receiver<String>,
  running: &Running,
  mut deadline: Option<Instant>,
  mut on_line: impl FnMut(&str) -> Step<T>,
) -> Heard<T> {
  while !running.is_cancelled() {
    let left = deadline.map(|at| at.saturating_duration_since(Instant::now()));
    let line = match lines.recv_timeout(left.unwrap_or(CANCEL_CHECK).min(CANCEL_CHECK)) {
      Ok(line) => line,
      Err(RecvTimeoutError::Disconnected) => return Heard::Nothing,
      Err(RecvTimeoutError::Timeout) if deadline.is_some_and(|at| Instant::now() >= at) => {
        running.end();
        return Heard::TimedOut;
      }
      Err(RecvTimeoutError::Timeout) => continue,
    };
    match on_line(&line) {
      Step::Listen => {}
      Step::NoDeadline => deadline = None,
      Step::Answer(answer) => return Heard::Answer(answer),
      Step::AnswerAndEnd(answer) => {
        running.end();
        return Heard::Answer(answer);
      }
    }
  }
  Heard::Nothing
}

#[cfg(test)]
mod tests {
  use super::*;

  #[test]
  fn a_cancelled_run_has_left_before_a_new_one_gives_up_waiting() {
    // So Start again finds the place free.
    assert!(EXIT_WAIT + CANCEL_CHECK < crate::shared::runs::CANCELLED_RUN_WAIT);
  }

  #[test]
  fn nothing_is_started_for_a_run_already_cancelled() {
    let running = Running::default();
    running.cancel();
    let asked = ask(Command::new("no-such-program"), "", &running, None, |_| Step::<()>::Listen);
    assert!(matches!(asked, Err(NotAsked::Cancelled)), "{asked:?}");
    let asked = ask(Command::new("no-such-program"), "", &Running::default(), None, |_| Step::<()>::Listen);
    assert!(matches!(asked, Err(NotAsked::Start(_))), "{asked:?}");
  }
}
