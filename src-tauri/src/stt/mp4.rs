//! When the audio starts in an MP4, M4A or MOV file. Media Foundation's reader gives such a file's samples from 0 even
//! if its audio starts later than its video, while the page's player waits for it. The file says so in the audio
//! track's edit list (ISO/IEC 14496-12, `elst`): an empty edit before the first sample. WebM and MKV don't need this:
//! their samples carry the time.

use std::fs::File;
use std::io::{Read, Seek, SeekFrom};
use std::path::Path;

/// Boxes looked at on one level, so a damaged file can't keep this going.
const MAX_BOXES: usize = 10_000;

/// Seconds before the first audio track starts. 0 if it starts at once, for any other kind of file, and for one that
/// can't be read: the decoder then says what is wrong with it.
pub fn audio_start_sec(path: &Path) -> f64 {
  File::open(path).ok().and_then(|mut file| start_in(&mut file)).unwrap_or(0.0)
}

/// A box's type, and where its content is.
#[derive(Clone, Copy)]
struct Mp4Box {
  kind: [u8; 4],
  start: u64,
  end: u64,
}

fn start_in(file: &mut (impl Read + Seek)) -> Option<f64> {
  let end = file.seek(SeekFrom::End(0)).ok()?;
  let top = boxes(file, 0, end);
  if !matches!(&top.first()?.kind, b"ftyp" | b"moov" | b"mdat" | b"wide" | b"free" | b"skip") {
    return None;
  }
  let moov = *top.iter().find(|b| &b.kind == b"moov")?;
  let in_moov = boxes(file, moov.start, moov.end);
  let timescale = timescale(file, in_moov.iter().find(|b| &b.kind == b"mvhd")?)?;
  let audio = in_moov.iter().filter(|b| &b.kind == b"trak").find(|trak| is_audio(file, trak))?;
  let edts = child(file, audio, b"edts")?;
  let edits = child(file, &edts, b"elst")?;
  Some(empty_edits(file, &edits)? as f64 / timescale as f64)
}

/// The boxes between `at` and `end`, up to the first that makes no sense.
fn boxes(file: &mut (impl Read + Seek), mut at: u64, end: u64) -> Vec<Mp4Box> {
  let mut found = Vec::new();
  while found.len() < MAX_BOXES && end.saturating_sub(at) >= 8 {
    let Some(head) = read::<8>(file, at) else { break };
    let (header, size) = match u32::from_be_bytes([head[0], head[1], head[2], head[3]]) {
      0 => (8, end - at), // to the end
      1 => match read::<8>(file, at + 8) {
        Some(size) => (16, u64::from_be_bytes(size)),
        None => break,
      },
      size => (8, size as u64),
    };
    if size < header || size > end - at {
      break;
    }
    found.push(Mp4Box { kind: [head[4], head[5], head[6], head[7]], start: at + header, end: at + size });
    at += size;
  }
  found
}

fn child(file: &mut (impl Read + Seek), parent: &Mp4Box, kind: &[u8; 4]) -> Option<Mp4Box> {
  boxes(file, parent.start, parent.end).into_iter().find(|b| &b.kind == kind)
}

fn read<const N: usize>(file: &mut (impl Read + Seek), at: u64) -> Option<[u8; N]> {
  let mut bytes = [0u8; N];
  file.seek(SeekFrom::Start(at)).ok()?;
  file.read_exact(&mut bytes).ok()?;
  Some(bytes)
}

/// The movie's units a second, which edit lists count in.
fn timescale(file: &mut (impl Read + Seek), mvhd: &Mp4Box) -> Option<u32> {
  let [version] = read(file, mvhd.start)?;
  // After the version and flags: when it was made and changed, 64 bits each from version 1.
  let at = mvhd.start + if version == 0 { 12 } else { 20 };
  Some(u32::from_be_bytes(read(file, at)?)).filter(|&units| units > 0)
}

fn is_audio(file: &mut (impl Read + Seek), trak: &Mp4Box) -> bool {
  let handler = child(file, trak, b"mdia").and_then(|mdia| child(file, &mdia, b"hdlr"));
  handler.and_then(|hdlr| read::<4>(file, hdlr.start + 8)).is_some_and(|kind| &kind == b"soun")
}

