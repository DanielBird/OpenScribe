//! What the app and the converting worker say to each other: one JSON job on the worker's stdin, then one JSON event per
//! line on its stdout.

use super::error::FoundryErrorKind;
use crate::shared::events::Line;
use serde::{Deserialize, Serialize};
use std::path::PathBuf;

/// The worker's first argument.
pub const WORKER_FLAG: &str = "--convert-worker";

/// A recording to convert for Microsoft Foundry (`foundry/convert.rs`), and the empty file to write it to.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ConvertJob {
  pub recording: PathBuf,
  pub output: PathBuf,
}

/// The converted file: its length, and its 16-bit mono samples' rate and start.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Converted {
  pub bytes: u64,
  pub sample_rate: u32,
  pub data_start: u32,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(tag = "event", rename_all = "kebab-case")]
pub enum Event {
  /// The recording is open: its length if the file states it.
  #[serde(rename_all = "camelCase")]
  Started { duration_sec: Option<f64> },
  /// Seconds of audio converted.
  #[serde(rename_all = "camelCase")]
  Progress { done_sec: f64 },
  Converted(Converted),
  Failed { kind: FoundryErrorKind, detail: String },
}

impl Event {
  pub fn from_line(line: &str) -> Option<Self> {
    serde_json::from_str(line.trim()).ok()
  }
}

impl Line for Event {
  fn to_line(&self) -> String {
    serde_json::to_string(self).unwrap_or_else(|_| r#"{"event":"failed","kind":"engine","detail":"unwritable event"}"#.into())
  }
}

#[cfg(test)]
mod tests {
  use super::*;

  #[test]
  fn events_round_trip_one_per_line() {
    for event in [
      Event::Started { duration_sec: Some(5.0) },
      Event::Started { duration_sec: None },
      Event::Progress { done_sec: 2.5 },
      Event::Converted(Converted { bytes: 144, sample_rate: 16_000, data_start: 44 }),
      Event::Failed { kind: FoundryErrorKind::OggOpus, detail: "x\ny".into() },
    ] {
      let line = event.to_line();
      assert!(!line.contains('\n'));
      assert_eq!(Event::from_line(&line), Some(event));
    }
    assert_eq!(Event::from_line("something else"), None);
  }
}
