import { describe, expect, it, vi } from 'vitest';
import lengthError from '../../../../fixtures/foundry/error-400-length.json';
import error401 from '../../../../fixtures/foundry/error-401.json';
import daily from '../../../../fixtures/foundry/error-429-daily-assumed.json';
import german from '../../../../fixtures/foundry/two-speakers-de.json';
import { buildTurns } from '../../../domain/segmentation';
import { talk } from '../../../testing/foundrySpeech';
import { ProviderError, technicalDetails } from '../../errors';
import type { TranscriptionInput, TranscriptionProgress } from '../types';
import { FoundryAudioError, type FoundryAudioBridge } from './audio';
import { convertedRoute } from './convertedRoute';
import { FOUNDRY_SPEECH_MESSAGES } from './errors';
import { createFoundryProvider } from './provider';
import type { SpeechPost, SpeechReply } from './transport';

const KEY = 'test-key-SENTINEL';
const RATE = 10; // a few samples a second, so that hours are small
const HOUR = 3600;

const reply = (status: number, body: unknown = {}): SpeechReply => ({
  status,
  bodyText: JSON.stringify(body),
  requestId: 'req-1',
});

type Answer = (request: { length: number; main: { from: number; at: number } }) => SpeechReply;

/** One person who never stops talking, a word every 0.6 s. */
const speech = talk(0, 0, 3 * HOUR);
/** What MAI answers to a part: the words of its last stretch. */
const transcribed: Answer = ({ length, main }) =>
  reply(200, {
    durationMilliseconds: length * 1000,
    phrases: speech
      .filter((w) => w.start >= main.from && w.end <= main.from + (length - main.at))
      .map((w) => ({
        offsetMilliseconds: (w.start - main.from + main.at) * 1000,
        durationMilliseconds: 500,
        text: w.text,
        speaker: 1,
        locale: 'en-US',
      })),
  });

interface Sent {
  fileName: string;
  seconds: number;
  definition: { phraseList?: { phrases: string[] }; locales?: string[] };
}

/** A provider on a fake computer and a fake Azure, which answers with `answer(n)` to request `n` (from 0). */
function setUp({
  seconds = 10,
  answer = () => transcribed,
  prepareFails,
  readFails,
}: {
  seconds?: number;
  answer?: (n: number) => Answer;
  prepareFails?: FoundryAudioError;
  readFails?: FoundryAudioError;
} = {}) {
  const controller = new AbortController();
  const release = vi.fn(async () => {});
  let lastRead = { start: 0, length: 0 };
  const bridge: FoundryAudioBridge = {
    async prepare(_file, { onProgress }) {
      onProgress({ doneSec: seconds / 2, totalSec: seconds });
      if (prepareFails) throw prepareFails;
      return {
        bytes: 44 + seconds * RATE * 2,
        sampleRate: RATE,
        dataStart: 44,
        async read(start, length) {
          if (readFails) throw readFails;
          lastRead = { start, length };
          return new Blob([new Uint8Array(length)]);
        },
        release,
      };
    },
  };
  const sent: Sent[] = [];
  const post = vi.fn<SpeechPost>(async (_url, form, _headers, opts) => {
    const file = form.get('audio') as File;
    const length = (file.size - 44) / 2 / RATE;
    sent.push({
      fileName: file.name,
      seconds: length,
      definition: JSON.parse(form.get('definition') as string) as Sent['definition'],
    });
    opts.onUploadProgress?.(file.size, file.size);
    opts.onUploadDone?.();
    const main = {
      from: (lastRead.start - 44) / 2 / RATE,
      at: length - lastRead.length / 2 / RATE,
    };
    return answer(sent.length - 1)({ length, main });
  });
  const pause = vi.fn(async () => {});
  const progress: TranscriptionProgress[] = [];
  const deps = { post, pause, now: () => new Date(0) };
  const provider = createFoundryProvider(convertedRoute(bridge), deps);
  const run = (overrides: Partial<TranscriptionInput> = {}) =>
    provider.transcribe(
      {
        file: new File(['0123456789'], 'P01 Anna.m4a', { type: 'audio/mp4' }),
        languageHint: 'auto',
        numSpeakers: null,
        zeroRetention: false,
        keyterms: [],
        ...overrides,
      },
      { resource: 'contoso', auth: { kind: 'key', key: KEY } },
      { signal: controller.signal, onProgress: (p) => progress.push(p) },
    );
  const failure = async (overrides?: Partial<TranscriptionInput>): Promise<ProviderError> => {
    const error = await run(overrides).then(
      () => new Error('it succeeded'),
      (err: unknown) => err,
    );
    expect(error).toBeInstanceOf(ProviderError);
    return error as ProviderError;
  };
  return { provider, run, failure, controller, release, post, pause, sent, progress };
}

