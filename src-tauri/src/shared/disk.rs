//! How much room a drive has.

use std::path::Path;

/// Free bytes on the drive of `path`, or of its nearest folder that exists.
#[cfg(windows)]
pub fn free_bytes(path: &Path) -> Option<u64> {
  use windows::Win32::Storage::FileSystem::GetDiskFreeSpaceExW;
  let existing = path.ancestors().find(|p| p.exists())?;
  let mut free = 0u64;
  // SAFETY: the out pointer is valid for the call.
  unsafe { GetDiskFreeSpaceExW(&windows::core::HSTRING::from(existing.as_os_str()), Some(&mut free), None, None) }.ok()?;
  Some(free)
}

#[cfg(not(windows))]
pub fn free_bytes(_path: &Path) -> Option<u64> {
  None
}
