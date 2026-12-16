import { describe, expect, it } from 'vitest';
import { ProviderError, technicalDetails } from '../../errors';
import type { TranscriptionInput, TranscriptionProgress } from '../types';
import {
  LOCAL_ERROR_KINDS,
  LocalSttError,
  type LocalSttBridge,
  type LocalSttResult,
} from './bridge';
import { createLocalProvider, type LocalSetup } from './provider';

const RESULT: LocalSttResult = {
  language: null,
  durationSec: 5,
  words: [
    { text: 'Um', start: 0.1, end: 0.2, confidence: 1 },
    { text: 'hello', start: 0.3, end: 0.6, confidence: 1 },
    { text: 'there.', start: 0.7, end: 1.0, confidence: 1 },
    { text: 'Hi.', start: 2.0, end: 2.3, confidence: 1 },
  ],
  speakerSegments: [
    { speaker: 0, start: 0, end: 1.2 },
    { speaker: 1, start: 1.8, end: 2.5 },
  ],
  timings: {
    decodeSec: 0.1,
    wordsSec: 1,
    speakersSec: 0.5,
    totalSec: 1.1,
    threads: 8,
    device: null,
    peakMemoryBytes: 900_000_000,
    fellBack: null,
  },
};

const input = (overrides: Partial<TranscriptionInput> = {}): TranscriptionInput => ({
  file: new File(['RIFF'], 'interview.m4a', { type: 'audio/mp4' }),
  languageHint: 'en',
  numSpeakers: null,
  zeroRetention: false,
  keyterms: [],
  ...overrides,
});

const setup = (overrides: Partial<LocalSetup> = {}): LocalSetup => ({
  device: null,
  cleanUp: true,
  ...overrides,
});

/** A bridge that reports `progress`, then gives `outcome` (a result, or an error to throw). */
function fakeBridge(
  outcome: LocalSttResult | unknown = RESULT,
  progress: TranscriptionProgress[] = [],
): LocalSttBridge & { calls: { file: File; languageHint: string; device: unknown }[] } {
  const calls: { file: File; languageHint: string; device: unknown }[] = [];
  return {
    calls,
    status: async () => ({
      state: 'ready',
      pack: { id: 'p', version: '1', languages: ['en'], maxSpeakers: 8, downloadBytes: 1 },
    }),
    async transcribe(file, options, { onProgress, signal }) {
      calls.push({ file, languageHint: options.languageHint, device: options.device });
      for (const p of progress) onProgress(p);
      if (signal.aborted) throw new LocalSttError('cancelled', 'cancelled');
      if (outcome === RESULT) return RESULT;
      throw outcome;
    },
    download: () => Promise.reject(new Error('unused')),
    removeModels: () => Promise.reject(new Error('unused')),
    devices: () => Promise.resolve([]),
  };
}

const opts = (onProgress: (p: TranscriptionProgress) => void = () => {}) => ({
  signal: new AbortController().signal,
  onProgress,
});