/// The length of the empty edits (media time -1) the list starts with, in the movie's units.
fn empty_edits(file: &mut (impl Read + Seek), elst: &Mp4Box) -> Option<u64> {
  let [version] = read(file, elst.start)?;
  let count = u32::from_be_bytes(read(file, elst.start + 4)?);
  let mut at = elst.start + 8;
  let mut empty = 0u64;
  for _ in 0..(count as usize).min(MAX_BOXES) {
    let (length, media_time, entry) = if version == 0 {
      let length = u32::from_be_bytes(read(file, at)?);
      (length as u64, i32::from_be_bytes(read(file, at + 4)?) as i64, 12)
    } else {
      (u64::from_be_bytes(read(file, at)?), i64::from_be_bytes(read(file, at + 8)?), 20)
    };
    if media_time != -1 {
      break;
    }
    empty = empty.saturating_add(length);
    at += entry;
  }
  Some(empty)
}

#[cfg(test)]
pub mod testing {
  /// A box of `kind` around `content`.
  pub fn boxed(kind: &[u8; 4], content: &[u8]) -> Vec<u8> {
    let mut out = (content.len() as u32 + 8).to_be_bytes().to_vec();
    out.extend(kind);
    out.extend(content);
    out
  }

  pub fn track(handler: &[u8; 4], elst: Option<&[u8]>) -> Vec<u8> {
    let edits = elst.map(|list| boxed(b"edts", &boxed(b"elst", list))).unwrap_or_default();
    let hdlr = boxed(b"hdlr", &[&[0u8; 8][..], handler, &[0u8; 12]].concat());
    boxed(b"trak", &[edits, boxed(b"mdia", &hdlr)].concat())
  }

  /// A version 0 edit list of (length, media time).
  pub fn edits(list: &[(u32, i32)]) -> Vec<u8> {
    let mut out = vec![0u8; 4];
    out.extend((list.len() as u32).to_be_bytes());
    for (length, media_time) in list {
      out.extend(length.to_be_bytes());
      out.extend(media_time.to_be_bytes());
      out.extend([0, 1, 0, 0]);
    }
    out
  }

  /// A file with these tracks, at 1000 units a second.
  pub fn movie(tracks: &[Vec<u8>]) -> Vec<u8> {
    let mvhd = boxed(b"mvhd", &[&[0u8; 12][..], &1000u32.to_be_bytes(), &[0u8; 84]].concat());
    let moov = boxed(b"moov", &[mvhd, tracks.concat()].concat());
    [boxed(b"ftyp", b"isom\0\0\0\0"), boxed(b"mdat", &[0u8; 40]), moov].concat()
  }
}

#[cfg(test)]
mod tests {
  use super::testing::{edits, movie, track};
  use super::*;
  use std::io::Cursor;

  fn start(file: &[u8]) -> Option<f64> {
    start_in(&mut Cursor::new(file))
  }

  #[test]
  fn the_audio_tracks_empty_edit_is_its_start() {
    let video = track(b"vide", Some(&edits(&[(9000, -1), (1000, 0)])));
    let late = track(b"soun", Some(&edits(&[(4500, -1), (500, -1), (20_000, 1024)])));
    assert_eq!(start(&movie(&[video.clone(), late])), Some(5.0));
    // Only the encoder's padding is skipped, as in most M4A files.
    assert_eq!(start(&movie(&[video.clone(), track(b"soun", Some(&edits(&[(20_000, 1024)])))])), Some(0.0));
    assert_eq!(start(&movie(&[video.clone(), track(b"soun", None)])), None);
    assert_eq!(start(&movie(&[video])), None);
  }

  #[test]
  fn a_version_1_list_has_longer_fields() {
    let mut list = vec![1u8, 0, 0, 0];
    list.extend(1u32.to_be_bytes());
    list.extend(2500u64.to_be_bytes());
    list.extend((-1i64).to_be_bytes());
    list.extend([0, 1, 0, 0]);
    assert_eq!(start(&movie(&[track(b"soun", Some(&list))])), Some(2.5));
  }

  #[test]
  fn a_damaged_file_or_another_kind_has_no_start() {
    let whole = movie(&[track(b"soun", Some(&edits(&[(5000, -1), (20_000, 0)])))]);
    for length in 0..whole.len() {
      assert_eq!(start(&whole[..length]), None, "cut at {length}");
    }
    assert_eq!(start(b"RIFF\x24\0\0\0WAVEfmt \x10\0\0\0"), None);
    assert_eq!(audio_start_sec(Path::new("no-such-file.mp4")), 0.0);
  }
}
