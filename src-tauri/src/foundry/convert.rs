//! Converting a recording to one 16-bit mono WAV (Phase 42, decision 6), in a worker process
//! (`worker.rs`). 16 kHz, unless Windows can't resample the file: then its own rate. It is
//! uncompressed, 115 MB an hour, so the page can cut a long recording into parts without reading it.

use super::error::{FoundryError, FoundryErrorKind};
use super::protocol::{Converted, Event};
use super::uploads::io_failure;
use std::fs::File;
use std::io::{BufWriter, Read, Seek, SeekFrom, Write};
use std::path::Path;
use std::time::{Duration, Instant};

/// The WAV header's length: where the samples start.
const HEADER: u32 = 44;
const BYTES_PER_SAMPLE: u64 = 2;
/// Free space wanted beyond the copy itself.
const DISK_MARGIN: u64 = 100_000_000;
const PROGRESS_EVERY: Duration = Duration::from_millis(500);

/// Converts `recording` into `output`, a file the app has made. Tells `on_event` the stated length, then the progress.
#[cfg(windows)]
pub fn convert(recording: &Path, output: &Path, on_event: &mut dyn FnMut(Event)) -> Result<Converted, FoundryError> {
  use crate::shared::disk::free_bytes;
  use crate::shared::decode::{DecodeError, Decoder};

  let unreadable = |e: DecodeError| {
    let kind = match e.is_windows_fault() {
      true => FoundryErrorKind::Engine,
      false if is_ogg_opus(recording) => FoundryErrorKind::OggOpus,
      false => FoundryErrorKind::Unreadable,
    };
    FoundryError::new(kind, e.detail())
  };
  let mut decoder = Decoder::open(recording).map_err(unreadable)?;
  let rate = decoder.rate();
  let total_sec = decoder.duration_sec();
  check_space(total_sec, rate, output.parent().and_then(free_bytes))?;

  let file = File::options().write(true).open(output).map_err(|e| io_failure("opening the converted file", &e))?;
  let mut wav = WavWriter::new(BufWriter::with_capacity(1 << 20, file), rate)?;
  on_event(Event::Started { duration_sec: total_sec });
  let mut reported = Instant::now();
  let mut samples = Vec::new();
  while decoder.next_block(&mut samples).map_err(unreadable)? {
    wav.push(&samples)?;
    samples.clear();
    if reported.elapsed() >= PROGRESS_EVERY {
      reported = Instant::now();
      on_event(Event::Progress { done_sec: wav.seconds() });
    }
  }
  wav.finish()
}

#[cfg(not(windows))]
pub fn convert(_recording: &Path, _output: &Path, _on_event: &mut dyn FnMut(Event)) -> Result<Converted, FoundryError> {
  Err(FoundryError::new(FoundryErrorKind::Engine, "decoding needs Windows"))
}

/// Refuses a recording whose copy won't fit, if the file states its length. Otherwise a write fails when the drive is
/// full.
fn check_space(total_sec: Option<f64>, rate: u32, free: Option<u64>) -> Result<(), FoundryError> {
  let (Some(total_sec), Some(free)) = (total_sec, free) else { return Ok(()) };
  let needed = (total_sec * rate as f64) as u64 * BYTES_PER_SAMPLE + DISK_MARGIN;
  if free < needed {
    let detail = format!("the converted recording needs {} MB, and {} MB are free", needed / 1_000_000, free / 1_000_000);
    return Err(FoundryError::new(FoundryErrorKind::Disk, detail));
  }
  Ok(())
}

/// Whether the file is Opus in Ogg, which MAI-Transcribe takes as it is and Media Foundation can't read. Windows gives
/// the same error for any file it doesn't know, so this looks at the first page: "OggS", then the "OpusHead" packet.
fn is_ogg_opus(path: &Path) -> bool {
  let mut start = Vec::new();
  let read = File::open(path).and_then(|file| file.take(512).read_to_end(&mut start));
  read.is_ok() && start.starts_with(b"OggS") && start.windows(8).any(|w| w == b"OpusHead")
}

/// Writes 16-bit mono samples after a header whose sizes are filled in at the end.
struct WavWriter<W: Write + Seek> {
  out: W,
  rate: u32,
  samples: u64,
}

