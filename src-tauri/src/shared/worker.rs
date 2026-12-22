//! Worker processes: starting one, listening to it and ending it. The speech worker, the conversion for Microsoft Foundry
//! and Gemma's worker are all this exe again with a flag (DECISIONS.md D51, D53, D63). What their lines mean is each
//! one's own.
//!
//! A worker runs in a job object that ends it if the app ends, so it can never outlive the window. Where the job object
//! can't be made, its process is ended instead, and it ends itself once its pipe to the app is gone (`events.rs`).

use std::io::{BufRead, BufReader, Write};
use std::path::{Path, PathBuf};
use std::process::{ChildStdin, Command, Stdio};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::mpsc::{Receiver, sync_channel};
use std::sync::{Arc, Mutex, MutexGuard};
use std::time::Duration;

/// The last lines of a worker's stderr (its engine's logging), kept for a crash's detail.
const STDERR_LINES: usize = 12;

/// How a worker ended.
#[derive(Debug, Clone, Default)]
pub struct Exit {
  pub code: Option<i32>,
  /// The last lines of its stderr.
  pub stderr: String,
}

impl Exit {
  const NO_MEMORY: i32 = 0xC000_0017_u32 as i32;
  const ILLEGAL_INSTRUCTION: i32 = 0xC000_001D_u32 as i32;

  /// Windows ended it for want of memory.
  pub fn is_out_of_memory(&self) -> bool {
    self.code == Some(Self::NO_MEMORY)
  }

  /// It used an instruction the processor lacks.
  pub fn is_illegal_instruction(&self) -> bool {
    self.code == Some(Self::ILLEGAL_INSTRUCTION)
  }

  /// What a failure's detail says of a worker that ended without saying why.
  pub fn crash_detail(&self) -> String {
    let code = self.code.map(|c| format!("0x{:08X}", c as u32)).unwrap_or_else(|| "none".into());
    format!("the engine stopped unexpectedly (exit code {code})\n{}", self.stderr.trim()).trim().to_owned()
  }
}

/// A running worker process. Dropping this ends it, without waiting: a driver that hangs might not let it go.
pub struct Worker {
  stdin: Option<ChildStdin>,
  stopper: Arc<Stopper>,
  exited: Receiver<Exit>,
  /// The process, whose memory can be read through it even after it has exited.
  #[cfg(windows)]
  process: Option<std::os::windows::io::OwnedHandle>,
}

impl Worker {
  /// Starts `command` with its stdio piped. `on_line` gets each line of its stdout until it returns false, which closes
  /// the pipe, so the worker finds that nobody listens. `on_line` is dropped once the pipe closes. `on_exit` is then told
  /// how the worker ended, once it has. Both are called on a thread of the worker's own.
  ///
  /// A worker that couldn't be ended isn't started.
  pub fn spawn(
    mut command: Command,
    mut on_line: impl FnMut(String) -> bool + Send + 'static,
    on_exit: impl FnOnce(Exit) + Send + 'static,
  ) -> std::io::Result<Self> {
    let mut child = command.stdin(Stdio::piped()).stdout(Stdio::piped()).stderr(Stdio::piped()).spawn()?;
    let Some(stopper) = Stopper::for_child(&child) else {
      let _ = child.kill();
      return Err(std::io::Error::other("Windows gave no way to end it"));
    };
    #[cfg(windows)]
    let process = std::os::windows::io::AsHandle::as_handle(&child).try_clone_to_owned().ok();
    let stdin = child.stdin.take();
    let stdout = child.stdout.take();
    let stderr = child.stderr.take().map(|stderr| std::thread::spawn(move || last_lines(stderr)));
    let (tell, exited) = sync_channel(1);
    std::thread::spawn(move || {
      if let Some(stdout) = stdout {
        for line in BufReader::new(stdout).lines().map_while(Result::ok) {
          if !on_line(line) {
            break;
          }
        }
      }
      drop(on_line);
      let code = child.wait().ok().and_then(|status| status.code());
      let stderr = stderr.and_then(|thread| thread.join().ok()).unwrap_or_default();
      let exit = Exit { code, stderr };
      on_exit(exit.clone());
      let _ = tell.send(exit);
    });
    Ok(Self {
      stdin,
      stopper: Arc::new(stopper),
      exited,
      #[cfg(windows)]
      process,
    })
  }

  /// Sends the worker one line. One that has gone shows as its stdout closing, so a failure isn't reported here.
  pub fn send(&mut self, line: &str) {
    if let Some(stdin) = &mut self.stdin {
      let _ = writeln!(stdin, "{line}");
      let _ = stdin.flush();
    }
  }

