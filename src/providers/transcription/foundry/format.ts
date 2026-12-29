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

interface FormatFacts {
  mimeType: `audio/${string}`;
  /** Lower case, without the dot. */
  extensions: readonly [string, ...string[]];
  /** Whether a file that starts with `head` is in this format. */
  matches: (head: Uint8Array) => boolean;
}

/** All that DeScribe knows about each format. The order of the rows is that of the extensions. */
export const SPEECH_FORMATS: Readonly<Record<SpeechFormat, FormatFacts>> = {
  wav: { mimeType: 'audio/wav', extensions: ['wav', 'wave'], matches: isWav },
  mp3: { mimeType: 'audio/mpeg', extensions: ['mp3', 'mpga'], matches: isMp3 },
  flac: { mimeType: 'audio/flac', extensions: ['flac'], matches: isFlac },
  ogg: { mimeType: 'audio/ogg', extensions: ['ogg', 'oga', 'opus'], matches: isOggOpus },
};

/** The extensions of every format. */
export const speechExtensions = (): string[] =>
  Object.values(SPEECH_FORMATS).flatMap(({ extensions }) => extensions);

/** The format of a file that MAI takes, from its first bytes; null for any other. */
export function audioFormatOf(head: Uint8Array): SpeechFormat | null {
  // At most one matches, so their order doesn't matter here: no two formats start with the same bytes.
  const formats = Object.keys(SPEECH_FORMATS) as SpeechFormat[];
  return formats.find((format) => SPEECH_FORMATS[format].matches(head)) ?? null;
}

function has(head: Uint8Array, text: string, at: number): boolean {
  return [...text].every((char, i) => head[at + i] === char.charCodeAt(0));
}

function isWav(head: Uint8Array): boolean {
  return has(head, 'RIFF', 0) && has(head, 'WAVE', 8) && head.length >= WAV_HEADER_BYTES;
}

function isFlac(head: Uint8Array): boolean {
  return has(head, 'fLaC', 0) && head.length >= FLAC_HEADER_BYTES;
}

/** `OpusHead` starts the data of the first page, after the page's header and its table of segments. */
function isOggOpus(head: Uint8Array): boolean {
  const segments = head[OGG_PAGE_HEADER_BYTES - 1];
  if (!has(head, 'OggS', 0) || segments === undefined) return false;
  const data = OGG_PAGE_HEADER_BYTES + segments;
  return has(head, 'OpusHead', data) && head.length >= data + OPUS_HEAD_BYTES;
}

function isMp3(head: Uint8Array): boolean {
  // What follows the tag isn't checked. A tag's size can be wrong, and refusing a good MP3 is worse than a refusal from MAI.
  if (has(head, 'ID3', 0)) return head.length >= ID3_HEADER_BYTES;
  return isMp3Frame(head);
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
