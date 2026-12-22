//! What the page is told when something goes wrong: a kind it maps to a message, and a detail for D41's Technical
//! details. A detail never names a path outside the pack: the recording's path and the user's folders are replaced.

use crate::shared::runs::Refused;
use serde::{Deserialize, Serialize};

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "kebab-case")]
pub enum SttErrorKind {
  /// A run is already going.
  Busy,
  /// The speech models are being downloaded or removed.
  Downloading,
  /// The recording handed over is unknown, gone, or not a file.
  Recording,
  /// No speech models in the pack folder.
  PackMissing,
  /// The models are there but don't match the pack's sizes or hashes.
  PackDamaged,
  /// The models on disk belong to another version of the app.
  PackOutdated,
  /// The processor lacks an instruction set the engine needs (AVX2).
  Cpu,
  /// Media Foundation can't read the recording.
  Unreadable,
  /// The recording is Ogg Opus, which Media Foundation can't read and Microsoft Foundry takes as it is. Only from a
  /// conversion (`foundry/convert.rs`).
  OggOpus,
  /// The drive has no room for the converted recording. Only from a conversion.
  Disk,
  /// The engine ran out of memory.
  OutOfMemory,
  /// The engine failed, crashed or answered with something unreadable.
  Engine,
  /// The graphics card failed during a run on it: a model's failure, out of memory, the Vulkan engine not loading, or
  /// a worker that died (Phase 37, decision 6). Never the decoder's or the app's own (audit GPU-1). The page offers
  /// the processor.
  Gpu,
  /// The run was cancelled.
  Cancelled,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub struct SttError {
  pub kind: SttErrorKind,
  pub detail: String,
}

impl SttError {
  pub fn new(kind: SttErrorKind, detail: impl Into<String>) -> Self {
    Self { kind, detail: detail.into() }
  }
}

impl From<Refused> for SttError {
  fn from(refused: Refused) -> Self {
    let kind = match refused {
      Refused::UnusableId => SttErrorKind::Engine,
      Refused::Cancelled => SttErrorKind::Cancelled,
      Refused::Busy => SttErrorKind::Busy,
    };
    Self::new(kind, refused.to_string())
  }
}

impl std::fmt::Display for SttError {
  fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
    write!(f, "{:?}: {}", self.kind, self.detail)
  }
}

impl std::error::Error for SttError {}

#[cfg(test)]
mod tests {
  use super::*;

  #[test]
  fn kinds_serialize_as_the_page_expects() {
    let json = serde_json::to_string(&SttError::new(SttErrorKind::PackOutdated, "x")).unwrap();
    assert_eq!(json, r#"{"kind":"pack-outdated","detail":"x"}"#);
    assert_eq!(serde_json::to_string(&SttErrorKind::OutOfMemory).unwrap(), r#""out-of-memory""#);
    assert_eq!(serde_json::to_string(&SttErrorKind::Gpu).unwrap(), r#""gpu""#);
    assert_eq!(serde_json::to_string(&SttErrorKind::OggOpus).unwrap(), r#""ogg-opus""#);
    assert_eq!(serde_json::to_string(&SttErrorKind::Disk).unwrap(), r#""disk""#);
  }
}
