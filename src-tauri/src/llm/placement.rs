//! Where Gemma's weights go, worked out before anything is loaded (Phase 40, decision 5). Pure: the worker measures the
//! card, the RAM and the file (`gguf.rs`), and this decides.
//!
//! 1. Everything on the card, if it fits with a 10 % margin;
//! 2. else the experts' tensors on the processor (memory-mapped) and the rest on the card, if the rest fits on the
//!    card and the experts fit in the RAM available now. On a dedicated card whose memory in use by every program
//!    could be read (`card_use.rs`), the last layers' experts (all but `ffn_down_exps`) then go on the card too, as
//!    many as fit with `CARD_EXPERTS_HEADROOM` left over: the processor reads fewer experts for each token
//!    (local-llm.md, *Speeding up the RTX*). Without that figure, none do;
//! 3. else nothing is loaded: `memory`.

use super::protocol::Placement;
use crate::stt::protocol::GpuKind;

/// Each part counts 10 % more than measured.
const MARGIN_PERCENT: u64 = 10;
/// RAM left for Windows, Teams and Word when the RAM available is counted.
pub const RAM_RESERVE: u64 = 2 << 30;
/// The card's memory left unused, beyond the estimates, when experts go on it. Measured on the RTX 2070 SUPER: with
/// 743 MiB of the estimate to spare writing was fastest, with 471 MiB it fell back to the speed without experts on the
/// card, and with less it was slower still (the driver spilling into shared memory). This keeps one layer clear of that.
pub const CARD_EXPERTS_HEADROOM: u64 = 768 << 20;

/// The card as ggml reports it, and its dedicated memory in use by every program, when Windows could say.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct CardMemory {
  pub kind: GpuKind,
  pub free: u64,
  pub total: u64,
  pub in_use: Option<u64>,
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
  /// One layer's experts that can go on the card (`gguf::Sizes::card_experts_per_layer`), and the layers.
  pub card_experts_per_layer: u64,
  pub n_layer: u32,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Decision {
  /// `card_expert_layers`: with the experts on the processor, the last layers whose experts go on the card.
  Place { placement: Placement, card_needed: u64, processor_needed: u64, card_expert_layers: u32 },
  /// Neither fits: the smallest layout's needs, and what the card could give.
  Refuse { card_needed: u64, processor_needed: u64, budget: u64 },
}

