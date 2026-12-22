// Prevents additional console window on Windows in release, DO NOT REMOVE!!
#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

fn main() {
  // The same exe, started again by the app, is the worker that runs the speech engine (DECISIONS.md D53): it never
  // opens a window, and the app ends it to cancel.
  match std::env::args().nth(1).as_deref() {
    Some(describe_lib::stt::protocol::WORKER_FLAG) => std::process::exit(describe_lib::stt::run::main()),
    // Gemma's worker (Phase 40): it stays, serving requests until the app ends it.
    Some(describe_lib::llm::protocol::WORKER_FLAG) => std::process::exit(describe_lib::llm::run::main()),
    // Converting a recording for Microsoft Foundry (Phase 42).
    Some(describe_lib::foundry::protocol::WORKER_FLAG) => std::process::exit(describe_lib::foundry::worker::main()),
    _ => {}
  }
  describe_lib::run();
}
