//! Prefix reuse (Phase 40, decision 9): a new request reads only what differs from the tokens already in the cache.
//!
//! Gemma's sliding-window layers keep only the last `n_swa` positions (plus a micro-batch), so the cache can't simply
//! be cut back to an earlier point once the window has moved past it. As llama-server does at the pinned tag
//! (`server_prompt::get_reuse`, `tools/server/server-slot-sched.cpp`), the worker keeps **checkpoints** of the window
//! layers' state (`llama_state_seq_get_data_ext` with `PARTIAL_ONLY`), one at the end of each prompt it reads. A chat's
//! next step resends the same prompt with a new turn on the end, so the last checkpoint is where it differs.
//!
//! Pure: positions are token indices (one sequence, text only), and the worker does what `plan` says.

/// How many checkpoints are kept; the oldest goes first. Each holds the window layers' cells, about 300 MB for Gemma 4
/// 26B A4B at the pinned context (`gguf::Shape::checkpoint_bytes`), in host memory: three are about 1 GB.
pub const MAX_CHECKPOINTS: usize = 3;

/// A checkpoint's place: the first `n_tokens` of the cache, and the positions the window layers held then.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct Mark {
  pub n_tokens: usize,
  pub pos_min: i32,
  pub pos_max: i32,
}

/// The saved checkpoints, with whatever the engine keeps for each (`D`: the state's bytes).
#[derive(Debug)]
pub struct Checkpoints<D> {
  list: Vec<(Mark, D)>,
}

impl<D> Default for Checkpoints<D> {
  fn default() -> Self {
    Self { list: Vec::new() }
  }
}

impl<D> Checkpoints<D> {
  pub fn marks(&self) -> Vec<Mark> {
    self.list.iter().map(|(m, _)| *m).collect()
  }

  pub fn get(&self, at: usize) -> Option<&D> {
    self.list.get(at).map(|(_, d)| d)
  }

  pub fn len(&self) -> usize {
    self.list.len()
  }

  pub fn is_empty(&self) -> bool {
    self.list.is_empty()
  }

  /// Saves one, replacing any at the same place, and dropping the oldest past `MAX_CHECKPOINTS`.
  pub fn push(&mut self, mark: Mark, data: D) {
    self.list.retain(|(m, _)| m.n_tokens != mark.n_tokens);
    self.list.push((mark, data));
    let excess = self.list.len().saturating_sub(MAX_CHECKPOINTS);
    self.list.drain(..excess);
  }

  /// Drops those that cover tokens past `n_tokens`, which the cache no longer shares.
  pub fn keep_up_to(&mut self, n_tokens: usize) {
    self.list.retain(|(m, _)| m.n_tokens <= n_tokens);
  }

  pub fn clear(&mut self) {
    self.list.clear();
  }
}

/// What to do with the cache before reading a new prompt.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Reuse {
  /// The cache is good up to `from`: remove what's after it and read the rest.
  Keep { from: usize },
  /// Restore checkpoint `checkpoint` (an index into `Checkpoints`), remove what's after `from`, and read the rest.
  Restore { checkpoint: usize, from: usize },
  /// Clear the cache and read everything.
  Full,
}

impl Reuse {
  /// The tokens that needn't be read again.
  pub fn cached(&self) -> usize {
    match *self {
      Self::Keep { from } | Self::Restore { from, .. } => from,
      Self::Full => 0,
    }
  }
}

/// How many tokens `a` and `b` share from the start.
pub fn common_prefix<T: PartialEq>(a: &[T], b: &[T]) -> usize {
  a.iter().zip(b).take_while(|(x, y)| x == y).count()
}

/// The lowest window position a state may start at and still serve a read from `from`: the first token read attends to
/// positions after `from - n_swa`. Without sliding windows (`n_swa` 0) a state must start before `from`.
fn threshold(from: usize, n_swa: i32) -> i32 {
  let from = from as i32;
  if n_swa > 0 { (from - n_swa + 2).max(0) } else { from }
}

/// What to do with the cache, which holds `cached` and whose window layers start at `live_pos_min` (-1 if empty), to
/// read `new`. At least one token is always read, since the reply's first token needs the prompt's last logits.
pub fn plan<T: PartialEq>(cached: &[T], new: &[T], live_pos_min: i32, n_swa: i32, checkpoints: &[Mark]) -> Reuse {
  let shared = common_prefix(cached, new).min(new.len().saturating_sub(1));
  if shared == 0 || live_pos_min < 0 {
    return Reuse::Full;
  }
  // A cache whose window still starts at 0 holds everything up to its end.
  if live_pos_min < threshold(shared, n_swa) || live_pos_min == 0 {
    return Reuse::Keep { from: shared };
  }
  checkpoints
    .iter()
    .enumerate()
    .rev()
    .find(|(_, m)| {
      m.n_tokens > 0
        && m.n_tokens <= shared
        && (m.pos_max as i64) < m.n_tokens as i64
        && (m.pos_min < threshold(m.n_tokens, n_swa) || m.pos_min == 0)
    })
    .map_or(Reuse::Full, |(at, m)| Reuse::Restore { checkpoint: at, from: m.n_tokens })
}

#[cfg(test)]
mod tests {
  use super::*;

  const SWA: i32 = 1024;

  fn tokens(n: usize) -> Vec<u32> {
    (0..n as u32).collect()
  }

