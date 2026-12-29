import { describe, expect, it, vi } from 'vitest';
import lengthError from '../../../../fixtures/foundry/error-400-length.json';
import error401 from '../../../../fixtures/foundry/error-401.json';
import error413 from '../../../../fixtures/foundry/error-413.json';
import error415 from '../../../../fixtures/foundry/error-415.json';
import daily from '../../../../fixtures/foundry/error-429-daily-assumed.json';
import rateLimit from '../../../../fixtures/foundry/error-429.json';
import diarization from '../../../../fixtures/foundry/error-503-diarization.json';
import german from '../../../../fixtures/foundry/two-speakers-de.json';
import { checkFile } from '../../../domain/filecheck';
import { buildTurns } from '../../../domain/segmentation';
import { ProviderError, technicalDetails } from '../../errors';
import { FOUNDRY_MESSAGES } from '../../foundry/errors';
import type { TranscriptionProgress } from '../types';
import { FOUNDRY_SPEECH_MESSAGES, speechAborted } from './errors';
import { createFoundryProvider } from './provider';
import { postSpeech, type SpeechPost } from './transport';
import { wholeFileRoute } from './wholeFileRoute';

const KEY = 'test-key-SENTINEL';
const { onePiece, noReplyToWholeFile, unreadable, wrongFormat, gone } = FOUNDRY_SPEECH_MESSAGES;

/** 5000 bytes, more than the route looks at, that start as `start`. */
function recording(start: string, name = 'P01 Anna.mp3'): File {
  const bytes = new Uint8Array(5000).map((_, i) => (i < start.length ? start.charCodeAt(i) : i));
  return new File([bytes], name);
}
const MP3 = 'ID3\x04\0\0\0\0\x01\0';
const HEADS = {
  wav: 'RIFF\0\0\0\0WAVEfmt ',
  mp3: MP3,
  flac: 'fLaC',
  ogg: `OggS${'\0'.repeat(22)}\x01\x13OpusHead`,
};

/** A provider on the HTML file's route and a fake Azure, which answers every request with `status` and `body`. */
function setUp({ status = 200, body = german as unknown } = {}) {
  const controller = new AbortController();
  const forms: FormData[] = [];
  const post = vi.fn<SpeechPost>(async (_url, form, _headers, opts) => {
    forms.push(form);
    const { size } = form.get('audio') as File;
    opts.onUploadProgress?.(size, size);
    opts.onUploadDone?.();
    return { status, bodyText: JSON.stringify(body), requestId: 'req-1' };
  });
  const pause = vi.fn(async (_ms: number) => {});
  const progress: TranscriptionProgress[] = [];
  const provider = createFoundryProvider(wholeFileRoute(), {
    post,
    pause,
    now: () => new Date(0),
  });
  const run = (file = recording(MP3)) =>
    provider.transcribe(
      { file, languageHint: 'de', numSpeakers: null, zeroRetention: false, keyterms: ['Projekt'] },
      { resource: 'contoso', auth: { kind: 'key', key: KEY } },
      { signal: controller.signal, onProgress: (p) => progress.push(p) },
    );
  const failure = async (file?: File): Promise<ProviderError> => {
    const error = await run(file).then(
      () => new Error('it succeeded'),
      (err: unknown) => err,
    );
    expect(error).toBeInstanceOf(ProviderError);
    return error as ProviderError;
  };
  return { run, failure, controller, forms, post, pause, progress };
}

