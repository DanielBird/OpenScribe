fn main() {
  // Each of the app's commands needs a permission, which `capabilities/default.json` grants. Without this list Tauri
  // would allow every app command. Keep it in step with COMMANDS in `src/shared/recording.rs`, `src/close_guard.rs`,
  // `src/window_theme.rs` and each feature's `commands.rs` (`the_command_lists_match` in `src/lib.rs` checks).
  let commands: &'static [&'static str] = &[
    "stt_choose_recording",
    "stt_status",
    "stt_devices",
    "stt_start",
    "stt_cancel",
    "set_close_guard",
    "set_window_theme",
    "stt_download",
    "stt_download_cancel",
    "stt_remove_models",
    "llm_status",
    "llm_download",
    "llm_download_cancel",
    "llm_remove_model",
    "llm_generate",
    "llm_cancel",
    "foundry_prepare",
    "foundry_read",
    "foundry_cancel",
    "foundry_release",
    "keys_load",
    "keys_save",
    "keys_forget",
  ];
  tauri_build::try_build(
    tauri_build::Attributes::new().app_manifest(tauri_build::AppManifest::new().commands(commands)),
  )
  .expect("failed to run the Tauri build script");
}
