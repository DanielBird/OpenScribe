//! The converting worker, `describe.exe --convert-worker`: both sides of it. The app starts it (`run`), and it reads one
//! job on stdin, converts, writes events on stdout and exits (`main`).

use super::convert::convert;
use super::error::{FoundryError, FoundryErrorKind};
use super::protocol::{ConvertJob, Converted, Event, WORKER_FLAG};
use crate::shared::ask::{Asked, NotAsked, Step, ask};
use crate::shared::detail::without_path;
use crate::shared::events::{APP_GONE, Emitter, ToApp, read_job};
use crate::shared::worker::{Exit, Running, hidden_command};
use std::path::Path;

/// Converts a recording in a worker, which is `exe`: the app, or in a test the app it built. Calls `on_event` for each
/// `Started` and `Progress` event. Blocks as `ask` does.
pub fn run(
  exe: &Path,
  job: &ConvertJob,
  running: &Running,
  mut on_event: impl FnMut(&Event),
) -> Result<Converted, FoundryError> {
  let mut command = hidden_command(exe);
  command.arg(WORKER_FLAG);
  let line = serde_json::to_string(job).unwrap_or_default();
  let asked = ask(command, &line, running, None, |line| match Event::from_line(line) {
    Some(Event::Converted(converted)) => Step::Answer(Ok(converted)),
    Some(Event::Failed { kind, detail }) => Step::AnswerAndEnd(Err(FoundryError::new(kind, detail))),
    Some(event) => {
      on_event(&event);
      Step::Listen
    }
    None => Step::Listen,
  });
  let failed = |detail: String| Err(FoundryError::new(FoundryErrorKind::Engine, detail));
  match asked {
    Ok(Asked::Answer { answer, .. }) => answer,
    Ok(Asked::Died(exit)) => Err(crashed(&exit.unwrap_or_default(), &job.recording)),
    Ok(Asked::TimedOut) => failed("the conversion took too long".into()), // it has no deadline
    Err(NotAsked::Cancelled) => Err(FoundryError::new(FoundryErrorKind::Cancelled, "cancelled")),
    Err(NotAsked::Start(e)) => failed(format!("starting the engine: {e}")),
  }
}

/// The error for a worker that exited without saying why.
fn crashed(exit: &Exit, recording: &Path) -> FoundryError {
  let kind = if exit.is_out_of_memory() { FoundryErrorKind::OutOfMemory } else { FoundryErrorKind::Engine };
  FoundryError::new(kind, without_path(&exit.crash_detail(), recording, "<recording>"))
}

/// The worker's entry point. Returns the process's exit code.
pub fn main() -> i32 {
  let mut emitter = Emitter(ToApp::new(std::io::stdout().lock(), || std::process::exit(APP_GONE)));
  let args: Vec<String> = std::env::args().collect();
  let Some(job) = read_job::<ConvertJob>(&args) else {
    emitter.emit(&Event::Failed { kind: FoundryErrorKind::Engine, detail: "the worker got no job".into() });
    return 2;
  };
  let (event, code) = match convert(&job.recording, &job.output, &mut |event| emitter.emit(&event)) {
    Ok(converted) => (Event::Converted(converted), 0),
    Err(error) => {
      let detail = without_path(&error.detail, &job.recording, "<recording>");
      (Event::Failed { kind: error.kind, detail: without_path(&detail, &job.output, "<converted recording>") }, 1)
    }
  };
  emitter.emit(&event);
  code
}

#[cfg(test)]
mod tests {
  use super::*;

  #[test]
  fn a_crash_says_how_the_worker_ended_without_naming_the_recording() {
    let recording = Path::new(r"D:\x\P01.m4a");
    let crash = |code: u32| crashed(&Exit { code: Some(code as i32), stderr: r"reading D:\x\P01.m4a".into() }, recording);
    assert_eq!(crash(0xC000_0017).kind, FoundryErrorKind::OutOfMemory);
    let error = crash(0xC000_001D);
    assert_eq!(error.kind, FoundryErrorKind::Engine);
    assert!(error.detail.contains("0xC000001D") && !error.detail.contains("P01"), "{}", error.detail);
  }
}
