//! How a worker process talks to the app: one event per line on its stdout, until the app has gone.

use serde::de::DeserializeOwned;
use std::io::{BufRead, Write};

/// A worker's exit code when the app has gone.
pub const APP_GONE: i32 = 3;

/// An event as one line of JSON: what a worker says to the app.
pub trait Line {
  fn to_line(&self) -> String;
}

/// Writes events to stdout, one per line, flushed at once.
pub struct Emitter<W: Write>(pub W);

impl<W: Write> Emitter<W> {
  pub fn emit(&mut self, event: &impl Line) {
    let _ = writeln!(self.0, "{}", event.to_line());
    let _ = self.0.flush();
  }
}

/// The worker's stdout, a pipe to the app. A write that fails means the app has gone (closed, crashed, or it has let
/// go of this run), so the worker calls `gone` at once rather than transcribe for no one. Normally the job object has
/// ended the worker before that (`worker.rs`). Noticed at the next event: about every 500 ms while decoding, later
/// during a model's load or the speakers model's final flush.
pub struct ToApp<W: Write> {
  out: W,
  gone: fn(),
}

impl<W: Write> ToApp<W> {
  /// `out`, calling `gone` when a write fails.
  pub fn new(out: W, gone: fn()) -> Self {
    Self { out, gone }
  }

  /// What was written (tests read a `Vec<u8>`).
  pub fn get_ref(&self) -> &W {
    &self.out
  }

  fn checked<T>(&self, result: std::io::Result<T>) -> std::io::Result<T> {
    if result.is_err() {
      (self.gone)();
    }
    result
  }
}

impl<W: Write> Write for ToApp<W> {
  fn write(&mut self, buf: &[u8]) -> std::io::Result<usize> {
    let result = self.out.write(buf);
    self.checked(result)
  }

  fn flush(&mut self) -> std::io::Result<()> {
    let result = self.out.flush();
    self.checked(result)
  }
}

/// A worker's job, from the app, on stdin. For timing runs by hand (pinrun doesn't pass stdin on): `--job <file>`.
pub fn read_job<T: DeserializeOwned>(args: &[String]) -> Option<T> {
  let mut line = String::new();
  match args.iter().skip_while(|a| *a != "--job").nth(1) {
    Some(path) => line = std::fs::read_to_string(path).ok()?,
    None => _ = std::io::stdin().lock().read_line(&mut line).ok()?,
  }
  serde_json::from_str(&line).ok()
}
