import { defineStore } from 'pinia';
import { computed, onScopeDispose, ref, shallowRef } from 'vue';
import { buildTranscriptDoc } from '../domain/buildTranscriptDoc';
import type { SourceInfo, TranscriptionRequestInfo } from '../domain/transcript';
import { z } from '../lib/zod';
import { ProviderError } from '../providers/errors';
import { getTranscriptionProvider, transcribeWith, type EngineSetup } from '../providers/index';
import type {
  PartProgress,
  TranscriptionInput,
  TranscriptionProgress,
  TranscriptionProviderId,
  TranscriptionTimings,
} from '../providers/transcription/types';
import { readJson, removeKey, writeJson } from '../storage/local';
import { useGlossaryStore } from './glossary';
import { usePlaybackStore } from './playback';
import { useRecordingStore } from './recording';
import { useSettingsStore } from './settings';
import { useTranscriptStore } from './transcript';
import {
  onProcessor,
  setupAgain,
  setupFor,
  transcriptionMissingError,
} from './transcriptionRequest';
import { createUnloadGuard } from './unloadGuard';

export type JobStatus =
  | 'idle'
  /** Microsoft Foundry in the desktop app: preparing the recording on this computer, before its upload. */
  | 'converting'
  | 'uploading'
  | 'processing'
  | 'done'
  | 'error'
  | 'cancelled';

/** Everything a run needs, captured when it starts, so Try again repeats the same request (signed in as
 * Settings is now). */
interface RunSnapshot {
  engine: EngineSetup;
  input: TranscriptionInput;
  source: SourceInfo;
  request: TranscriptionRequestInfo;
}

const MESSAGES = {
  noFile: 'Choose a recording on the Setup tab first.',
  unexpected: 'Something went wrong while transcribing. Try again.',
} as const;

/** Asks before the page is left or reloaded while a run would be lost. */
const unloadGuard = createUnloadGuard();

/** The last run on this computer: what Settings will show (Phase 36), and how the work laptop is measured. */
export interface LocalRunRecord {
  at: string; // ISO
  audioSec: number | null;
  timings: TranscriptionTimings;
}

const LAST_LOCAL_RUN_KEY = 'lastLocalRun';

/**
 * A card in the record: `{ name, nth }`, or the name alone from before audit GPU-6, which reads as the first card with
 * that name.
 */
const savedCard = z.union([
  z.object({ name: z.string(), nth: z.number().int().nonnegative() }),
  z.string().transform((name) => ({ name, nth: 0 })),
]);

const LocalRunSchema = z.object({
  at: z.string(),
  audioSec: z.number().nullable(),
  timings: z.object({
    decodeSec: z.number(),
    wordsSec: z.number(),
    speakersSec: z.number(),
    totalSec: z.number(),
    threads: z.number().nullable(),
    // A run saved before Phase 37 has none: it ran on the processor.
    device: savedCard.nullable().catch(null),
    peakMemoryBytes: z.number().nullable(),
    // A run saved before audit GPU-3 has none: it didn't fall back, or doesn't say.
    fellBack: z.object({ device: savedCard, reason: z.string() }).nullable().catch(null),
  }),
});

function loadLastLocalRun(): LocalRunRecord | null {
  const parsed = LocalRunSchema.safeParse(readJson<unknown>('local', LAST_LOCAL_RUN_KEY, null));
  return parsed.success ? parsed.data : null;
}

