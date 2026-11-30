//! How much of a dedicated card's memory is in use now, by every program: Task Manager's figure, from the
//! `GPU Adapter Memory` performance counter. ggml-vulkan's free memory doesn't count other programs (on the RTX 2070
//! SUPER it stayed at 7,430 MiB while their use went from 0.8 to 1.6 GB), so placement reads this before it puts
//! experts on the card (local-llm.md, *Speeding up the RTX*). Used only by the worker, before the model loads.

/// Windows' performance-counter path for an adapter's dedicated memory in use, from its LUID.
pub fn counter_path(luid_high: i32, luid_low: u32) -> String {
  format!(r"\GPU Adapter Memory(luid_0x{:08X}_0x{luid_low:08X}_phys_0)\Dedicated Usage", luid_high as u32)
}

fn same_name(a: &str, b: &str) -> bool {
  a.trim().eq_ignore_ascii_case(b.trim())
}

/// The use of the adapter named `card_name`, from `(name, use)` per adapter. Two with that name (two identical cards):
/// the larger, since ggml's order isn't DXGI's. An adapter whose use couldn't be read makes the answer unknown.
pub fn use_of<'a>(card_name: &str, adapters: impl IntoIterator<Item = (&'a str, Option<u64>)>) -> Option<u64> {
  let mut found = None;
  for (name, used) in adapters {
    if same_name(name, card_name) {
      let used = used?;
      found = Some(found.map_or(used, |f: u64| f.max(used)));
    }
  }
  found
}

/// The dedicated memory in use on the card ggml names `card_name`, by every program, or `None` when it can't be read.
#[cfg(windows)]
pub fn dedicated_in_use(card_name: &str) -> Option<u64> {
  let adapters = adapters();
  use_of(card_name, adapters.iter().map(|(name, luid)| (name.as_str(), read_counter(&counter_path(luid.0, luid.1)))))
}

#[cfg(not(windows))]
pub fn dedicated_in_use(_card_name: &str) -> Option<u64> {
  None
}

/// The hardware adapters DXGI lists: each one's name and LUID (high, low).
#[cfg(windows)]
fn adapters() -> Vec<(String, (i32, u32))> {
  use windows::Win32::Graphics::Dxgi::{CreateDXGIFactory1, DXGI_ADAPTER_FLAG_SOFTWARE, IDXGIFactory1};
  // SAFETY: plain COM calls; each interface is released when dropped.
  let Ok(factory) = (unsafe { CreateDXGIFactory1::<IDXGIFactory1>() }) else { return Vec::new() };
  let mut list = Vec::new();
  for at in 0.. {
    // SAFETY: as above; past the last adapter EnumAdapters1 fails, which ends the loop.
    let Ok(adapter) = (unsafe { factory.EnumAdapters1(at) }) else { break };
    // SAFETY: as above.
    let Ok(desc) = (unsafe { adapter.GetDesc1() }) else { continue };
    if desc.Flags & DXGI_ADAPTER_FLAG_SOFTWARE.0 as u32 != 0 {
      continue;
    }
    let len = desc.Description.iter().position(|&c| c == 0).unwrap_or(desc.Description.len());
    let name = String::from_utf16_lossy(&desc.Description[..len]);
    list.push((name, (desc.AdapterLuid.HighPart, desc.AdapterLuid.LowPart)));
  }
  list
}

/// One sample of a gauge counter, in bytes.
#[cfg(windows)]
fn read_counter(path: &str) -> Option<u64> {
  use windows::Win32::System::Performance::{
    PDH_FMT_COUNTERVALUE, PDH_FMT_LARGE, PDH_HCOUNTER, PDH_HQUERY, PdhAddEnglishCounterW, PdhCloseQuery,
    PdhCollectQueryData, PdhGetFormattedCounterValue, PdhOpenQueryW,
  };
  use windows::core::{HSTRING, PCWSTR};
  const OK: u32 = 0;
  let mut query = PDH_HQUERY::default();
  // SAFETY: a query opened here and closed below, whatever happens in between.
  if unsafe { PdhOpenQueryW(PCWSTR::null(), 0, &mut query) } != OK {
    return None;
  }
  let read = || {
    let mut counter = PDH_HCOUNTER::default();
    // SAFETY: the path outlives the call; the counter belongs to the query.
    if unsafe { PdhAddEnglishCounterW(query, &HSTRING::from(path), 0, &mut counter) } != OK {
      return None;
    }
    // SAFETY: as above. A gauge needs one sample.
    if unsafe { PdhCollectQueryData(query) } != OK {
      return None;
    }
    let mut value = PDH_FMT_COUNTERVALUE::default();
    // SAFETY: as above; `largeValue` is the field PDH_FMT_LARGE fills.
    if unsafe { PdhGetFormattedCounterValue(counter, PDH_FMT_LARGE, None, &mut value) } != OK || value.CStatus != OK {
      return None;
    }
    u64::try_from(unsafe { value.Anonymous.largeValue }).ok()
  };
  let used = read();
  // SAFETY: opened above, closed once.
  unsafe { PdhCloseQuery(query) };
  used
}

#[cfg(test)]
mod tests {
  use super::*;

  #[test]
  fn the_counter_path_names_the_adapter_by_its_luid() {
    assert_eq!(counter_path(0, 0xD1A2), r"\GPU Adapter Memory(luid_0x00000000_0x0000D1A2_phys_0)\Dedicated Usage");
    assert_eq!(
      counter_path(-1, 0xFFFF_FFFF),
      r"\GPU Adapter Memory(luid_0xFFFFFFFF_0xFFFFFFFF_phys_0)\Dedicated Usage",
      "a negative high part as its bits"
    );
  }

  #[test]
  fn the_card_is_found_by_name() {
    let rtx = "NVIDIA GeForce RTX 2070 SUPER";
    let list = [("Intel(R) UHD Graphics 770", Some(300)), ("NVIDIA GeForce RTX 2070 SUPER", Some(1_600))];
    assert_eq!(use_of(rtx, list), Some(1_600));
    assert_eq!(use_of(" nvidia geforce rtx 2070 super ", list), Some(1_600), "case and spaces");
    assert_eq!(use_of("AMD Radeon 740M Graphics", list), None, "not listed");
  }

  #[test]
  fn two_identical_cards_count_the_busier() {
    let list = [("NVIDIA RTX A2000", Some(500)), ("NVIDIA RTX A2000", Some(2_000))];
    assert_eq!(use_of("NVIDIA RTX A2000", list), Some(2_000));
  }

  #[test]
  fn a_use_that_cant_be_read_is_unknown() {
    assert_eq!(use_of("NVIDIA RTX A2000", [("NVIDIA RTX A2000", Some(500)), ("NVIDIA RTX A2000", None)]), None);
  }

  /// Opt-in, on a PC with that card: compare with `nvidia-smi --query-gpu=memory.used` (printed).
  #[test]
  #[ignore]
  fn reads_the_rtx() {
    let used = dedicated_in_use("NVIDIA GeForce RTX 2070 SUPER").expect("the RTX's use");
    println!("in use: {} MiB", used >> 20);
    assert!(used > 0 && used < 8 << 30, "{used}");
  }
}
