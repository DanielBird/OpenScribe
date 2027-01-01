import { defineStore } from 'pinia';
import { computed, onScopeDispose, ref, shallowRef, watch } from 'vue';
import { buildTranscriptDoc } from '../domain/buildTranscriptDoc';
import { buildJoinedTranscriptDoc, type TranscribedFile } from '../domain/joinTranscripts';
import { canMatchSpeakers } from '../domain/speakerMatching';
import type { SourceInfo, TranscriptDoc, TranscriptionRequestInfo } from '../domain/transcript';
import { ProviderError } from '../providers/errors';
import { getTranscriptionProvider, transcribeWith, type EngineSetup } from '../providers/index';
import type {
  PartProgress,
  TranscriptionInput,
  TranscriptionProgress,
  TranscriptionProviderId,
} from '../providers/transcription/types';
import { createFinishedFiles, type Asked } from './finishedFiles';
import { useGlossaryStore } from './glossary';
import { createLastLocalRun } from './localRun';
import { usePlaybackStore } from './playback';
import { useRecordingStore } from './recording';
import { useSettingsStore } from './settings';
import { useTranscriptStore } from './transcript';
import {
  cleanUpOf,
  onProcessor,
  setupAgain,
  setupFor,
  transcriptionMissingError,
} from './transcriptionRequest';
import { createUnloadGuard } from './unloadGuard';

export type { LocalRunRecord } from './localRun';

export type JobStatus =
  | 'idle'
  /** Microsoft Foundry in the desktop app: preparing the recording on this computer, before its upload. */
  | 'converting'
  | 'uploading'
  | 'processing'
  | 'done'
  | 'error'
  | 'cancelled';

/** Which file of several a run is at, and its name. */
export interface FileProgress extends PartProgress {
  name: string;
}

interface RunFile {
  file: File;
  source: SourceInfo;
}

/** Everything a run needs, captured when it starts, so Try again repeats the same request (signed in as
 * Settings is now). */
interface RunSnapshot {
  engine: EngineSetup;
  /** One or more, in order. */
  files: readonly RunFile[];
  /** Empty for one file. */
  sessionName: string;
  /** The same for every file. */
  request: TranscriptionRequestInfo;
  /**
   * The glossary's terms, if the engine takes none. Not in `request`: a finished file doesn't depend on them, so a change
   * to the glossary never has it transcribed again (D98).
   */
  translationTerms: readonly string[];
}

const askedBy = ({ request, engine }: RunSnapshot): Asked => ({
  ...request,
  cleanUp: cleanUpOf(engine),
});

function inputFor(file: File, request: TranscriptionRequestInfo): TranscriptionInput {
  const { languageHint, numSpeakers, zeroRetention, keyterms } = request;
  return { file, languageHint, numSpeakers, zeroRetention, keyterms: [...keyterms] };
}

/** One recording's transcript is as it always was; several are joined. */
function transcriptOf(snap: RunSnapshot, results: readonly TranscribedFile[]): TranscriptDoc {
  const [only] = results;
  const doc =
    only && results.length === 1
      ? buildTranscriptDoc(only.result, only.source, snap.request)
      : buildJoinedTranscriptDoc(snap.sessionName, results, snap.request);
  const { translationTerms } = snap;
  return translationTerms.length > 0 ? { ...doc, translationTerms: [...translationTerms] } : doc;
}

const MESSAGES = {
  noFile: 'Choose a recording on the Setup tab first.',
  noProject: 'Choose a project, or No project, on the Setup tab first.',
  unexpected: 'Something went wrong while transcribing. Try again.',
} as const;

/** Asks before the page is left or reloaded while a run, or files it has finished, would be lost. */
const unloadGuard = createUnloadGuard();