impl<W: Write + Seek> WavWriter<W> {
  fn new(mut out: W, rate: u32) -> Result<Self, FoundryError> {
    out.write_all(&header(rate, 0)).map_err(write_failure)?;
    Ok(Self { out, rate, samples: 0 })
  }

  /// `samples` are -1..1, as `Decoder` gives them.
  fn push(&mut self, samples: &[f32]) -> Result<(), FoundryError> {
    for sample in samples {
      let sample = (sample * 32768.0).round().clamp(-32768.0, 32767.0) as i16;
      self.out.write_all(&sample.to_le_bytes()).map_err(write_failure)?;
    }
    self.samples += samples.len() as u64;
    Ok(())
  }

  fn seconds(&self) -> f64 {
    self.samples as f64 / self.rate as f64
  }

  fn finish(mut self) -> Result<Converted, FoundryError> {
    if self.samples == 0 {
      return Err(FoundryError::new(FoundryErrorKind::Unreadable, "the recording has no audio"));
    }
    let data = self.samples * BYTES_PER_SAMPLE;
    self.out.seek(SeekFrom::Start(0)).map_err(write_failure)?;
    self.out.write_all(&header(self.rate, data)).map_err(write_failure)?;
    self.out.flush().map_err(write_failure)?;
    Ok(Converted { bytes: HEADER as u64 + data, sample_rate: self.rate, data_start: HEADER })
  }
}

fn write_failure(e: std::io::Error) -> FoundryError {
  io_failure("writing the converted recording", &e)
}

/// A PCM WAV's header. Its sizes are 32 bits, so a file over 4 GB (10 hours above 59 kHz) states the largest. The page
/// goes by the file's length, and gives each part it uploads a header of its own.
fn header(rate: u32, data: u64) -> [u8; HEADER as usize] {
  let size = |bytes: u64| u32::try_from(bytes).unwrap_or(u32::MAX).to_le_bytes();
  let block = BYTES_PER_SAMPLE as u32;
  let mut h = [0u8; HEADER as usize];
  h[0..4].copy_from_slice(b"RIFF");
  h[4..8].copy_from_slice(&size(data + HEADER as u64 - 8));
  h[8..16].copy_from_slice(b"WAVEfmt ");
  h[16..20].copy_from_slice(&16u32.to_le_bytes());
  h[20..22].copy_from_slice(&1u16.to_le_bytes()); // PCM
  h[22..24].copy_from_slice(&1u16.to_le_bytes()); // mono
  h[24..28].copy_from_slice(&rate.to_le_bytes());
  h[28..32].copy_from_slice(&(rate * block).to_le_bytes());
  h[32..34].copy_from_slice(&(block as u16).to_le_bytes());
  h[34..36].copy_from_slice(&16u16.to_le_bytes());
  h[36..40].copy_from_slice(b"data");
  h[40..44].copy_from_slice(&size(data));
  h
}

#[cfg(all(test, windows))]
mod tests {
  use super::super::uploads::testing::Scratch;
  use super::*;
  use std::path::PathBuf;

  fn fixture(name: &str) -> PathBuf {
    PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("..").join("fixtures").join("audio").join(name)
  }

  /// Converts `recording` in `scratch`: what was reported, the file, and the events.
  fn converted(scratch: &Scratch, recording: &Path) -> Result<(Converted, Vec<u8>, Vec<Event>), FoundryError> {
    let output = scratch.0.join("out.wav");
    std::fs::write(&output, b"").unwrap();
    let mut events = Vec::new();
    let done = convert(recording, &output, &mut |event| events.push(event))?;
    Ok((done, std::fs::read(&output).unwrap(), events))
  }

  fn u32_at(bytes: &[u8], at: usize) -> u32 {
    u32::from_le_bytes(bytes[at..at + 4].try_into().unwrap())
  }

  fn samples(wav: &[u8]) -> Vec<i16> {
    wav[HEADER as usize..].chunks_exact(2).map(|b| i16::from_le_bytes([b[0], b[1]])).collect()
  }

  #[test]
  fn the_test_recording_becomes_a_wav_of_the_right_length() {
    let scratch = Scratch::new();
    let source = std::fs::read(fixture("tone-5s.wav")).unwrap();
    let (done, wav, events) = converted(&scratch, &fixture("tone-5s.wav")).unwrap();
    assert_eq!((done.sample_rate, done.data_start), (16_000, 44));
    assert_eq!(done.bytes, wav.len() as u64);
    assert_eq!(u32_at(&wav, 40) as usize, 5 * 16_000 * 2);
    assert!(wav == source, "already 16 kHz mono 16-bit, so the header and every sample come out the same");
    assert!(matches!(events[0], Event::Started { duration_sec: Some(d) } if (d - 5.0).abs() < 0.05), "{events:?}");
  }