  /// Closes the worker's stdin: there is nothing more to send.
  pub fn close_stdin(&mut self) {
    self.stdin = None;
  }

  /// What ends the worker, for a cancel from another thread (`Running::hold`).
  pub fn stopper(&self) -> Arc<Stopper> {
    Arc::clone(&self.stopper)
  }

  /// Ends the worker, without waiting for it.
  pub fn stop(&self) {
    self.stopper.stop();
  }

  /// How the worker ended, if it does within `limit`. Exiting takes milliseconds, but a driver that hangs may not let it,
  /// and then the app carries on without it (audit BUG-2 of 21 December 2026).
  pub fn wait(&self, limit: Duration) -> Option<Exit> {
    self.exited.recv_timeout(limit).ok()
  }

  /// The most memory the worker has had in RAM so far, whether or not it has exited.
  pub fn peak_memory_bytes(&self) -> Option<u64> {
    #[cfg(windows)]
    return self.process.as_ref().and_then(native::peak_working_set);
    #[cfg(not(windows))]
    None
  }
}

impl Drop for Worker {
  fn drop(&mut self) {
    self.stop();
  }
}

/// The last `STDERR_LINES` lines of `stderr`, once it closes.
fn last_lines(stderr: impl std::io::Read) -> String {
  let mut tail = std::collections::VecDeque::with_capacity(STDERR_LINES);
  for line in BufReader::new(stderr).lines().map_while(Result::ok) {
    if tail.len() == STDERR_LINES {
      tail.pop_front();
    }
    tail.push_back(line);
  }
  Vec::from(tail).join("\n")
}

/// One running worker, as cancel sees it.
#[derive(Default)]
pub struct Running {
  cancelled: AtomicBool,
  /// What ends the worker, while it runs (`None` before and after). Shared with its `Worker`, so a cancel never uses a
  /// handle that has been closed.
  stopper: Mutex<Option<Arc<Stopper>>>,
}

impl Running {
  /// Ends the worker, if it is running, and marks the run cancelled.
  pub fn cancel(&self) {
    self.cancelled.store(true, Ordering::SeqCst);
    self.end();
  }

  /// Ends the worker, if it is running, without marking the run cancelled.
  pub fn end(&self) {
    if let Some(stopper) = &*self.stopper() {
      stopper.stop();
    }
  }

  pub fn is_cancelled(&self) -> bool {
    self.cancelled.load(Ordering::SeqCst)
  }

  fn stopper(&self) -> MutexGuard<'_, Option<Arc<Stopper>>> {
    self.stopper.lock().unwrap_or_else(|e| e.into_inner())
  }

  /// Keeps `stopper` for a cancel, and uses it at once if a cancel came first.
  pub fn hold(&self, stopper: Arc<Stopper>) {
    let mut held = self.stopper();
    if self.is_cancelled() {
      stopper.stop();
    }
    *held = Some(stopper);
  }

  /// Lets go of the stopper: the run has ended, and a cancel only marks it.
  pub fn release(&self) {
    self.stopper().take();
  }
}

/// How a cancel ends the worker: its job object, or, where that couldn't be made, its process.
#[cfg(windows)]
pub enum Stopper {
  Job(native::JobObject),
  Process(std::os::windows::io::OwnedHandle),
}

#[cfg(windows)]
impl Stopper {
  pub fn for_child(child: &std::process::Child) -> Option<Self> {
    use std::os::windows::io::AsHandle;
    native::JobObject::for_child(child)
      .map(Self::Job)
      .or_else(|| child.as_handle().try_clone_to_owned().ok().map(Self::Process))
  }

  pub fn stop(&self) {
    match self {
      Self::Job(job) => job.terminate(),
      Self::Process(process) => native::terminate_process(process),
    }
  }
}

/// Elsewhere there's nothing to end the worker with (the app is Windows-only).
#[cfg(not(windows))]
pub struct Stopper;

#[cfg(not(windows))]
impl Stopper {
  pub fn for_child(_child: &std::process::Child) -> Option<Self> {
    Some(Self)
  }

  pub fn stop(&self) {}
}

/// This exe, which is also every worker.
pub fn this_exe() -> std::io::Result<PathBuf> {
  std::env::current_exe()
}

/// `exe` started with no console window.
pub fn hidden_command(exe: &Path) -> Command {
  let mut command = Command::new(exe);
  #[cfg(windows)]
  {
    use std::os::windows::process::CommandExt;
    const CREATE_NO_WINDOW: u32 = 0x0800_0000;
    command.creation_flags(CREATE_NO_WINDOW);
  }
  command
}

