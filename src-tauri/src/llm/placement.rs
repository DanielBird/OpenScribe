//! Where Gemma's weights go, worked out before anything is loaded (Phase 40, decision 5). Pure: the worker measures the
//! card, the RAM and the file (`gguf.rs`), and this decides.
//!
//! 1. Everything on the card, if it fits with a 10 % margin;
//! 2. else the experts' tensors on the processor (memory-mapped) and the rest on the card, if the rest fits on the
//!    card and the experts fit in the RAM available now;
//! 3. else nothing is loaded: `memory`.

use super::protocol::Placement;
use crate::stt::protocol::GpuKind;

/// Each part counts 10 % more than measured.
const MARGIN_PERCENT: u64 = 10;
/// RAM left for Windows, Teams and Word when the RAM available is counted.
pub const RAM_RESERVE: u64 = 2 << 30;

/// The card as ggml reports it.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct CardMemory {
  pub kind: GpuKind,
  pub free: u64,
  pub total: u64,
}

/// The computer's RAM (`GlobalMemoryStatusEx`).
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct Ram {
  pub total: u64,
  pub available: u64,
}

/// What loading needs, in bytes.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Default)]
pub struct Needs {
  /// The experts' tensors (`ffn_*_exps`): most of the file.
  pub experts: u64,
  /// Every other tensor.
  pub rest: u64,
  /// The KV cache at the context size (always on the card).
  pub kv: u64,
  /// The card's compute buffers.
  pub compute: u64,
  /// Prefix checkpoints, copied to host memory (`prefix.rs`).
  pub checkpoints: u64,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Decision {
  Place { placement: Placement, card_needed: u64, processor_needed: u64 },
  /// Neither fits: the smallest layout's needs, and what the card could give.
  Refuse { card_needed: u64, processor_needed: u64, budget: u64 },
}

/// What placement may use on `card`. A dedicated card's free memory is trusted. An integrated card's isn't (Phase 37
/// saw the UHD 770 report "50.5 GB free of 34.2", and a carve-out can be a few hundred MB): it is the smallest of the
/// reported free and total, half the RAM (Windows' limit on a card's shared memory), and the RAM available now less
/// `RAM_RESERVE`.
pub fn card_budget(card: CardMemory, ram: Ram) -> u64 {
  match card.kind {
    GpuKind::Gpu => card.free.min(card.total),
    GpuKind::IntegratedGpu => card
      .free
      .min(card.total)
      .min(ram.total / 2)
      .min(ram.available.saturating_sub(RAM_RESERVE)),
  }
}

fn with_margin(bytes: u64) -> u64 {
  bytes.saturating_add(bytes / 100 * MARGIN_PERCENT)
}

/// Where the weights go on a card whose budget is `budget`.
pub fn place(needs: Needs, kind: GpuKind, budget: u64, ram: Ram) -> Decision {
  let ram_free = ram.available.saturating_sub(RAM_RESERVE);
  let on_card = |weights: u64| with_margin(weights + needs.kv + needs.compute);

  let all = on_card(needs.experts + needs.rest);
  let host = with_margin(needs.checkpoints);
  // An integrated card's memory is the same RAM, so its share counts there too.
  let ram_for = |card: u64, processor: u64| match kind {
    GpuKind::Gpu => processor,
    GpuKind::IntegratedGpu => card + processor,
  };
  if all <= budget && ram_for(all, host) <= ram_free {
    return Decision::Place { placement: Placement::Card, card_needed: all, processor_needed: host };
  }

  let card = on_card(needs.rest);
  let processor = with_margin(needs.experts) + host;
  if card <= budget && ram_for(card, processor) <= ram_free {
    return Decision::Place { placement: Placement::ExpertsOnProcessor, card_needed: card, processor_needed: processor };
  }
  Decision::Refuse { card_needed: card, processor_needed: processor, budget }
}

#[cfg(test)]
mod tests {
  use super::*;

  const GB: u64 = 1 << 30;
  const MB: u64 = 1 << 20;

  /// About Gemma 4 26B A4B in Q4_0: 14.4 GB, most of it experts.
  fn gemma() -> Needs {
    Needs { experts: 12 * GB, rest: 2 * GB + 400 * MB, kv: GB, compute: 500 * MB, checkpoints: 200 * MB }
  }

  fn dedicated(free: u64, total: u64) -> CardMemory {
    CardMemory { kind: GpuKind::Gpu, free, total }
  }

  fn integrated(free: u64, total: u64) -> CardMemory {
    CardMemory { kind: GpuKind::IntegratedGpu, free, total }
  }

  fn ram(total: u64, available: u64) -> Ram {
    Ram { total, available }
  }

  fn decide(card: CardMemory, ram: Ram) -> Decision {
    place(gemma(), card.kind, card_budget(card, ram), ram)
  }