const always =
  (status: number, body?: unknown): (() => Answer) =>
  () =>
  () =>
    reply(status, body);

describe('the Foundry provider', () => {
  it('declares what it takes', () => {
    const { provider } = setUp();
    expect(provider).toMatchObject({
      id: 'foundry',
      model: 'MAI-Transcribe-2.5',
      supports: { keyterms: true, zeroRetention: false, numSpeakers: false, autoDetect: true },
      limits: { maxDurationSec: 36_000, maxSpeakers: 35 },
    });
    expect(provider.languages).toContain('no');
    expect(provider.languages).not.toContain('nb');
  });

  it('converts, uploads and transcribes a recording, and deletes the copy', async () => {
    const { run, sent, progress, release } = setUp({ answer: always(200, german) });
    const result = await run({ languageHint: 'de', keyterms: ['Projekt'] });
    expect(progress).toEqual([
      { phase: 'converting', doneSec: 0, totalSec: null },
      { phase: 'converting', doneSec: 5, totalSec: 10 },
      { phase: 'uploading', loaded: 0, total: 244 },
      { phase: 'uploading', loaded: 244, total: 244 },
      { phase: 'processing' },
    ]);
    expect(sent).toMatchObject([
      {
        fileName: 'audio.wav',
        seconds: 10,
        definition: {
          locales: ['de'],
          diarization: { enabled: true },
          phraseList: { phrases: ['Projekt'] },
        },
      },
    ]);
    expect(result).toMatchObject({
      providerTranscriptId: null,
      languageCode: 'de',
      languageProbability: null,
      audioDurationSec: 10, // the converted file's, not the reply's
    });
    expect(buildTurns(result.tokens).turns).toHaveLength(4);
    expect(release).toHaveBeenCalledOnce();
  });
});