  #[test]
  fn stereo_at_44_1_khz_becomes_mono_at_16_khz() {
    let scratch = Scratch::new();
    let seconds = 3u32;
    let frames = 44_100 * seconds;
    let mut stereo = header(44_100, frames as u64 * 4).to_vec();
    stereo[22] = 2; // channels
    stereo[28..32].copy_from_slice(&(44_100u32 * 4).to_le_bytes());
    stereo[32] = 4; // block align
    for i in 0..frames {
      // A tone on the left only: in the mono mix it is there.
      let left = ((i as f64 * 440.0 * std::f64::consts::TAU / 44_100.0).sin() * 16_000.0) as i16;
      stereo.extend(left.to_le_bytes());
      stereo.extend(0i16.to_le_bytes());
    }
    let recording = scratch.0.join("stereo.wav");
    std::fs::write(&recording, stereo).unwrap();

    let (done, wav, _) = converted(&scratch, &recording).unwrap();
    assert_eq!((done.sample_rate, wav[22]), (16_000, 1));
    let samples = samples(&wav);
    let length = samples.len() as f64 / 16_000.0;
    assert!((length - seconds as f64).abs() < 0.05, "{length} s");
    let peak = samples.iter().map(|s| s.unsigned_abs()).max().unwrap();
    assert!((4_000..=17_000).contains(&peak), "peak {peak}");
  }

  #[test]
  fn ogg_opus_is_told_apart_from_a_file_that_isnt_audio() {
    let scratch = Scratch::new();
    let opus = scratch.0.join("P01.opus");
    let mut page = b"OggS\0\x02".to_vec();
    page.extend([0u8; 20]);
    page.extend([1, 19]);
    page.extend(b"OpusHead\x01\x01");
    page.extend([0u8; 9]);
    std::fs::write(&opus, page).unwrap();
    let error = converted(&scratch, &opus).unwrap_err();
    assert_eq!(error.kind, FoundryErrorKind::OggOpus);
    assert!(error.detail.contains("failed: 0x") && !error.detail.contains("P01"), "{}", error.detail);

    let not_audio = PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("Cargo.toml");
    assert_eq!(converted(&scratch, &not_audio).unwrap_err().kind, FoundryErrorKind::Unreadable);
    let vorbis = scratch.0.join("a.ogg");
    std::fs::write(&vorbis, b"OggS\0\x02 .. \x01vorbis").unwrap();
    assert!(!is_ogg_opus(&vorbis), "MAI-Transcribe doesn't take Vorbis");
  }

  #[test]
  fn a_copy_that_wont_fit_is_refused_before_it_is_written() {
    let hour = Some(3600.0);
    let error = check_space(hour, 16_000, Some(200_000_000)).unwrap_err();
    assert_eq!(error.kind, FoundryErrorKind::Disk);
    assert_eq!(error.detail, "the converted recording needs 215 MB, and 200 MB are free");
    assert_eq!(check_space(hour, 16_000, Some(216_000_000)), Ok(()));
    assert_eq!(check_space(None, 16_000, Some(0)), Ok(()), "the file doesn't say how long it is");
    assert_eq!(check_space(hour, 16_000, None), Ok(()));
  }

  #[test]
  fn samples_are_rounded_and_never_wrap() {
    let mut wav = WavWriter::new(std::io::Cursor::new(Vec::new()), 16_000).unwrap();
    wav.push(&[0.0, 1.0, -1.0, 1.5, 0.5]).unwrap();
    assert_eq!(wav.seconds(), 5.0 / 16_000.0);
    assert_eq!(samples(wav.out.get_ref()), [0, 32_767, -32_768, 32_767, 16_384]);
    let empty = WavWriter::new(std::io::Cursor::new(Vec::new()), 16_000).unwrap();
    assert_eq!(empty.finish().unwrap_err().kind, FoundryErrorKind::Unreadable);
    assert_eq!(u32_at(&header(96_000, 6_912_000_000), 40), u32::MAX, "10 hours at 96 kHz");
  }
}
