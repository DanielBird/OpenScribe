import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { audioFormatOf, speechExtensions } from './format';

/** Text and numbers as bytes, then zeros up to `length`. */
function head(parts: (string | number[])[], length = 4096): Uint8Array {
  const bytes = parts.flatMap((part) =>
    typeof part === 'string' ? [...part].map((char) => char.charCodeAt(0)) : part,
  );
  const result = new Uint8Array(Math.max(length, bytes.length));
  result.set(bytes);
  return result;
}

const SIZE = [0, 0, 0, 0];
/** The first page of an Ogg file, whose data starts with `data`. */
const ogg = (data: string, segments = 1, length?: number) =>
  head(
    ['OggS', new Array<number>(22).fill(0), [segments], new Array<number>(segments).fill(19), data],
    length,
  );
const frame = (...bytes: number[]) => head([bytes]);

describe('speechExtensions', () => {
  it('are lower case, without a dot, and each of one format only', () => {
    const extensions = speechExtensions();
    for (const extension of extensions) expect(extension).toMatch(/^[a-z0-9]+$/);
    expect(new Set(extensions).size).toBe(extensions.length);
  });
});

describe('audioFormatOf', () => {
  it.each([
    ['a WAV', head(['RIFF', SIZE, 'WAVEfmt ']), 'wav'],
    ['a FLAC', head(['fLaC']), 'flac'],
    ['an Ogg Opus', ogg('OpusHead'), 'ogg'],
    ['an Ogg Opus with a longer table of segments', ogg('OpusHead', 3), 'ogg'],
    ['an MP3 with an ID3 tag', head(['ID3', [4, 0, 0, 0, 0, 1, 0]]), 'mp3'],
    ['an MP3 whose tag is longer than what is read', head(['ID3', [3, 0, 0, 0, 9, 9, 9]]), 'mp3'],
    ['an MP3 without a tag, MPEG 1', frame(0xff, 0xfb, 0x90, 0x64), 'mp3'],
    ['an MP3 with a checksum', frame(0xff, 0xfa, 0x90, 0x64), 'mp3'],
    ['an MP3, MPEG 2', frame(0xff, 0xf3, 0x40, 0xc0), 'mp3'],
    ['an MP3, MPEG 2.5', frame(0xff, 0xe3, 0x18, 0xc4), 'mp3'],
  ])('knows %s', (_name, bytes, format) => {
    expect(audioFormatOf(bytes)).toBe(format);
  });

  it('knows a real WAV', () => {
    expect(audioFormatOf(readFileSync('fixtures/audio/tone-5s.wav').subarray(0, 4096))).toBe('wav');
  });

  it.each([
    ['an M4A or MP4', head([[0, 0, 0, 32], 'ftypM4A '])],
    ['a WebM', head([[0x1a, 0x45, 0xdf, 0xa3]])],
    ['ADTS AAC, MPEG 4', frame(0xff, 0xf1, 0x50, 0x80)],
    ['ADTS AAC, MPEG 2', frame(0xff, 0xf9, 0x50, 0x80)],
    ['an MP2', frame(0xff, 0xfd, 0x90, 0x64)],
    ['the reserved MPEG version', frame(0xff, 0xeb, 0x90, 0x64)],
    ['a bit rate that doesn’t exist', frame(0xff, 0xfb, 0xf0, 0x64)],
    ['a sample rate that doesn’t exist', frame(0xff, 0xfb, 0x9c, 0x64)],
    ['text in UTF-16', frame(0xff, 0xfe, 0x41, 0)],
    ['a JPEG', frame(0xff, 0xd8, 0xff, 0xe0)],
    ['Vorbis in Ogg', ogg('\x01vorbis')],
    ['FLAC in Ogg', ogg('\x7fFLAC')],
    ['Ogg with OpusHead later than its first data', ogg('fishead\0OpusHead')],
    ['an AVI', head(['RIFF', SIZE, 'AVI LIST'])],
    ['an RF64 file', head(['RF64', SIZE, 'WAVEds64'])],
    ['nothing but zeros', head([])],
  ])('refuses %s', (_name, bytes) => {
    expect(audioFormatOf(bytes)).toBeNull();
  });

  it.each([
    ['WAV', head(['RIFF', SIZE, 'WAVEfmt ']), 44],
    ['FLAC', head(['fLaC']), 42],
    ['Ogg Opus', ogg('OpusHead'), 47],
    ['ID3', head(['ID3']), 10],
    ['MP3', frame(0xff, 0xfb, 0x90, 0x64), 4],
  ])('refuses a file shorter than the header of %s', (_name, bytes, needed) => {
    expect(audioFormatOf(bytes.subarray(0, needed))).not.toBeNull();
    for (let length = 0; length < needed; length++) {
      expect(audioFormatOf(bytes.subarray(0, length))).toBeNull();
    }
  });
});