//   idle ──start──▶ uploading ──upload done──▶ processing ──200──▶ done
//                     │ cancel/error              │ cancel/error
//                     ▼                           ▼
//                   cancelled / error ──retry──▶ uploading
//
// On this computer a run is `processing` from the start. With Microsoft Foundry in the desktop app it is `converting`
// first, and a recording in parts goes from `processing` back to `uploading` for each part after the first (Phase 42,
// decision 15). The HTML file sends the recording as it is, so there a run with Foundry is as above.
//
// Several files are one run, sent one after another: each goes back to `uploading`, and `done` comes after the last. A file
// that is finished already isn't sent again (D92).
export const useJobStore = defineStore('job', () => {
  const status = ref<JobStatus>('idle');
  const progress = ref<{ loaded: number; total: number } | null>(null);
  const error = shallowRef<ProviderError | null>(null);
  const startedAt = ref<number | null>(null);
  const uploadDoneAt = ref<number | null>(null);
  /**
   * The file a run of several is at. After a failure it is the file the error is about, and `null` if it is about none. Always
   * `null` for a run with one file.
   */
  const file = shallowRef<FileProgress | null>(null);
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
  const localRun = createLastLocalRun();
  /** The engine of the current or last run, so Output can word its progress. */
  const runEngine = ref<TranscriptionProviderId | null>(null);
  /** Settings has what that engine needs, so that Try again could send something. */
  const engineIsSetUp = computed(
    () =>
      runEngine.value !== null && useSettingsStore().transcriptionMissing(runEngine.value) === null,
  );

  /** The run that Try again repeats. */
  const lastSnapshot = shallowRef<RunSnapshot | null>(null);
  const finished = createFinishedFiles();
  /** Files of the last run are finished, so running it again goes on from them. */
  const canContinue = computed(() => {
    const snap = lastSnapshot.value;
    if (!snap || snap.files.length < 2) return false;
    const asked = askedBy(snap);
    return snap.files.some((entry) => finished.find(entry.file, asked) !== null);
  });

  /** How many finished files on Setup **Run** would send again. It means something only while Run is possible. */
  const resendCount = computed(() => {
    if (!finished.waiting.value) return 0;
    const settings = useSettingsStore();
    const { setup } = setupFor(settings.transcriptionEngine, settings);
    if (!setup) return 0;
    const snap = snapshot(setup);
    // A file chosen twice is sent once.
    return finished.countOutdated(new Set(snap.files.map((entry) => entry.file)), askedBy(snap));
  });

  // A result is kept while its file is on Setup, or in the run that Output shows: Try again there still needs it, also once
  // Setup has the next recording. `flush: 'sync'`, so that the guard below is never late.
  const neededFiles = computed(() => {
    const shown = isActive.value || status.value === 'error' || status.value === 'cancelled';
    const ofRun = shown ? (lastSnapshot.value?.files ?? []) : [];
    return new Set([...useRecordingStore().recordings, ...ofRun].map((entry) => entry.file));
  });
  watch(neededFiles, finished.keepOnly, { flush: 'sync' });

  watch(
    () => isActive.value || finished.waiting.value,
    (unsaved) => {
      if (unsaved) unloadGuard.hold();
      else unloadGuard.release();
    },
    { flush: 'sync' },
  );

  /**
   * The transcript a run of several files has just made, while the user hasn't been asked yet who is who in it (D92). Output asks,
   * whenever it is opened, and calls `matchAsked`. In memory only, so not after a reload.
   */
  const askToMatch = ref<string | null>(null);
  watch(
    () => useTranscriptStore().doc?.id,
    (id) => {
      if (id !== askToMatch.value) askToMatch.value = null;
    },
    { flush: 'sync' },
  );

  function matchAsked(): void {
    askToMatch.value = null;
  }

  let controller: AbortController | null = null;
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
  }

  function snapshot(engine: EngineSetup): RunSnapshot {
    const settings = useSettingsStore();
    const recording = useRecordingStore();
    const provider = getTranscriptionProvider(engine.id);
    const terms = [...useGlossaryStore().validTerms];
    return {
      engine,
      files: recording.recordings.map(({ file, durationSec }) => ({
        file,
        source: {
          fileName: file.name,
          fileSize: file.size,
          mimeType: file.type,
          lastModified: file.lastModified,
          durationSec,
        },
      })),
      sessionName: recording.sessionName,
      // A provider that can't take an option is sent none, and the doc says none was used.
      request: {
        provider: provider.id,
        model: provider.model,
        languageHint: settings.languageHint,
        numSpeakers: recording.takesNumSpeakers ? recording.numSpeakers : null,
        zeroRetention: provider.supports.zeroRetention && settings.zeroRetention,
        keyterms: provider.supports.keyterms ? terms : [],
      },
      translationTerms: provider.supports.keyterms ? [] : terms,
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

  /** Shows file `index` as about to be sent, with nothing left of the one before it. */
  function beginFile({ files }: RunSnapshot, index: number): void {
    const { name, size } = files[index]!.file;
    status.value = 'uploading';
    file.value = files.length > 1 ? { index: index + 1, of: files.length, name } : null;
    progress.value = { loaded: 0, total: size };
    uploadDoneAt.value = null;
    elapsedSec.value = 0;
    audioProgress.value = null;
    part.value = null;
    stopTicker();
  }

  async function run(snap: RunSnapshot): Promise<void> {
    // Everything up to the first await runs synchronously: callers rely on `status` having left
    // `idle` when start() returns (the nav guard only opens Output then). If every file is finished
    // already there is no await, and `status` is `done` by then.
    lastSnapshot.value = snap;
    const ctrl = new AbortController();
    controller = ctrl;
    error.value = null;
    startedAt.value = Date.now();
    runEngine.value = snap.engine.id;

    // Cancel (or a newer run) makes this run stale: whatever it produces afterwards is ignored.
    const isCurrent = () => controller === ctrl && !ctrl.signal.aborted;
    const asked = askedBy(snap);
    const results: TranscribedFile[] = [];

    try {
      for (const [index, { file: recording, source }] of snap.files.entries()) {
        beginFile(snap, index);
        let result = finished.find(recording, asked);
        if (!result) {
          const sent = await transcribeWith(snap.engine, inputFor(recording, snap.request), {
            signal: ctrl.signal,
            onProgress: (p) => {
              // A file's last message can come after its result, when the next file is under way.
              if (isCurrent() && results.length === index) follow(p);
            },
          });
          if (!isCurrent()) return;
          localRun.record(sent);
          if (snap.files.length > 1) finished.remember(recording, asked, sent);
          result = sent;
        }
        results.push({ source, result });
      }

      // From here the results are in the transcript, or no transcript can be made of them: then Try again sends every file.
      file.value = null;
      finished.clear();
      const doc = transcriptOf(snap, results);
      const saved = useTranscriptStore().setDoc(doc);
      usePlaybackStore().attachFromRun(snap.files.map(({ file }) => file));
      askToMatch.value = canMatchSpeakers(doc) ? doc.id : null;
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
    file.value = null;
    status.value = 'error';
    return Promise.resolve();
  }

  /** Starts a run with the current settings and glossary. Does nothing while a run is active. */
  function start(): Promise<void> {
    if (isActive.value) return Promise.resolve();
    const settings = useSettingsStore();
    const { transcriptionEngine } = settings;
    if (useRecordingStore().recordings.length === 0) {
      return refuse(new ProviderError('validation', MESSAGES.noFile));
    }
    const { setup, missing } = setupFor(transcriptionEngine, settings);
    if (missing !== null) {
      // Setup asks for it first, so this is a safeguard. Try again then starts this run, not the one before it.
      lastSnapshot.value = null;
      runEngine.value = transcriptionEngine;
      return refuse(transcriptionMissingError(missing));
    }
    const glossary = useGlossaryStore();
    if (glossary.state !== 'ready') {
      // A safeguard too, as Glossary waits for it: a run never goes without its project's terms (D97).
      lastSnapshot.value = null;
      runEngine.value = transcriptionEngine;
      const message = glossary.missingRequirements[0] ?? MESSAGES.noProject;
      return refuse(new ProviderError('validation', message));
    }
    return run(snapshot(setup));
  }

  /** Aborts the request. A response that still arrives is ignored. */
  function cancel(): void {
    if (!isActive.value) return;
    controller?.abort();
    status.value = 'cancelled';
    endRun();
  }

  /**
   * Repeats the last run with the same files, options and terms, and the key or Foundry resource as it is now. It goes on
   * from the files that are finished.
   */
  function retry(): Promise<void> {
    if (isActive.value) return Promise.resolve();
    const last = lastSnapshot.value;
    if (!last) return start();
    const { setup, missing } = setupAgain(last.engine, useSettingsStore());
    if (missing !== null) return refuse(transcriptionMissingError(missing));
    return run({ ...last, engine: setup });
  }

  /**
   * Repeats the last run on this computer on the processor, after a graphics card failed (Phase 37, decision 6). The
   * saved choice stays the card: Try again repeats this run, and the next Transcribe uses Settings again.
   */
  function retryOnProcessor(): Promise<void> {
    const last = lastSnapshot.value;
    if (isActive.value || !last) return Promise.resolve();
    const engine = onProcessor(last.engine);
    return engine ? run({ ...last, engine }) : Promise.resolve();
  }

  /**
   * Clears a run that has ended (done, failed or cancelled): Output shows the transcript again, and
   * after "Clear saved data" Output can't be entered. An active run is left alone.
   */
  function dismiss(): void {
    if (isActive.value || status.value === 'idle') return;
    status.value = 'idle';
    error.value = null;
    file.value = null;
    progress.value = null;
  }

  /** Forgets the finished files (Clear saved data), but not while a run is active: it may need them. */
  function forgetFinished(): void {
    if (!isActive.value) finished.clear();
  }

  onScopeDispose(() => {
    controller?.abort();
    endRun();
    finished.clear();
    unloadGuard.release(); // its watch has ended with the scope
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
    file,
    part,
    canContinue,
    resendCount,
    askToMatch,
    matchAsked,
    forgetFinished,
    lastLocalRun: localRun.last,
    /** Forgets the last local run's timings (Clear saved data). */
    clearLastLocalRun: localRun.clear,
    start,
    cancel,
    retry,
    retryOnProcessor,
    dismiss,
  };
});