describe('a recording from the HTML file', () => {
  it.each([
    ['wav', 'audio/wav'],
    ['mp3', 'audio/mpeg'],
    ['flac', 'audio/flac'],
    ['ogg', 'audio/ogg'],
  ] as const)('goes as it is: %s, under a fixed name', async (format, type) => {
    const { run, forms } = setUp();
    // The first bytes name it, not its extension.
    const file = recording(HEADS[format], 'P01 Anna');
    await run(file);
    expect(forms).toHaveLength(1);
    const audio = forms[0]!.get('audio') as File;
    expect([audio.name, audio.type]).toEqual([`audio.${format}`, type]);
    expect(new Uint8Array(await audio.arrayBuffer())).toEqual(
      new Uint8Array(await file.arrayBuffer()),
    );
    expect([...forms[0]!.keys()]).toEqual(['audio', 'definition']);
    const definition = forms[0]!.get('definition') as string;
    expect(JSON.parse(definition)).toMatchObject({
      locales: ['de'],
      diarization: { enabled: true },
      phraseList: { phrases: ['Projekt'] },
    });
    expect(definition).not.toContain('Anna');
  });

  it('is uploaded from the start, with nothing to prepare', async () => {
    const { run, progress } = setUp();
    await run();
    expect(progress).toEqual([
      { phase: 'uploading', loaded: 0, total: 5000 },
      { phase: 'uploading', loaded: 5000, total: 5000 },
      { phase: 'processing' },
    ]);
  });

  it('comes back with its speakers numbered as they appear, and the length Microsoft gives', async () => {
    const phrases = german.phrases.map((phrase) => ({ ...phrase, speaker: 9 - phrase.speaker }));
    const { run } = setUp({ body: { ...german, phrases } });
    const { tokens, audioDurationSec, languageCode } = await run();
    expect(tokens[0]?.speakerId).toBe('speaker_0');
    expect(new Set(tokens.map((t) => t.speakerId))).toEqual(new Set(['speaker_0', 'speaker_1']));
    expect(buildTurns(tokens).turns).toHaveLength(4);
    expect(audioDurationSec).toBe(german.durationMilliseconds / 1000);
    expect(languageCode).toBe('de');
  });

  it('is never read, also when it is sent again: only its first 4 kB are', async () => {
    const noRead = () => {
      throw new Error('the recording was read');
    };
    const guard = <T extends Blob>(blob: T): T =>
      Object.assign(blob, { arrayBuffer: noRead, stream: noRead, text: noRead });
    const file = guard(recording(MP3));
    const slice = file.slice.bind(file);
    const ranges: unknown[] = [];
    file.slice = (start, end, type) => {
      ranges.push([start, end]);
      const piece = slice(start, end, type);
      return piece.size > 4096 ? guard(piece) : piece;
    };
    const { failure, forms } = setUp({ status: 503 });
    expect((await failure(file)).userMessage).toBe(onePiece);
    expect(ranges).toEqual([
      [0, 4096],
      [0, 5000],
    ]);
    expect(forms).toHaveLength(3);
    expect(new Set(forms).size).toBe(1); // the same form each time
  });
});

describe('a recording that Microsoft doesn’t take', () => {
  it.each([
    ['a renamed M4A', '\0\0\0\x20ftypM4A '],
    ['Vorbis in Ogg', `OggS${'\0'.repeat(22)}\x01\x1e\x01vorbis`],
    ['anything else', 'hello'],
  ])('is refused before anything is sent: %s', async (_name, start) => {
    const { failure, post, progress } = setUp();
    const error = await failure(recording(start));
    expect([error.kind, error.userMessage]).toEqual(['validation', wrongFormat]);
    expect(post).not.toHaveBeenCalled();
    expect(progress).toEqual([]);
  });

  it('is refused only here when Setup doesn’t know its name’s ending', async () => {
    const { name, size, type } = recording('hello', 'Interview 12.12.2026');
    const setup = checkFile(
      { name, size, type, durationSec: 5 },
      createFoundryProvider(wholeFileRoute()).limits,
    );
    expect(setup.ok).toBe(true);
    const { failure, post } = setUp();
    expect((await failure(recording('hello', name))).userMessage).toBe(wrongFormat);
    expect(post).not.toHaveBeenCalled();
  });

  it('is refused when it is empty', async () => {
    expect((await setUp().failure(new File([], 'a.mp3'))).userMessage).toBe(wrongFormat);
  });

  it('has to be chosen again when it can’t be read any more', async () => {
    const file = recording(MP3);
    file.slice = () =>
      Object.assign(new Blob(), {
        arrayBuffer: () => Promise.reject(new DOMException('P01 Anna', 'NotReadableError')),
      });
    const { failure, post } = setUp();
    const error = await failure(file);
    expect([error.kind, error.userMessage]).toEqual(['validation', gone]);
    expect(technicalDetails(error)).toBe('validation\nNotReadableError');
    expect(post).not.toHaveBeenCalled();
  });
});

