//! The graphics cards as ggml lists them, for both engines (`stt/nemo.rs`, `llm/llama.rs`), and as the page saves one.

use serde::{Deserialize, Serialize};

/// ggml's device types (`enum ggml_backend_dev_type`, ggml-backend.h): CPU 0, GPU 1, IGPU 2, ACCEL 3, META 4.
pub const DEV_TYPE_GPU: i32 = 1;
pub const DEV_TYPE_IGPU: i32 = 2;

/// A graphics card as the page saves it (Phase 37, decision 3): ggml's description, and which of the cards with that
/// description it is (from 0), since ggml's index can change.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Device {
  pub name: String,
  pub nth: u32,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "kebab-case")]
pub enum GpuKind {
  Gpu,
  IntegratedGpu,
}

/// A graphics card the Vulkan engine found, in ggml's order.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct GpuDevice {
  /// As the driver names it, such as "AMD Radeon 740M Graphics".
  pub name: String,
  pub kind: GpuKind,
  /// The card's memory as ggml reports it (an integrated card's is shared with the processor).
  pub memory_bytes: u64,
}

/// One of ggml's devices, of any type.
#[derive(Debug, Clone, PartialEq)]
pub struct RawDevice {
  pub name: String,
  pub kind: i32,
  pub total_bytes: u64,
}

/// The graphics cards among ggml's devices, in its order: GPUs and integrated GPUs. The processor, accelerators and
/// software renderers that report as the processor are left out. A card whose driver gives no description is named by
/// its place, "Graphics card 2", since the page refuses an empty name and would list no card at all (audit GPU-5). It
/// is named, not dropped: `gpu_index` counts every card, so dropping one would move the cards after it.
pub fn gpus(devices: &[RawDevice]) -> Vec<GpuDevice> {
  devices
    .iter()
    .filter_map(|d| {
      let kind = match d.kind {
        DEV_TYPE_GPU => GpuKind::Gpu,
        DEV_TYPE_IGPU => GpuKind::IntegratedGpu,
        _ => return None,
      };
      Some((d, kind))
    })
    .enumerate()
    .map(|(i, (d, kind))| {
      let name = match d.name.trim() {
        "" => format!("Graphics card {}", i + 1),
        name => name.to_owned(),
      };
      GpuDevice { name, kind, memory_bytes: d.total_bytes }
    })
    .collect()
}

/// The engine's `gpu` index for the saved card: its place among `gpus`. None if there's no such card.
pub fn gpu_index(gpus: &[GpuDevice], device: &Device) -> Option<i32> {
  let mut same = gpus.iter().enumerate().filter(|(_, g)| g.name == device.name);
  same.nth(device.nth as usize).and_then(|(i, _)| i32::try_from(i).ok())
}

#[cfg(test)]
mod tests {
  use super::*;

  fn raw(name: &str, kind: i32) -> RawDevice {
    RawDevice { name: name.into(), kind, total_bytes: 1 << 30 }
  }

  fn card(name: &str, nth: u32) -> Device {
    Device { name: name.into(), nth }
  }

  #[test]
  fn only_graphics_cards_are_listed_in_ggmls_order() {
    let listed = gpus(&[
      raw("llvmpipe (LLVM 15.0.7, 256 bits)", 0),
      raw("NVIDIA GeForce RTX 2070 SUPER", DEV_TYPE_GPU),
      raw("Some NPU", 3),
      raw("Intel(R) UHD Graphics 770", DEV_TYPE_IGPU),
      raw("Meta", 4),
      raw("13th Gen Intel(R) Core(TM) i7-13700K", 0),
    ]);
    let names: Vec<_> = listed.iter().map(|g| (g.name.as_str(), g.kind)).collect();
    assert_eq!(
      names,
      [("NVIDIA GeForce RTX 2070 SUPER", GpuKind::Gpu), ("Intel(R) UHD Graphics 770", GpuKind::IntegratedGpu)]
    );
    assert_eq!(listed[0].memory_bytes, 1 << 30);
  }

  #[test]
  fn a_card_with_no_description_is_named_by_its_place() {
    // The page refuses an empty name, and with it every card (audit GPU-5).
    let listed = gpus(&[
      raw("13th Gen Intel(R) Core(TM) i7-13700K", 0),
      raw("", DEV_TYPE_IGPU),
      raw("NVIDIA RTX A2000", DEV_TYPE_GPU),
      raw("   ", DEV_TYPE_GPU),
    ]);
    let names: Vec<_> = listed.iter().map(|g| g.name.as_str()).collect();
    assert_eq!(names, ["Graphics card 1", "NVIDIA RTX A2000", "Graphics card 3"]);
    assert_eq!(listed[0].kind, GpuKind::IntegratedGpu);
  }

  #[test]
  fn a_card_with_no_description_keeps_the_cards_after_it_in_place() {
    // Dropping the unnamed card instead would move the A2000 to the engine's 0, the wrong card.
    let listed = gpus(&[raw("", DEV_TYPE_IGPU), raw("NVIDIA RTX A2000", DEV_TYPE_GPU)]);
    assert_eq!(gpu_index(&listed, &card("Graphics card 1", 0)), Some(0));
    assert_eq!(gpu_index(&listed, &card("NVIDIA RTX A2000", 0)), Some(1));
  }

  #[test]
  fn a_saved_card_resolves_to_the_engines_index() {
    let listed = gpus(&[
      raw("13th Gen Intel(R) Core(TM) i7-13700K", 0),
      raw("AMD Radeon 740M Graphics", DEV_TYPE_IGPU),
      raw("NVIDIA RTX A2000", DEV_TYPE_GPU),
      raw("NVIDIA RTX A2000", DEV_TYPE_GPU),
    ]);
    assert_eq!(gpu_index(&listed, &card("AMD Radeon 740M Graphics", 0)), Some(0), "the processor doesn't count");
    assert_eq!(gpu_index(&listed, &card("NVIDIA RTX A2000", 0)), Some(1));
    assert_eq!(gpu_index(&listed, &card("NVIDIA RTX A2000", 1)), Some(2), "two identical cards");
    assert_eq!(gpu_index(&listed, &card("NVIDIA RTX A2000", 2)), None);
    assert_eq!(gpu_index(&listed, &card("AMD Radeon 780M Graphics", 0)), None, "a card that's gone");
    assert_eq!(gpu_index(&[], &card("AMD Radeon 740M Graphics", 0)), None);
  }
}