describe('a long recording', () => {
  it('goes in parts, in order, each with the whole definition, and comes back as one', async () => {
    const { run, sent, progress, release } = setUp({ seconds: 3 * HOUR });
    const result = await run({ keyterms: ['Oticon'], languageHint: 'en' });
    expect(sent.map((s) => s.seconds)).toEqual([2700, 2880, 2880, 2880]);
    for (const { definition } of sent) {
      expect(definition).toMatchObject({ locales: ['en'], phraseList: { phrases: ['Oticon'] } });
    }
    const named = progress.flatMap((p) =>
      p.phase === 'processing' ? [`${p.part?.index} of ${p.part?.of}`] : [],
    );
    expect(named).toEqual(['1 of 4', '2 of 4', '3 of 4', '4 of 4']);
    expect(progress.filter((p) => p.phase === 'uploading').every((p) => p.part)).toBe(true);

    const words = result.tokens.filter((t) => t.kind === 'word');
    expect(words.map((t) => t.text)).toEqual(speech.map((w) => w.text));
    expect(new Set(words.map((t) => t.speakerId))).toEqual(new Set(['speaker_0']));
    words.forEach((t, i) => expect(t.start).toBeCloseTo(speech[i]!.start, 6));
    expect(result.audioDurationSec).toBe(3 * HOUR);
    expect(release).toHaveBeenCalledOnce();
  });

  it('sends a part again after a 503, and keeps the plan', async () => {
    const { run, sent, pause } = setUp({
      seconds: 2 * HOUR,
      answer: (n) => (n === 1 ? () => reply(503) : transcribed),
    });
    await run();
    expect(sent.map((s) => s.seconds)).toEqual([2400, 2580, 2580, 2580]);
    expect(pause).toHaveBeenCalledOnce();
  });

  it('sends the next recording again when the connection is lost before its upload', async () => {
    const { run, post, pause } = setUp();
    await run();
    post.mockResolvedValueOnce(reply(0));
    await run();
    expect(post).toHaveBeenCalledTimes(3);
    expect(pause).toHaveBeenCalledOnce();
  });

  it('goes on with shorter parts when one keeps failing, and keeps the finished ones', async () => {
    const { run, sent, progress } = setUp({
      seconds: 2 * HOUR,
      answer: (n) => (n >= 1 && n <= 3 ? () => reply(503) : transcribed),
    });
    const result = await run();
    // 40 min done; the other 80 min in parts of 20 min instead of 40, plus the 3 min overlap.
    expect(sent.map((s) => s.seconds)).toEqual([2400, 2580, 2580, 2580, 1380, 1380, 1380, 1380]);
    expect(progress.at(-1)).toEqual({ phase: 'processing', part: { index: 5, of: 5 } });
    const words = result.tokens.filter((t) => t.kind === 'word').map((t) => t.text);
    expect(words).toEqual(speech.filter((w) => w.end <= 2 * HOUR).map((w) => w.text));
  });

  it('is cut shorter at once when it is refused for its length', async () => {
    const { run, sent, pause } = setUp({
      seconds: HOUR,
      answer: (n) => (n === 0 ? () => reply(400, lengthError) : transcribed),
    });
    await run();
    expect(sent.map((s) => s.seconds)).toEqual([3600, 1800, 1980]);
    expect(pause).not.toHaveBeenCalled();
  });

  it('gives up at 10 min, and says where', async () => {
    const { failure, sent, release } = setUp({ seconds: HOUR, answer: always(503) });
    const error = await failure();
    expect(sent.map((s) => s.seconds)).toEqual(
      [3600, 1800, 900, 600].flatMap((sec) => [sec, sec, sec]),
    );
    expect(error.userMessage).toBe(FOUNDRY_SPEECH_MESSAGES.gaveUp);
    expect(technicalDetails(error)).toContain('part 1 of 6, 10 min');
    expect(release).toHaveBeenCalledOnce();
  });

  it.each([
    ['a refused key', 401, error401, 'auth'],
    ['the daily limit', 429, daily, 'quota'],
  ])('ends at once after %s', async (_name, status, body, kind) => {
    const { failure, sent, release } = setUp({ seconds: 3 * HOUR, answer: always(status, body) });
    expect((await failure()).kind).toBe(kind);
    expect(sent).toHaveLength(1);
    expect(release).toHaveBeenCalledOnce();
  });

  it('ends when no reply comes after the upload, without shorter parts', async () => {
    const { failure, sent, release } = setUp({ seconds: 3 * HOUR, answer: always(0) });
    const error = await failure();
    expect([error.kind, error.userMessage]).toEqual(['network', FOUNDRY_SPEECH_MESSAGES.noReply]);
    expect(sent.map((s) => s.seconds)).toEqual([2700, 2700, 2700]);
    expect(release).toHaveBeenCalledOnce();
  });

  it('ends with the rate limit when that doesn’t pass, without shorter parts', async () => {
    const { failure, sent } = setUp({ seconds: 3 * HOUR, answer: always(429) });
    expect((await failure()).kind).toBe('rate_limit');
    expect(sent).toHaveLength(3);
  });
});