#[cfg(windows)]
mod native {
  use std::os::windows::io::AsRawHandle;
  use windows::Win32::Foundation::{CloseHandle, HANDLE};
  use windows::Win32::System::JobObjects::{
    AssignProcessToJobObject, CreateJobObjectW, JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE, JOBOBJECT_EXTENDED_LIMIT_INFORMATION,
    JobObjectExtendedLimitInformation, SetInformationJobObject,
  };
  use windows::Win32::System::JobObjects::TerminateJobObject;
  use windows::Win32::System::ProcessStatus::{GetProcessMemoryInfo, PROCESS_MEMORY_COUNTERS};
  use windows::Win32::System::Threading::TerminateProcess;

  /// A job object that kills its processes when it is closed: when the run ends, or the app does.
  pub struct JobObject(HANDLE);

  // SAFETY: a kernel handle, owned by this value and closed once in Drop; terminating it is safe from any thread.
  unsafe impl Send for JobObject {}
  // SAFETY: as above; all it does through a shared reference is terminate.
  unsafe impl Sync for JobObject {}

  impl JobObject {
    pub fn for_child(child: &std::process::Child) -> Option<Self> {
      // SAFETY: plain Win32 calls; the handle is closed in Drop.
      unsafe {
        let job = CreateJobObjectW(None, None).ok()?;
        let object = Self(job);
        let mut limits = JOBOBJECT_EXTENDED_LIMIT_INFORMATION::default();
        limits.BasicLimitInformation.LimitFlags = JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE;
        SetInformationJobObject(
          job,
          JobObjectExtendedLimitInformation,
          &limits as *const _ as *const core::ffi::c_void,
          size_of::<JOBOBJECT_EXTENDED_LIMIT_INFORMATION>() as u32,
        )
        .ok()?;
        AssignProcessToJobObject(job, HANDLE(child.as_raw_handle())).ok()?;
        Some(object)
      }
    }

    /// Ends every process in the job.
    pub fn terminate(&self) {
      // SAFETY: the handle is open for as long as `self` lives.
      unsafe {
        let _ = TerminateJobObject(self.0, 1);
      }
    }
  }

  /// Ends the process `process` is a handle to. One that has already exited is left as it is.
  pub fn terminate_process(process: &std::os::windows::io::OwnedHandle) {
    // SAFETY: the handle is open for as long as `process` lives, and a process's handle stays valid after it exits.
    unsafe {
      let _ = TerminateProcess(HANDLE(process.as_raw_handle()), 1);
    }
  }

  impl Drop for JobObject {
    fn drop(&mut self) {
      // SAFETY: opened in for_child, closed once.
      unsafe {
        let _ = CloseHandle(self.0);
      }
    }
  }

  /// The most memory the process ever had in RAM, readable after it exits while its handle is open.
  pub fn peak_working_set(process: &std::os::windows::io::OwnedHandle) -> Option<u64> {
    let mut counters = PROCESS_MEMORY_COUNTERS { cb: size_of::<PROCESS_MEMORY_COUNTERS>() as u32, ..Default::default() };
    // SAFETY: the handle is open for as long as `process` lives.
    unsafe { GetProcessMemoryInfo(HANDLE(process.as_raw_handle()), &mut counters, counters.cb) }
      .ok()
      .map(|_| counters.PeakWorkingSetSize as u64)
  }
}

/// Processes for tests.
#[cfg(all(test, windows))]
pub mod testing {
  use super::Stopper;
  use std::os::windows::io::AsHandle;
  use std::process::{Child, Command, ExitStatus, Stdio};
  use std::sync::Arc;
  use std::time::{Duration, Instant};

  /// A process that would run for half a minute.
  pub fn long_child() -> Child {
    Command::new("ping")
      .args(["-n", "30", "127.0.0.1"])
      .stdin(Stdio::null())
      .stdout(Stdio::null())
      .stderr(Stdio::null())
      .spawn()
      .unwrap()
  }

  pub fn its_process(child: &Child) -> Arc<Stopper> {
    Arc::new(Stopper::Process(child.as_handle().try_clone_to_owned().unwrap()))
  }

  /// How `child` exited, if it does within `wait`.
  pub fn exit_within(child: &mut Child, wait: Duration) -> Option<ExitStatus> {
    let until = Instant::now() + wait;
    loop {
      match child.try_wait().unwrap() {
        None if Instant::now() < until => std::thread::sleep(Duration::from_millis(10)),
        status => return status,
      }
    }
  }
}