/// What placement may use on `card`. A dedicated card's free memory is trusted, but ggml's figure leaves out other
/// programs (it stayed at 7,430 MiB on the RTX while they used 0.8 to 1.6 GB), so the card's total less what is in use
/// caps it when that is known. An integrated card's isn't (Phase 37
/// saw the UHD 770 report "50.5 GB free of 34.2", and a carve-out can be a few hundred MB): it is the smallest of the
/// reported free and total, half the RAM (Windows' limit on a card's shared memory), and the RAM available now less
/// `RAM_RESERVE`.
pub fn card_budget(card: CardMemory, ram: Ram) -> u64 {
  match card.kind {
    GpuKind::Gpu => {
      let free = card.free.min(card.total);
      card.in_use.map_or(free, |used| free.min(card.total.saturating_sub(used)))
    }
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

/// Where the weights go on a card whose budget is `budget`. `experts_may_go_on_card`: the budget counts every
/// program's use (`CardMemory::in_use` was read), so experts may go on a dedicated card.
pub fn place(needs: Needs, kind: GpuKind, budget: u64, ram: Ram, experts_may_go_on_card: bool) -> Decision {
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
    return Decision::Place { placement: Placement::Card, card_needed: all, processor_needed: host, card_expert_layers: 0 };
  }

  let card = on_card(needs.rest);
  let processor = with_margin(needs.experts) + host;
  if card <= budget && ram_for(card, processor) <= ram_free {
    // Only a dedicated card: an integrated one reads the same RAM as the processor, so nothing would be gained.
    // The experts stay counted for the RAM, since the memory map backs them until they're copied.
    let layers = match kind {
      GpuKind::Gpu if experts_may_go_on_card && needs.card_experts_per_layer > 0 => {
        let spare = budget.saturating_sub(card).saturating_sub(CARD_EXPERTS_HEADROOM);
        (spare / needs.card_experts_per_layer).min(needs.n_layer as u64) as u32
      }
      _ => 0,
    };
    return Decision::Place {
      placement: Placement::ExpertsOnProcessor,
      card_needed: card + layers as u64 * needs.card_experts_per_layer,
      processor_needed: processor,
      card_expert_layers: layers,
    };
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
    Needs {
      experts: 12 * GB,
      rest: 2 * GB + 400 * MB,
      kv: GB,
      compute: 500 * MB,
      checkpoints: 200 * MB,
      card_experts_per_layer: 272 * MB,
      n_layer: 30,
    }
  }

  /// The real file at 65,536 on the RTX 2070 SUPER, as `run::place` counts it (local-llm.md).
  fn real_gemma() -> Needs {
    Needs {
      experts: 12_846_382_080,
      rest: 1_577_156_728,
      kv: 1_656_750_080,
      compute: 768 * MB,
      checkpoints: 3 * 310 * MB,
      card_experts_per_layer: 285_474_816,
      n_layer: 30,
    }
  }

  fn card_layers(decision: Decision) -> u32 {
    match decision {
      Decision::Place { card_expert_layers, .. } => card_expert_layers,
      Decision::Refuse { .. } => panic!("{decision:?}"),
    }
  }

  /// A dedicated card whose use by other programs was read (and is nothing).
  fn dedicated(free: u64, total: u64) -> CardMemory {
    CardMemory { kind: GpuKind::Gpu, free, total, in_use: Some(0) }
  }

  fn integrated(free: u64, total: u64) -> CardMemory {
    CardMemory { kind: GpuKind::IntegratedGpu, free, total, in_use: None }
  }

  fn ram(total: u64, available: u64) -> Ram {
    Ram { total, available }
  }

  fn decide(card: CardMemory, ram: Ram) -> Decision {
    place(gemma(), card.kind, card_budget(card, ram), ram, card.in_use.is_some())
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
    let Decision::Place { card_needed, processor_needed, card_expert_layers, .. } = decision else { unreachable!() };
    assert!(processor_needed > 13 * GB, "{processor_needed}");
    let n = gemma();
    assert_eq!(card_needed, with_margin(n.rest + n.kv + n.compute) + card_expert_layers as u64 * n.card_experts_per_layer);
    assert!(card_needed + CARD_EXPERTS_HEADROOM <= 7 * GB + 500 * MB, "{card_needed}");
  }

  /// The RTX 2070 SUPER as ggml reports it whatever else runs, with `in_use` from the performance counter.
  fn rtx(in_use: Option<u64>) -> CardMemory {
    CardMemory { kind: GpuKind::Gpu, free: 7_792_885_760, total: 8_601_468_928, in_use }
  }

  fn rtx_layers(in_use: Option<u64>) -> u32 {
    let r = ram(64 * GB, 33 * GB);
    let card = rtx(in_use);
    card_layers(place(real_gemma(), card.kind, card_budget(card, r), r, card.in_use.is_some()))
  }

  #[test]
  fn the_rtx_takes_eight_layers_of_experts_one_short_of_the_cliff() {
    // Quiet (828 MiB in use): 9 layers was fastest and 10 fell back, so 8 keeps a layer clear.
    assert_eq!(rtx_layers(Some(828 * MB)), 8);
  }

  #[test]
  fn other_programs_on_the_card_leave_fewer_layers() {
    // Chrome, Rider and Spotify open (1,622 MiB in use): ggml still says 7,431 MiB free, which gave 8 layers and
    // writing from 15.8 to 22.2 tokens a second.
    assert_eq!(card_budget(rtx(Some(1_622 * MB)), ram(64 * GB, 33 * GB)), 8_601_468_928 - 1_622 * MB);
    assert_eq!(rtx_layers(Some(1_622 * MB)), 5);
    // Too little spare for one layer: none, and the experts stay as before.
    assert_eq!(rtx_layers(Some(3_500 * MB)), 0);
  }

  #[test]
  fn without_the_cards_use_no_experts_go_on_it() {
    assert_eq!(card_budget(rtx(None), ram(64 * GB, 33 * GB)), 7_792_885_760, "ggml's figure");
    assert_eq!(rtx_layers(None), 0);
  }

  #[test]
  fn never_more_layers_than_the_model_has() {
    let n = Needs { n_layer: 2, ..gemma() };
    let decision = place(n, GpuKind::Gpu, 8 * GB, ram(64 * GB, 48 * GB), true);
    assert_eq!((placement(decision), card_layers(decision)), (Some(Placement::ExpertsOnProcessor), 2));
  }

  #[test]
  fn an_integrated_card_keeps_all_its_experts_on_the_processor() {
    // It reads the same RAM: copying experts to it gains nothing.
    let card = integrated(16 * GB, 16 * GB);
    assert_eq!(card_layers(decide(card, ram(32 * GB, 24 * GB))), 0);
  }

  #[test]
  fn all_on_the_card_counts_no_expert_layers() {
    assert_eq!(card_layers(decide(dedicated(24 * GB, 24 * GB), ram(64 * GB, 40 * GB))), 0);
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
