import { describe, expect, it } from 'vitest';
import { checkFile, formatBytes, formatDownloadSize } from './filecheck';

const LIMITS = { maxFileBytes: 3 * 1024 ** 3, maxDurationSec: 10 * 3600, minDurationSec: 0.1 };
const file = (overrides: Partial<Parameters<typeof checkFile>[0]> = {}) => ({
  name: 'interview.mp3',
  size: 5 * 1024 ** 2,
  type: 'audio/mpeg',
  durationSec: 600,
  ...overrides,
});

describe('formatBytes', () => {
  it.each([
    [0, '0 B'],
    [512, '512 B'],
    [1536, '1.5 KB'],
    [23.4 * 1024 ** 2, '23.4 MB'],
    [3 * 1024 ** 3, '3.0 GB'],
  ])('%s → %s', (bytes, expected) => {
    expect(formatBytes(bytes)).toBe(expected);
  });
});

describe('checkFile', () => {
  it('accepts a normal recording without errors or warnings', () => {
    expect(checkFile(file(), LIMITS)).toEqual({ ok: true, errors: [], warnings: [] });
  });

  it('rejects an empty file', () => {
    const result = checkFile(file({ size: 0, durationSec: null }), LIMITS);
    expect(result.ok).toBe(false);
    expect(result.errors).toEqual(['The file is empty. Choose another file.']);
  });

  it('rejects a file over the size limit and says how large it is', () => {
    const result = checkFile(file({ size: 3.5 * 1024 ** 3 }), LIMITS);
    expect(result.ok).toBe(false);
    expect(result.errors[0]).toContain('too large (3.5 GB)');
    expect(result.errors[0]).toContain('The limit is 3.0 GB');
  });

  it('accepts a file exactly at the size limit', () => {
    expect(checkFile(file({ size: LIMITS.maxFileBytes }), LIMITS).ok).toBe(true);
  });

  it('rejects a recording over the duration limit', () => {
    const result = checkFile(file({ durationSec: 10 * 3600 + 1 }), LIMITS);
    expect(result.ok).toBe(false);
    expect(result.errors[0]).toContain('too long (10:00:01)');
    expect(result.errors[0]).toContain('The limit is 10:00:00');
  });

  it('rejects a recording under the minimum duration', () => {
    const result = checkFile(file({ durationSec: 0.05 }), LIMITS);
    expect(result.ok).toBe(false);
    expect(result.errors).toEqual([
      'The recording is too short. It must be at least 0.1 seconds long.',
    ]);
  });

  it('warns, but allows, when the duration is unknown', () => {
    const result = checkFile(file({ durationSec: null }), LIMITS);
    expect(result.ok).toBe(true);
    expect(result.warnings).toEqual([
      "The recording's length couldn't be read. You can still try to transcribe it.",
    ]);
  });

  it('warns about an unusual extension', () => {
    const result = checkFile(file({ name: 'notes.txt', type: 'text/plain' }), LIMITS);
    expect(result.ok).toBe(true);
    expect(result.warnings).toEqual([
      '".txt" files are not a usual audio or video format, so the transcription may fail.',
    ]);
  });

  it('warns about a missing extension', () => {
    const result = checkFile(file({ name: 'recording', type: '' }), LIMITS);
    expect(result.warnings).toEqual([
      'The file has no extension, so it may not be an audio or video file.',
    ]);
  });

  it('accepts every allow-listed extension, case-insensitively', () => {
    for (const ext of [
      'MP3',
      'm4a',
      'wav',
      'aac',
      'flac',
      'ogg',
      'opus',
      'webm',
      'MP4',
      'mov',
      'mkv',
      'wma',
      'aiff',
    ]) {
      expect(checkFile(file({ name: `a.${ext}`, type: '' }), LIMITS).warnings).toEqual([]);
    }
  });

  it('does not warn about an unlisted extension when the browser reports an audio or video type', () => {
    expect(checkFile(file({ name: 'book.m4b', type: 'audio/mp4' }), LIMITS).warnings).toEqual([]);
  });

  describe('for an engine that takes only some formats', () => {
    const accepts = { extensions: ['mp3', 'wav'], error: 'Convert it.' };
    const check = (name: string, type = '') =>
      checkFile(file({ name, type }), { ...LIMITS, accepts });

    it.each(['a.mp3', 'a.WAV', 'a.m4a.mp3'])('accepts %s', (name) => {
      expect(check(name)).toEqual({ ok: true, errors: [], warnings: [] });
    });

    it.each([
      ['a.OGA', 'audio/ogg'],
      ['a.oga', ''],
    ])('accepts %s of type "%s", which is on the engine’s list only', (name, type) => {
      const oga = { ...LIMITS, accepts: { ...accepts, extensions: ['oga'] } };
      expect(checkFile(file({ name, type }), oga)).toEqual({ ok: true, errors: [], warnings: [] });
    });

    it.each([
      ['a.m4a', 'audio/mp4'],
      ['a.MP4', 'video/mp4'],
      ['a.mp3.webm', ''],
      ['notes.txt', 'text/plain'],
      ['a.avi', 'video/avi'],
      ['a.amr', ''],
      ['a.3GP', ''],
      ['a.m4b', ''],
      ['a.caf', ''],
      ['a.DSS', ''],
      ['a.ds2', ''],
    ])('refuses %s in the engine’s words, and says nothing else', (name, type) => {
      expect(check(name, type)).toEqual({ ok: false, errors: ['Convert it.'], warnings: [] });
    });

    it.each(['recording', '.mp3', 'recording.'])('only warns about %s, without one', (name) => {
      expect(check(name)).toEqual({
        ok: true,
        errors: [],
        warnings: ['The file has no extension, so it may not be an audio or video file.'],
      });
    });

    it.each([
      ['Interview 12.12.2026', '.2026'],
      ['P01 Dr. Berg', '. berg'],
      ['a.XYZ', '.xyz'],
    ])('only warns about %s, whose ending nothing knows', (name, ending) => {
      expect(check(name)).toEqual({
        ok: true,
        errors: [],
        warnings: [
          `"${ending}" files are not a usual audio or video format, so the transcription may fail.`,
        ],
      });
    });
  });

  it.each(['a.amr', 'a.dss'])(
    'only warns about %s for an engine that takes every format',
    (name) => {
      const result = checkFile(file({ name, type: '' }), LIMITS);
      expect(result.ok).toBe(true);
      expect(result.warnings).toHaveLength(1);
    },
  );

  it('can report several problems at once', () => {
    const result = checkFile(
      file({ name: 'huge.bin', type: '', size: 4 * 1024 ** 3, durationSec: 11 * 3600 }),
      LIMITS,
    );
    expect(result.errors).toHaveLength(2);
    expect(result.warnings).toHaveLength(1);
  });
});

describe('formatDownloadSize', () => {
  it('reads as the Store and Hugging Face show sizes', () => {
    expect(formatDownloadSize(820_987_584, true)).toBe('0.8 GB');
    expect(formatDownloadSize(340_000_000)).toBe('340 MB');
    expect(formatDownloadSize(340_000_000, true)).toBe('340 MB');
    expect(formatDownloadSize(1_520_000_000)).toBe('1.5 GB');
    expect(formatDownloadSize(0)).toBe('0 B');
    expect(formatDownloadSize(12_000)).toBe('12 kB');
  });
});