describe('createLocalProvider', () => {
  it('declares what it takes: no key, no glossary, no zero retention, no number of speakers', () => {
    const provider = createLocalProvider(fakeBridge());
    expect(provider).toMatchObject({
      id: 'local',
      model: 'nvidia-parakeet-nemotron-1',
      supports: { keyterms: false, zeroRetention: false, numSpeakers: false, autoDetect: false },
    });
    expect(provider.limits.maxSpeakers).toBe(8);
    expect(provider.limits.maxDurationSec).toBe(Number.POSITIVE_INFINITY);
    expect(provider.languages).toContain('de');
    expect(provider.languages).toHaveLength(25);
  });

  it('maps the engine’s result to tokens, cleaned up, with its timings', async () => {
    const run = await createLocalProvider(fakeBridge()).transcribe(input(), setup(), opts());
    expect(run.tokens.filter((t) => t.kind === 'word').map((t) => t.text)).toEqual([
      'Hello',
      'there.',
      'Hi.',
    ]);
    expect(run).toMatchObject({
      providerTranscriptId: null,
      languageCode: '',
      audioDurationSec: 5,
      timings: RESULT.timings,
    });
  });

  it('keeps the verbatim text when the clean-up is off', async () => {
    const run = await createLocalProvider(fakeBridge()).transcribe(
      input(),
      setup({ cleanUp: false }),
      opts(),
    );
    expect(run.tokens.find((t) => t.kind === 'word')?.text).toBe('Um');
  });

  it('reports preparing at once, then the engine’s progress', async () => {
    const seen: TranscriptionProgress[] = [];
    const progress: TranscriptionProgress[] = [
      { phase: 'transcribing', doneSec: 0, totalSec: 5 },
      { phase: 'transcribing', doneSec: 2.5, totalSec: 5 },
    ];
    const provider = createLocalProvider(fakeBridge(RESULT, progress));
    const done = provider.transcribe(
      input(),
      setup(),
      opts((p) => seen.push(p)),
    );
    expect(seen[0]).toEqual({ phase: 'preparing' });
    await done;
    expect(seen.slice(1)).toEqual(progress);
  });

  it('is cancelled by its signal', async () => {
    const controller = new AbortController();
    controller.abort();
    const error = await createLocalProvider(fakeBridge())
      .transcribe(input(), setup(), { signal: controller.signal, onProgress: () => {} })
      .catch((e: unknown) => e);
    expect(error).toBeInstanceOf(ProviderError);
    expect((error as ProviderError).kind).toBe('aborted');
  });

  it.each(LOCAL_ERROR_KINDS)(
    'shows its own message for %s, with the detail behind it',
    async (kind) => {
      const error = (await createLocalProvider(fakeBridge(new LocalSttError(kind, 'the detail')))
        .transcribe(input(), setup(), opts())
        .catch((e: unknown) => e)) as ProviderError;
      expect(error).toBeInstanceOf(ProviderError);
      expect(error.userMessage.length).toBeGreaterThan(10);
      expect(technicalDetails(error)).toContain(`${kind}: the detail`);
      const canTryAgain = !['auth', 'validation'].includes(error.kind);
      const shouldTryAgain = [
        'out-of-memory',
        'engine',
        'gpu',
        'busy',
        'downloading',
        'cancelled',
      ].includes(kind);
      expect(canTryAgain).toBe(shouldTryAgain);
    },
  );

  it('gives every kind a different message', async () => {
    const messages = new Set<string>();
    for (const kind of LOCAL_ERROR_KINDS) {
      const error = (await createLocalProvider(fakeBridge(new LocalSttError(kind, '')))
        .transcribe(input(), setup(), opts())
        .catch((e: unknown) => e)) as ProviderError;
      messages.add(error.userMessage);
    }
    expect(messages.size).toBe(LOCAL_ERROR_KINDS.length);
  });

  it('runs on the processor unless the setup names a card, and passes the card on (Phase 37)', async () => {
    const bridge = fakeBridge();
    const provider = createLocalProvider(bridge);
    await provider.transcribe(input(), setup(), opts());
    const card = { name: 'AMD Radeon 740M Graphics', nth: 0 };
    await provider.transcribe(input(), setup({ device: card }), opts());
    expect(bridge.calls.map((c) => c.device)).toEqual([null, card]);
  });

  it('names the card when a run on it fails, and offers the processor', async () => {
    const error = (await createLocalProvider(fakeBridge(new LocalSttError('gpu', 'vk lost')))
      .transcribe(input(), setup({ device: { name: 'AMD Radeon 740M Graphics', nth: 0 } }), opts())
      .catch((e: unknown) => e)) as ProviderError;
    expect(error.userMessage).toBe(
      'The graphics card (AMD Radeon 740M Graphics) stopped while transcribing.',
    );
    expect(error.opts.retryOn).toBe('processor');
    expect(error.retryable).toBe(true);
  });

  it('names the second of two identical cards as Run on does (audit GPU-6)', async () => {
    const error = (await createLocalProvider(fakeBridge(new LocalSttError('gpu', 'vk lost')))
      .transcribe(input(), setup({ device: { name: 'NVIDIA RTX A2000', nth: 1 } }), opts())
      .catch((e: unknown) => e)) as ProviderError;
    expect(error.userMessage).toBe(
      'The graphics card (NVIDIA RTX A2000 (2)) stopped while transcribing.',
    );
  });

  it('names Ogg Opus when it can’t read one', async () => {
    const error = (await createLocalProvider(
      fakeBridge(new LocalSttError('unreadable', '0xC00D36C4')),
    )
      .transcribe(input({ file: new File(['x'], 'voice note.opus') }), setup(), opts())
      .catch((e: unknown) => e)) as ProviderError;
    expect(error.userMessage).toContain('Ogg Opus');
    expect(error.userMessage).toContain('ElevenLabs');
  });

  it('turns anything unexpected into an engine failure, keeping no secrets', async () => {
    const error = (await createLocalProvider(fakeBridge({ weird: true }))
      .transcribe(input(), setup(), opts())
      .catch((e: unknown) => e)) as ProviderError;
    expect(error.kind).toBe('server');
    expect(technicalDetails(error)).toContain('engine:');
    expect(JSON.stringify(error)).not.toContain('test-key');
  });
});