#[cfg(all(test, windows))]
mod tests {
  use super::testing::{exit_within, its_process, long_child};
  use super::*;
  use std::sync::mpsc::channel;
  use std::time::Instant;

  const SOON: Duration = Duration::from_secs(5);

  fn cmd(script: &str) -> Command {
    let mut command = hidden_command(Path::new("cmd"));
    command.args(["/d", "/c", script]);
    command
  }

  fn ping() -> Command {
    let mut command = hidden_command(Path::new("ping"));
    command.args(["-n", "30", "127.0.0.1"]);
    command
  }

  #[test]
  fn a_workers_lines_come_first_and_then_how_it_ended() {
    let (tx, said) = channel();
    let ended = tx.clone();
    let script = "echo one& echo two& (for /l %i in (1,1,20) do @echo log %i>&2)& exit 7";
    let worker = Worker::spawn(
      cmd(script),
      move |line| tx.send(line.trim().to_owned()).is_ok(),
      move |exit| ended.send(format!("exit {:?}", exit.code)).unwrap(),
    )
    .unwrap();
    let exit = worker.wait(SOON).expect("still running");
    assert_eq!(said.try_iter().collect::<Vec<_>>(), ["one", "two", "exit Some(7)"]);
    assert_eq!(exit.code, Some(7));
    let tail: Vec<&str> = exit.stderr.lines().map(str::trim).collect();
    assert_eq!((tail.len(), tail[0], tail[11]), (STDERR_LINES, "log 9", "log 20"));
    assert!(worker.peak_memory_bytes().is_some_and(|bytes| bytes > 0), "after it has exited too");
  }

  #[test]
  fn waiting_for_a_worker_gives_up_and_stopping_ends_it() {
    let worker = Worker::spawn(ping(), |_| true, |_| {}).unwrap();
    let started = Instant::now();
    assert!(worker.wait(Duration::from_millis(100)).is_none());
    assert!(started.elapsed() < SOON);
    worker.stop();
    assert_eq!(worker.wait(SOON).expect("still running").code, Some(1));
  }

  #[test]
  fn dropping_a_worker_ends_it() {
    let (tx, exits) = channel();
    drop(Worker::spawn(ping(), |_| true, move |exit| tx.send(exit).unwrap()).unwrap());
    assert_eq!(exits.recv_timeout(SOON).expect("still running").code, Some(1));
  }

  /// A worker that nobody listens to any more finds its stdout closed, and ends itself (`events.rs`).
  #[test]
  fn a_listener_that_stops_closes_the_workers_stdout() {
    // `findstr` copies stdin to stdout, and fails once it can't write.
    let mut command = hidden_command(Path::new("findstr"));
    command.arg("x");
    let (tx, lines) = channel();
    let mut worker = Worker::spawn(
      command,
      move |line| {
        tx.send(line).unwrap();
        false
      },
      |_| {},
    )
    .unwrap();
    for _ in 0..2_000 {
      worker.send("x");
    }
    worker.close_stdin();
    assert!(worker.wait(SOON).is_some(), "it ends though nobody reads the rest");
    assert_eq!(lines.iter().count(), 1);
  }

  #[test]
  fn cancel_ends_a_worker_through_its_job() {
    let mut child = long_child();
    let running = Running::default();
    let stopper = Stopper::for_child(&child).unwrap();
    assert!(matches!(stopper, Stopper::Job(_)));
    running.hold(Arc::new(stopper));
    running.cancel();
    assert_eq!(exit_within(&mut child, Duration::from_secs(5)).expect("still running").code(), Some(1));
    running.release();
  }

  #[test]
  fn without_a_job_cancel_ends_the_process() {
    let mut child = long_child();
    let running = Running::default();
    running.hold(its_process(&child));
    assert!(child.try_wait().unwrap().is_none());
    running.cancel();
    assert_eq!(exit_within(&mut child, Duration::from_secs(5)).expect("still running").code(), Some(1));
    running.release();
  }

  #[test]
  fn a_cancel_before_the_worker_is_held_ends_it_when_it_is() {
    let mut child = long_child();
    let running = Running::default();
    running.cancel();
    running.hold(its_process(&child));
    assert!(exit_within(&mut child, Duration::from_secs(5)).is_some());
    running.release();
  }

  #[test]
  fn once_let_go_a_cancel_only_marks_the_run() {
    let mut child = long_child();
    let running = Running::default();
    running.hold(its_process(&child));
    running.release();
    running.cancel();
    assert!(running.is_cancelled());
    assert!(exit_within(&mut child, Duration::from_millis(300)).is_none());
    let _ = child.kill();
    let _ = child.wait();
  }
}