  fn placement(decision: Decision) -> Option<Placement> {
    match decision {
      Decision::Place { placement, .. } => Some(placement),
      Decision::Refuse { .. } => None,
    }
  }

  #[test]
  fn it_all_goes_on_a_card_that_holds_it() {
    let decision = decide(dedicated(24 * GB, 24 * GB), ram(64 * GB, 40 * GB));
    assert_eq!(placement(decision), Some(Placement::Card));
    let Decision::Place { card_needed, processor_needed, .. } = decision else { unreachable!() };
    let n = gemma();
    assert_eq!(card_needed, with_margin(n.experts + n.rest + n.kv + n.compute));
    assert_eq!(processor_needed, with_margin(n.checkpoints));
  }

  #[test]
  fn the_experts_go_on_the_processor_beside_a_small_card() {
    // The maintainer's RTX 2070 SUPER: 8 GB, and 64 GB of RAM.
    let decision = decide(dedicated(7 * GB + 500 * MB, 8 * GB), ram(64 * GB, 48 * GB));
    assert_eq!(placement(decision), Some(Placement::ExpertsOnProcessor));
    let Decision::Place { card_needed, processor_needed, .. } = decision else { unreachable!() };
    assert!(card_needed < 5 * GB && processor_needed > 13 * GB, "{card_needed} {processor_needed}");
  }

  #[test]
  fn it_refuses_what_fits_nowhere() {
    let decision = decide(dedicated(2 * GB, 4 * GB), ram(16 * GB, 12 * GB));
    let Decision::Refuse { card_needed, budget, .. } = decision else { panic!("{decision:?}") };
    assert_eq!(budget, 2 * GB);
    assert!(card_needed > budget);
  }

  #[test]
  fn a_card_needs_the_ram_for_the_experts_too() {
    // The rest fits on the card, but the experts would page from the disk on every token.
    let decision = decide(dedicated(7 * GB, 8 * GB), ram(16 * GB, 10 * GB));
    assert_eq!(placement(decision), None, "{decision:?}");
  }

  #[test]
  fn an_integrated_card_reporting_more_free_than_total_is_held_to_the_ram() {
    // Phase 37's UHD 770: "50.5 GB free of 34.2", on 64 GB of RAM with 40 GB available.
    let card = integrated(50 * GB + 512 * MB, 34 * GB + 200 * MB);
    let r = ram(64 * GB, 40 * GB);
    assert_eq!(card_budget(card, r), 32 * GB, "half the RAM");
    assert_eq!(card_budget(card, ram(64 * GB, 20 * GB)), 18 * GB, "the RAM available less 2 GB");
    assert_eq!(placement(decide(card, r)), Some(Placement::Card));
  }

  #[test]
  fn an_integrated_card_that_reports_only_its_carve_out() {
    // A few hundred MB of dedicated memory: the rest alone doesn't fit.
    let card = integrated(400 * MB, 512 * MB);
    assert_eq!(card_budget(card, ram(32 * GB, 20 * GB)), 400 * MB);
    assert_eq!(placement(decide(card, ram(32 * GB, 20 * GB))), None);
  }

  #[test]
  fn the_laptops_integrated_card_counts_both_shares_in_its_ram() {
    // The Radeon 740M on 32 GB: the card may take 16 GB, and with Teams and Word open 18 GB are available.
    let card = integrated(16 * GB, 16 * GB);
    let r = ram(32 * GB, 18 * GB);
    assert_eq!(card_budget(card, r), 16 * GB);
    // 14.4 GB of weights plus the cache and buffers is more than 16 GB less 2 GB of room, all on the card…
    let decision = decide(card, r);
    // …and experts on the processor need the same RAM: neither fits.
    assert_eq!(placement(decision), None, "{decision:?}");
    // With 24 GB available the experts go on the processor: the card's share stays under the shared-memory limit.
    assert_eq!(placement(decide(card, ram(32 * GB, 24 * GB))), Some(Placement::ExpertsOnProcessor));
  }

  #[test]
  fn a_card_reporting_no_memory_holds_nothing() {
    assert_eq!(card_budget(dedicated(0, 0), ram(64 * GB, 40 * GB)), 0);
    assert_eq!(placement(decide(dedicated(0, 0), ram(64 * GB, 40 * GB))), None);
    assert_eq!(placement(decide(integrated(0, 0), ram(64 * GB, 40 * GB))), None);
  }

  #[test]
  fn a_dedicated_cards_free_memory_is_trusted_up_to_its_total() {
    assert_eq!(card_budget(dedicated(6 * GB, 8 * GB), ram(64 * GB, 40 * GB)), 6 * GB);
    assert_eq!(card_budget(dedicated(9 * GB, 8 * GB), ram(64 * GB, 40 * GB)), 8 * GB);
  }

  #[test]
  fn the_margin_is_a_tenth() {
    assert_eq!(with_margin(1000), 1100);
    assert_eq!(with_margin(u64::MAX), u64::MAX);
  }
}