//   idle ──start──▶ uploading ──upload done──▶ processing ──200──▶ done
//                     │ cancel/error              │ cancel/error
//                     ▼                           ▼
//                   cancelled / error ──retry──▶ uploading
//
// On this computer a run is `processing` from the start. With Microsoft Foundry in the desktop app it is `converting`
// first, and a recording in parts goes from `processing` back to `uploading` for each part after the first (Phase 42,
// decision 15). The HTML file sends the recording as it is, so there a run with Foundry is as above.
export const useJobStore = defineStore('job', () => {
  const status = ref<JobStatus>('idle');
  const progress = ref<{ loaded: number; total: number } | null>(null);
  const error = shallowRef<ProviderError | null>(null);
  const startedAt = ref<number | null>(null);
  const uploadDoneAt = ref<number | null>(null);
  /** The part being uploaded or processed, for a recording that goes in parts. */
  const part = shallowRef<PartProgress | null>(null);
  /** Seconds since the upload (of this part) finished; ticks once a second while processing. */
  const elapsedSec = ref(0);

  const isActive = computed(
    () =>
      status.value === 'converting' ||
      status.value === 'uploading' ||
      status.value === 'processing',
  );
  /** What this computer transcribes, or converts for Foundry: seconds of audio done, out of the total if known. */
  const audioProgress = ref<{ doneSec: number; totalSec: number | null } | null>(null);
  const lastLocalRun = shallowRef<LocalRunRecord | null>(loadLastLocalRun());
  /** The engine of the current or last run, so Output can word its progress. */
  const runEngine = ref<TranscriptionProviderId | null>(null);
  /** Settings has what that engine needs, so that Try again could send something. */
  const engineIsSetUp = computed(
    () =>
      runEngine.value !== null && useSettingsStore().transcriptionMissing(runEngine.value) === null,
  );

  let controller: AbortController | null = null;
  let lastSnapshot: RunSnapshot | null = null;
  let ticker: ReturnType<typeof setInterval> | null = null;

  function updateElapsed(): void {
    if (uploadDoneAt.value !== null) {
      elapsedSec.value = Math.max(0, Math.floor((Date.now() - uploadDoneAt.value) / 1000));
    }
  }

  function stopTicker(): void {
    if (ticker !== null) clearInterval(ticker);
    ticker = null;
  }

  /** Stops what only an active run needs. */
  function endRun(): void {
    controller = null;
    stopTicker();
    unloadGuard.release();
  }

  function snapshot(file: File, engine: EngineSetup): RunSnapshot {
    const settings = useSettingsStore();
    const recording = useRecordingStore();
    const provider = getTranscriptionProvider(engine.id);
    // A provider that can't take an option is sent none, and the doc says none was used.
    const keyterms = provider.supports.keyterms ? [...useGlossaryStore().validTerms] : [];
    const zeroRetention = provider.supports.zeroRetention && settings.zeroRetention;
    const numSpeakers = provider.supports.numSpeakers ? recording.numSpeakers : null;
    return {
      engine,
      input: {
        file,
        languageHint: settings.languageHint,
        numSpeakers,
        zeroRetention,
        keyterms,
      },
      source: {
        fileName: file.name,
        fileSize: file.size,
        mimeType: file.type,
        lastModified: file.lastModified,
        durationSec: recording.fileDurationSec,
      },
      request: {
        provider: provider.id,
        model: provider.model,
        languageHint: settings.languageHint,
        numSpeakers,
        zeroRetention,
        keyterms: [...keyterms],
      },
    };
  }

  /** Enters `processing`, or stays in it: the timer starts when this file's or part's upload is done. */
  function startProcessing(): void {
    if (status.value === 'processing') return;
    status.value = 'processing';
    uploadDoneAt.value = Date.now();
    elapsedSec.value = 0;
    stopTicker();
    ticker = setInterval(updateElapsed, 1000);
  }

  function follow(p: TranscriptionProgress): void {
    switch (p.phase) {
      case 'converting':
        status.value = 'converting';
        audioProgress.value = { doneSec: p.doneSec, totalSec: p.totalSec };
        return;
      case 'uploading':
        status.value = 'uploading';
        stopTicker();
        audioProgress.value = null;
        part.value = p.part ?? null;
        progress.value = { loaded: p.loaded, total: p.total };
        return;
      case 'processing':
        startProcessing();
        part.value = p.part ?? null;
        return;
      // Nothing is uploaded on this computer: its first event ('preparing') arrives before start() returns, so a
      // local run shows the processing state from the beginning.
      case 'preparing':
        startProcessing();
        return;
      case 'transcribing':
        startProcessing();
        audioProgress.value = { doneSec: p.doneSec, totalSec: p.totalSec };
    }
  }

  async function run(snap: RunSnapshot): Promise<void> {
    // Everything up to the first await runs synchronously: callers rely on `status` having left
    // `idle` when start() returns (the nav guard only opens Output then).
    lastSnapshot = snap;
    const ctrl = new AbortController();
    controller = ctrl;
    status.value = 'uploading';
    progress.value = { loaded: 0, total: snap.input.file.size };
    error.value = null;
    startedAt.value = Date.now();
    uploadDoneAt.value = null;
    elapsedSec.value = 0;
    audioProgress.value = null;
    part.value = null;
    runEngine.value = snap.engine.id;
    stopTicker();
    unloadGuard.hold();

    // Cancel (or a newer run) makes this run stale: whatever it produces afterwards is ignored.
    const isCurrent = () => controller === ctrl && !ctrl.signal.aborted;

    try {
      const result = await transcribeWith(snap.engine, snap.input, {
        signal: ctrl.signal,
        onProgress: (p) => {
          if (isCurrent()) follow(p);
        },
      });
      if (!isCurrent()) return;
      if (result.timings) {
        const record = {
          at: new Date().toISOString(),
          audioSec: result.audioDurationSec,
          timings: result.timings,
        };
        lastLocalRun.value = record;
        writeJson('local', LAST_LOCAL_RUN_KEY, record);
      }
      const saved = useTranscriptStore().setDoc(
        buildTranscriptDoc(result, snap.source, snap.request),
      );
      usePlaybackStore().attachFromRunFile(snap.input.file);
      status.value = 'done';
      endRun();
      await saved;
    } catch (err) {
      if (!isCurrent()) return;
      error.value =
        err instanceof ProviderError
          ? err
          : new ProviderError('unknown', MESSAGES.unexpected, {
              detail: err instanceof Error ? err.message : undefined,
            });
      status.value = 'error';
      endRun();
    }
  }

  /** Ends a run before it starts: nothing is sent. */
  function refuse(reason: ProviderError): Promise<void> {
    error.value = reason;
    status.value = 'error';
    return Promise.resolve();
  }

  /** Starts a run with the current settings and glossary. Does nothing while a run is active. */
  function start(): Promise<void> {
    if (isActive.value) return Promise.resolve();
    const settings = useSettingsStore();
    const { transcriptionEngine } = settings;
    const { file } = useRecordingStore();
    if (!file) return refuse(new ProviderError('validation', MESSAGES.noFile));
    const { setup, missing } = setupFor(transcriptionEngine, settings);
    if (missing !== null) {
      // Setup asks for it first, so this is a safeguard. Try again then starts this run, not the one before it.
      lastSnapshot = null;
      runEngine.value = transcriptionEngine;
      return refuse(transcriptionMissingError(missing));
    }
    return run(snapshot(file, setup));
  }

  /** Aborts the request. A response that still arrives is ignored. */
  function cancel(): void {
    if (!isActive.value) return;
    controller?.abort();
    status.value = 'cancelled';
    endRun();
  }

  /** Repeats the last run with the same file, options and terms, and the key or Foundry resource as it is now. */
  function retry(): Promise<void> {
    if (isActive.value) return Promise.resolve();
    if (!lastSnapshot) return start();
    const { setup, missing } = setupAgain(lastSnapshot.engine, useSettingsStore());
    if (missing !== null) return refuse(transcriptionMissingError(missing));
    return run({ ...lastSnapshot, engine: setup });
  }

  /**
   * Repeats the last run on this computer on the processor, after a graphics card failed (Phase 37, decision 6). The
   * saved choice stays the card: Try again repeats this run, and the next Transcribe uses Settings again.
   */
  function retryOnProcessor(): Promise<void> {
    if (isActive.value || !lastSnapshot) return Promise.resolve();
    const engine = onProcessor(lastSnapshot.engine);
    return engine ? run({ ...lastSnapshot, engine }) : Promise.resolve();
  }

  /**
   * Clears a run that has ended (done, failed or cancelled): Output shows the transcript again, and
   * after "Clear saved data" Output can't be entered. An active run is left alone.
   */
  function dismiss(): void {
    if (isActive.value || status.value === 'idle') return;
    status.value = 'idle';
    error.value = null;
    progress.value = null;
  }

  /** Forgets the last local run's timings (Clear saved data). */
  function clearLastLocalRun(): void {
    lastLocalRun.value = null;
    removeKey('local', LAST_LOCAL_RUN_KEY);
  }

  onScopeDispose(() => {
    controller?.abort();
    endRun();
  });

  return {
    status,
    runEngine,
    engineIsSetUp,
    progress,
    error,
    startedAt,
    uploadDoneAt,
    elapsedSec,
    isActive,
    audioProgress,
    part,
    lastLocalRun,
    clearLastLocalRun,
    start,
    cancel,
    retry,
    retryOnProcessor,
    dismiss,
  };
});
