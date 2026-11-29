//! Loading an engine's DLLs at run time, so nothing links against them and the app starts without them: the speech
//! engines (`stt/nemo.rs`) and llama.cpp (`llm/llama.rs`). Used only in the worker processes.

#[cfg(windows)]
use std::path::Path;

/// Loads `dll` from `dir`, which also holds its dependencies: they are found there, then in System32, and nowhere
/// else. The module is never freed (the worker exits instead).
#[cfg(windows)]
pub fn open(dir: &Path, dll: &str) -> Result<windows::Win32::Foundation::HMODULE, String> {
  use windows::Win32::System::LibraryLoader::{
    LOAD_LIBRARY_SEARCH_DLL_LOAD_DIR, LOAD_LIBRARY_SEARCH_SYSTEM32, LoadLibraryExW,
  };
  let path = windows::core::HSTRING::from(dir.join(dll).as_os_str());
  // SAFETY: loading a library; its exports are read with `sym!`.
  unsafe { LoadLibraryExW(&path, None, LOAD_LIBRARY_SEARCH_DLL_LOAD_DIR | LOAD_LIBRARY_SEARCH_SYSTEM32) }
    .map_err(|e| format!("loading the engine ({dll}): {e}"))
}

/// Whether `dll` loads from System32 alone, such as the Vulkan driver's `vulkan-1.dll`. It stays loaded (the worker
/// exits soon after asking).
#[cfg(windows)]
pub fn in_system32(dll: &str) -> bool {
  use windows::Win32::System::LibraryLoader::{LOAD_LIBRARY_SEARCH_SYSTEM32, LoadLibraryExW};
  let name = windows::core::HSTRING::from(dll);
  // SAFETY: loading a system library by name; nothing is called in it.
  unsafe { LoadLibraryExW(&name, None, LOAD_LIBRARY_SEARCH_SYSTEM32) }.is_ok()
}

#[cfg(not(windows))]
pub fn in_system32(_dll: &str) -> bool {
  false
}

/// The export `$name` of `$module`, as the type of the field it is assigned to. Returns early with an error if absent.
#[cfg(windows)]
macro_rules! sym {
  ($module:expr, $name:literal) => {{
    // SAFETY: the export's type is the one its header declares for it.
    let p = unsafe {
      windows::Win32::System::LibraryLoader::GetProcAddress($module, windows::core::PCSTR(concat!($name, "\0").as_ptr()))
    }
    .ok_or(concat!("the engine has no ", $name))?;
    // The target type is the field's, written once in the struct.
    #[allow(clippy::missing_transmute_annotations)]
    let f = unsafe { std::mem::transmute::<unsafe extern "system" fn() -> isize, _>(p) };
    f
  }};
}