describe('a request that fails', () => {
  it('is sent again twice after a 503, then says what to do', async () => {
    const { failure, post, pause } = setUp({ status: 503, body: diarization });
    const error = await failure();
    expect([error.kind, error.userMessage]).toEqual(['server', onePiece]);
    expect(technicalDetails(error)).toContain('diarization_unavailable');
    expect(post).toHaveBeenCalledTimes(3);
    expect(pause.mock.calls.map(([ms]) => ms)).toEqual([5000, 30_000]);
  });

  it('without a reply after the whole upload, says to split a long recording', async () => {
    const { failure, post } = setUp({ status: 0 });
    const error = await failure();
    expect([error.kind, error.userMessage]).toEqual(['network', noReplyToWholeFile]);
    expect(post).toHaveBeenCalledTimes(3);
  });

  it('before anything is uploaded, says at once to check the endpoint', async () => {
    const { failure, post } = setUp();
    post.mockResolvedValue({ status: 0, bodyText: '', requestId: null });
    const error = await failure();
    expect([error.kind, error.userMessage]).toEqual(['network', FOUNDRY_MESSAGES.network]);
    expect(post).toHaveBeenCalledOnce();
  });

  it.each([
    [400, lengthError, 'validation', onePiece, 1],
    [413, error413, 'validation', onePiece, 1],
    [415, error415, 'validation', unreadable, 1],
    [400, { error: { innerError: { code: 'InvalidAudioFormat' } } }, 'validation', unreadable, 1],
    [401, error401, 'auth', /doesn't accept this key/, 1],
    [429, daily, 'quota', /used today's transcription hours/, 1],
    [429, rateLimit, 'rate_limit', /Try again in a minute/, 3],
  ])('%s %#', async (status, body, kind, message, requests) => {
    const { failure, post } = setUp({ status, body });
    const error = await failure();
    expect(error.kind).toBe(kind);
    expect(error.userMessage).toMatch(message);
    expect(post).toHaveBeenCalledTimes(requests);
  });

  it('never shows the key', async () => {
    for (const status of [400, 401, 413, 415, 429, 503]) {
      const error = await setUp({ status, body: { error: { message: `bad ${KEY}` } } }).failure();
      expect(`${error.userMessage}\n${technicalDetails(error)}`).not.toContain(KEY);
    }
  });
});

describe('a cancel', () => {
  it('while the first bytes are read, opens no request', async () => {
    const request = vi.fn<() => void>();
    vi.stubGlobal('XMLHttpRequest', request);
    try {
      const { failure, controller, post } = setUp();
      post.mockImplementation(postSpeech); // the real one
      const failing = failure();
      controller.abort();
      expect((await failing).kind).toBe('aborted');
      expect(request).not.toHaveBeenCalled();
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it('during the upload or a wait', async () => {
    const uploading = setUp();
    uploading.post.mockImplementation(async () => {
      uploading.controller.abort();
      throw speechAborted();
    });
    const waiting = setUp({ status: 503 });
    waiting.pause.mockImplementation(async () => {
      waiting.controller.abort();
      throw speechAborted();
    });
    for (const { failure, post } of [uploading, waiting]) {
      expect((await failure()).kind).toBe('aborted');
      expect(post).toHaveBeenCalledOnce();
    }
  });
});
