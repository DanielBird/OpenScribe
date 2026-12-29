import { describe, expect, it, vi } from 'vitest';
import { said } from '../../../testing/foundrySpeech';
import { ProviderError } from '../../errors';
import type { TranscriptionProgress } from '../types';
import { createFoundryProvider } from './provider';
import type { SpeechRoute } from './route';
import type { Wait } from './send';
import type { SpeechPost } from './transport';

// What both routes share. Each route has its own spec: convertedRoute.spec.ts and wholeFileRoute.spec.ts.
const connection = { resource: 'contoso', auth: { kind: 'key', key: 'test-key' } } as const;
const file = new File(['x'], 'P01 Anna.mp3');

/** A provider on a route that does as `transcribe` says. */
function setUp(transcribe: SpeechRoute['transcribe']) {
  const controller = new AbortController();
  const progress: TranscriptionProgress[] = [];
  const post = vi.fn<SpeechPost>(async (_url, _form, _headers, opts) => {
    opts.onUploadProgress?.(5, 0);
    opts.onUploadDone?.();
    return { status: 200, bodyText: 'the reply', requestId: null };
  });
  const limits = { maxFileBytes: 7, maxDurationSec: 8 };
  const pause = vi.fn<Wait>(async () => {});
  const provider = createFoundryProvider({ limits, transcribe }, { post, pause });
  const run = (resource = connection.resource as string) =>
    provider.transcribe(
      { file, languageHint: 'auto', numSpeakers: null, zeroRetention: false, keyterms: [] },
      { ...connection, resource },
      { signal: controller.signal, onProgress: (p) => progress.push(p) },
    );
  return { provider, run, controller, progress, post };
}

describe('the Foundry provider on any route', () => {
  it('has the route’s limits beside its own', () => {
    const { provider } = setUp(vi.fn<SpeechRoute['transcribe']>());
    expect(provider.limits).toMatchObject({ maxFileBytes: 7, maxDurationSec: 8, maxSpeakers: 35 });
  });

  it('makes a transcript of the route’s words', async () => {
    const { run } = setUp(async () => ({
      words: [said('Hello', 0, 0), said('there.', 1, 1)],
      durationSec: 12,
    }));
    expect(await run()).toMatchObject({
      providerTranscriptId: null,
      languageCode: 'en',
      languageProbability: null,
      audioDurationSec: 12,
      tokens: [
        { text: 'Hello', speakerId: 'speaker_0' },
        { text: ' ', kind: 'spacing' },
        { text: 'there.', speakerId: 'speaker_1' },
      ],
    });
  });

  it('sends for the route, and reports each file’s progress', async () => {
    const part = { index: 2, of: 3 };
    const { run, post, progress } = setUp(async (_file, { deliver }) => {
      const outcome = await deliver(new FormData(), 9, part);
      expect(outcome).toEqual({ ok: true, bodyText: 'the reply' });
      return { words: [], durationSec: 0 };
    });
    await run();
    expect(post).toHaveBeenCalledOnce();
    expect(progress).toEqual([
      { phase: 'uploading', loaded: 0, total: 9, part },
      { phase: 'uploading', loaded: 5, total: 9, part }, // the browser didn't know the total
      { phase: 'processing', part },
    ]);
  });

  it('remembers from one recording to the next which resources have answered', async () => {
    const lost = { status: 0, bodyText: '', requestId: null };
    const { run, post } = setUp(async (_file, { deliver }) => {
      const outcome = await deliver(new FormData(), 9);
      if (!outcome.ok) throw new ProviderError('network', 'x');
      return { words: [], durationSec: 0 };
    });
    /** How many requests a recording takes when the first gets no connection. */
    const requests = async (resource?: string) => {
      post.mockClear();
      post.mockResolvedValueOnce(lost);
      await run(resource).catch(() => {});
      return post.mock.calls.length;
    };
    expect(await requests()).toBe(1); // nothing has answered yet
    await run();
    expect(await requests()).toBe(2);
    expect(await requests('fabrikam')).toBe(1); // a changed endpoint may be a wrong one
    expect(await requests()).toBe(2);
  });

  it('passes a route’s own error on, and explains any other', async () => {
    const own = new ProviderError('validation', 'x');
    await expect(setUp(() => Promise.reject(own)).run()).rejects.toBe(own);
    await expect(setUp(() => Promise.reject(new Error('odd'))).run()).rejects.toMatchObject({
      kind: 'unknown',
      userMessage: 'Something went wrong while talking to Microsoft Foundry. Try again.',
      opts: { detail: 'odd' },
    });
  });

  it('is cancelled, whatever the route failed with', async () => {
    const { run, controller } = setUp(async () => {
      controller.abort();
      throw new ProviderError('validation', 'x');
    });
    await expect(run()).rejects.toMatchObject({
      kind: 'aborted',
      userMessage: 'Transcription cancelled.',
    });
  });
});
