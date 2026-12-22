//! What the page is told when a conversion or a read of its copy fails: a kind it maps to a message
//! (`providers/transcription/foundry/bridge.ts`), and a detail for D41's Technical details, which names no path.

use crate::shared::runs::Refused;
use serde::{Deserialize, Serialize};

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "kebab-case")]
pub enum FoundryErrorKind {
  /// A conversion is already going.
  Busy,
  /// The recording handed over, or its converted copy, is unknown or gone.
  Recording,
  /// Media Foundation can't read the recording.
  Unreadable,
  /// The recording is Ogg Opus, which Media Foundation can't read and Microsoft Foundry takes as it is.
  OggOpus,
  /// The drive has no room for the converted recording.
  Disk,
  OutOfMemory,
  /// Anything else: Windows, the worker, or a file that can't be written or read.
  Engine,
  Cancelled,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub struct FoundryError {
  pub kind: FoundryErrorKind,
  pub detail: String,
}

impl FoundryError {
  pub fn new(kind: FoundryErrorKind, detail: impl Into<String>) -> Self {
    Self { kind, detail: detail.into() }
  }
}

impl From<Refused> for FoundryError {
  fn from(refused: Refused) -> Self {
    let kind = match refused {
      Refused::UnusableId => FoundryErrorKind::Engine,
      Refused::Cancelled => FoundryErrorKind::Cancelled,
      Refused::Busy => FoundryErrorKind::Busy,
    };
    Self::new(kind, refused.to_string())
  }
}

impl std::fmt::Display for FoundryError {
  fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
    write!(f, "{:?}: {}", self.kind, self.detail)
  }
}

impl std::error::Error for FoundryError {}

#[cfg(test)]
mod tests {
  use super::*;

  #[test]
  fn kinds_serialize_as_the_page_expects() {
    use FoundryErrorKind::*;
    let kinds = [Busy, Recording, Unreadable, OggOpus, Disk, OutOfMemory, Engine, Cancelled];
    assert_eq!(
      serde_json::to_value(kinds).unwrap(),
      serde_json::json!([
        "busy", "recording", "unreadable", "ogg-opus", "disk", "out-of-memory", "engine", "cancelled"
      ])
    );
    assert_eq!(
      serde_json::to_value(FoundryError::new(Disk, "x")).unwrap(),
      serde_json::json!({ "kind": "disk", "detail": "x" })
    );
  }
}
