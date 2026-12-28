// Which of the formats MAI-Transcribe takes a file is in (Phase 44, decision 2). An extension can be wrong; the first
// bytes say what the file is.

export type SpeechFormat = 'wav' | 'mp3' | 'flac' | 'ogg';

/** A file shorter than these can't have what each format starts with. */
const WAV_HEADER_BYTES = 44; // RIFF, the `fmt ` chunk and the start of `data`
const FLAC_HEADER_BYTES = 42; // the marker and STREAMINFO
const OPUS_HEAD_BYTES = 19;
const ID3_HEADER_BYTES = 10;
const MPEG_HEADER_BYTES = 4;

const OGG_PAGE_HEADER_BYTES = 27;

/** The format of a file that MAI takes, from its first bytes; null for any other. */
export function audioFormatOf(head: Uint8Array): SpeechFormat | null {
  const has = (text: string, at: number) =>
    [...text].every((char, i) => head[at + i] === char.charCodeAt(0));
  if (has('RIFF', 0)) return has('WAVE', 8) && head.length >= WAV_HEADER_BYTES ? 'wav' : null;
  if (has('fLaC', 0)) return head.length >= FLAC_HEADER_BYTES ? 'flac' : null;
  if (has('OggS', 0)) return isOggOpus(head, has) ? 'ogg' : null;
  // What follows the tag isn't checked. A tag's size can be wrong, and refusing a good MP3 is worse than a refusal from MAI.
  if (has('ID3', 0)) return head.length >= ID3_HEADER_BYTES ? 'mp3' : null;
  return isMp3Frame(head) ? 'mp3' : null;
}

/** `OpusHead` starts the data of the first page, after the page's header and its table of segments. */
function isOggOpus(head: Uint8Array, has: (text: string, at: number) => boolean): boolean {
  const segments = head[OGG_PAGE_HEADER_BYTES - 1];
  if (segments === undefined) return false;
  const data = OGG_PAGE_HEADER_BYTES + segments;
  return has('OpusHead', data) && head.length >= data + OPUS_HEAD_BYTES;
}

/** An MPEG audio frame of layer III. ADTS AAC starts almost the same, but its layer bits are 0. */
function isMp3Frame(head: Uint8Array): boolean {
  const [sync = 0, version = 0, rates = 0] = head;
  return (
    head.length >= MPEG_HEADER_BYTES &&
    sync === 0xff &&
    (version & 0xe6) === 0xe2 && // the rest of the sync, and layer III
    (version & 0x18) !== 0x08 && // not the reserved MPEG version
    rates >> 4 !== 0x0f && // nor a bit rate or sample rate that doesn't exist
    (rates & 0x0c) !== 0x0c
  );
}