describe('an Ogg Opus file', () => {
  const prepareFails = new FoundryAudioError('ogg-opus', 'd');

  it('is uploaded as it is, without its own name', async () => {
    const { run, post, progress, release } = setUp({ prepareFails, answer: always(200, german) });
    const result = await run();
    const audio = post.mock.calls[0]![1].get('audio') as File;
    expect([audio.name, audio.type, await audio.text()]).toEqual([
      'audio.ogg',
      'audio/ogg',
      '0123456789',
    ]);
    expect(progress.at(-1)).toEqual({ phase: 'processing' });
    expect(result.audioDurationSec).toBe(german.durationMilliseconds / 1000);
    expect(buildTurns(result.tokens).speakers).toHaveLength(2);
    expect(release).not.toHaveBeenCalled();
  });

  it('can’t be cut, so a failure that may be its length names other formats', async () => {
    const { failure, sent } = setUp({ prepareFails, answer: always(503) });
    expect((await failure()).userMessage).toBe(FOUNDRY_SPEECH_MESSAGES.oggOpus);
    expect(sent).toHaveLength(3);
  });

  it('can be split when no reply comes after the upload', async () => {
    const { failure } = setUp({ prepareFails, answer: always(0) });
    expect((await failure()).userMessage).toBe(FOUNDRY_SPEECH_MESSAGES.noReplyToWholeFile);
  });
});

describe('whatever ends a run', () => {
  it('a recording that can’t be converted has no copy to delete', async () => {
    const { failure, post, release } = setUp({
      prepareFails: new FoundryAudioError('unreadable', 'MF_E_UNSUPPORTED'),
    });
    const error = await failure();
    expect([error.kind, error.opts.detail]).toEqual(['validation', 'unreadable: MF_E_UNSUPPORTED']);
    expect(post).not.toHaveBeenCalled();
    expect(release).not.toHaveBeenCalled();
  });

  it('a copy that can’t be read is deleted', async () => {
    const { failure, release } = setUp({ readFails: new FoundryAudioError('engine', 'd') });
    expect((await failure()).kind).toBe('server');
    expect(release).toHaveBeenCalledOnce();
  });

  it('a reply that can’t be read ends it', async () => {
    const { failure, release } = setUp({ answer: always(200, { nothing: true }) });
    expect((await failure()).kind).toBe('bad_output');
    expect(release).toHaveBeenCalledOnce();
  });

  it('a cancel during the conversion', async () => {
    const run = setUp({ prepareFails: new FoundryAudioError('cancelled', 'cancelled') });
    run.controller.abort();
    expect((await run.failure()).kind).toBe('aborted');
    expect(run.post).not.toHaveBeenCalled();
  });

  it('a cancel during an upload, between two parts or during a wait', async () => {
    const uploading = setUp();
    uploading.post.mockImplementation(async () => {
      uploading.controller.abort();
      throw new ProviderError('aborted', 'x');
    });
    const between = setUp({
      seconds: 3 * HOUR,
      answer: (n) => (request) => {
        if (n === 1) between.controller.abort();
        return transcribed(request);
      },
    });
    const waiting = setUp({ answer: always(503) });
    waiting.pause.mockImplementation(async () => {
      waiting.controller.abort();
      throw new ProviderError('aborted', 'x');
    });
    for (const { failure, release } of [uploading, between, waiting]) {
      expect(await failure()).toMatchObject({
        kind: 'aborted',
        userMessage: 'Transcription cancelled.',
      });
      expect(release).toHaveBeenCalledOnce();
    }
    expect(between.sent).toHaveLength(2);
    expect(waiting.sent).toHaveLength(1);
  });

  it('never shows the key', async () => {
    for (const status of [400, 401, 429, 503]) {
      const { failure } = setUp({ answer: always(status, { error: { message: `bad ${KEY}` } }) });
      const error = await failure();
      expect(`${error.userMessage}\n${technicalDetails(error)}`).not.toContain(KEY);
    }
  });
});