  fn mark(n_tokens: usize) -> Mark {
    // As saved at the end of a prompt: the window holds the last n_swa + a micro-batch positions.
    let pos_max = n_tokens as i32 - 1;
    Mark { n_tokens, pos_min: (pos_max - SWA - 512 + 1).max(0), pos_max }
  }

  #[test]
  fn the_common_prefix() {
    assert_eq!(common_prefix::<u32>(&[], &[1, 2]), 0);
    assert_eq!(common_prefix(&[1, 2, 3], &[1, 2, 4]), 2);
    assert_eq!(common_prefix(&[1, 2, 3], &[1, 2, 3, 4]), 3);
    assert_eq!(common_prefix(&[1, 2, 3], &[1, 2]), 2);
    assert_eq!(common_prefix(&[9], &[1]), 0);
  }

  #[test]
  fn nothing_shared_reads_everything() {
    assert_eq!(plan(&[], &tokens(10), -1, SWA, &[]), Reuse::Full);
    assert_eq!(plan(&[7u32, 8], &tokens(10), 0, SWA, &[]), Reuse::Full);
  }

  #[test]
  fn a_prompt_that_extends_a_short_cache_keeps_it() {
    // Everything is still inside the window: the live cache serves.
    let cached = tokens(500);
    assert_eq!(plan(&cached, &tokens(800), 0, SWA, &[]), Reuse::Keep { from: 500 });
  }

  #[test]
  fn the_whole_prompt_cached_still_reads_its_last_token() {
    let cached = tokens(500);
    assert_eq!(plan(&cached, &tokens(500), 0, SWA, &[]), Reuse::Keep { from: 499 });
    assert_eq!(plan(&cached, &tokens(1), 0, SWA, &[]), Reuse::Full, "one token: nothing to keep");
  }

  #[test]
  fn a_shorter_prompt_keeps_what_it_shares() {
    let cached = tokens(600);
    assert_eq!(plan(&cached, &tokens(300), 0, SWA, &[]), Reuse::Keep { from: 299 });
  }

  #[test]
  fn past_the_window_the_live_cache_serves_only_the_newest_part() {
    // 20,000 tokens cached, a reply generated after the prompt: the window has moved to ~18,500.
    let cached = tokens(20_000);
    let live_pos_min = 20_000 - SWA - 512;
    // The next step extends it: the live cache is still good at its end.
    assert_eq!(plan(&cached, &tokens(21_000), live_pos_min, SWA, &[]), Reuse::Keep { from: 20_000 });
    // It differs at 15,000 (the reply was rendered without its thinking): the window no longer holds that.
    let mut new = tokens(15_000);
    new.extend(100_000..106_000u32);
    assert_eq!(plan(&cached, &new, live_pos_min, SWA, &[]), Reuse::Full);
    // A checkpoint at the end of the previous prompt, 14,000, restores it.
    let marks = [mark(9_000), mark(14_000), mark(18_000)];
    assert_eq!(plan(&cached, &new, live_pos_min, SWA, &marks), Reuse::Restore { checkpoint: 1, from: 14_000 });
  }

  #[test]
  fn a_checkpoint_past_the_shared_part_is_never_used() {
    let cached = tokens(20_000);
    let mut new = tokens(5_000);
    new.extend(100_000..101_000u32);
    let marks = [mark(14_000)];
    assert_eq!(plan(&cached, &new, 18_000, SWA, &marks), Reuse::Full);
  }

  #[test]
  fn a_checkpoint_whose_window_starts_too_late_is_skipped() {
    let late = Mark { n_tokens: 14_000, pos_min: 13_990, pos_max: 13_999 };
    let cached = tokens(20_000);
    let mut new = tokens(15_000);
    new.push(999_999);
    assert_eq!(plan(&cached, &new, 18_000, SWA, &[mark(9_000), late]), Reuse::Restore { checkpoint: 0, from: 9_000 });
  }

  #[test]
  fn without_sliding_windows_the_cache_always_serves() {
    let cached = tokens(20_000);
    let mut new = tokens(15_000);
    new.push(1);
    assert_eq!(plan(&cached, &new, 0, 0, &[]), Reuse::Keep { from: 15_000 });
  }

  #[test]
  fn the_checkpoints_kept() {
    let mut list = Checkpoints::default();
    for n in [100, 200, 300, 400] {
      list.push(mark(n), n);
    }
    assert_eq!(list.marks().iter().map(|m| m.n_tokens).collect::<Vec<_>>(), [200, 300, 400], "the oldest goes");
    list.push(mark(300), 3);
    assert_eq!(list.marks().iter().map(|m| m.n_tokens).collect::<Vec<_>>(), [200, 400, 300], "replaced");
    assert_eq!(list.get(2), Some(&3));
    list.keep_up_to(350);
    assert_eq!(list.marks().iter().map(|m| m.n_tokens).collect::<Vec<_>>(), [200, 300]);
    list.clear();
    assert!(list.is_empty());
  }

  #[test]
  fn what_each_reuse_saves() {
    assert_eq!(Reuse::Keep { from: 5 }.cached(), 5);
    assert_eq!(Reuse::Restore { checkpoint: 0, from: 7 }.cached(), 7);
    assert_eq!(Reuse::Full.cached(), 0);
  }
}
