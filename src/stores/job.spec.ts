import { flushPromises } from '@vue/test-utils';
import { createPinia, setActivePinia } from 'pinia';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import twoSpeakers from '../../fixtures/elevenlabs/two-speakers-short.json';
import foundryReply from '../../fixtures/foundry/two-speakers-de.json';
import { GLOSSARY_FILE } from '../domain/projectGlossary';
import { translateTranscript } from '../features/translation/translate';
import { ProviderError, type ProviderErrorKind } from '../providers/errors';
import { FOUNDRY_MESSAGES } from '../providers/foundry/errors';
import { setTranscriptionProviderForTests, type EngineSetups } from '../providers/index';
import type { LlmProvider } from '../providers/llm/types';
import { ELEVENLABS_LIMITS } from '../providers/transcription/elevenlabs/limits';
import { toNormalized } from '../providers/transcription/elevenlabs/mapper';
import { CONVERTED_LIMITS, FOUNDRY_SPEECH_LIMITS } from '../providers/transcription/foundry/limits';
import { createFoundryProvider } from '../providers/transcription/foundry/provider';
import { wait, type Wait } from '../providers/transcription/foundry/send';
import type { SpeechPost } from '../providers/transcription/foundry/transport';
import { wholeFileRoute } from '../providers/transcription/foundry/wholeFileRoute';
import type {
  NormalizedTranscription,
  TranscriptionInput,
  TranscriptionProgress,
  TranscriptionProvider,
  TranscriptionProviderId,
} from '../providers/transcription/types';
import { resetKeysForTests } from '../storage/secrets';
import { useGlossaryStore } from './glossary';
import { useJobStore } from './job';
import { useNavStore } from './nav';
import { usePlaybackStore } from './playback';
import { folderMocks, recentEntry, resetFolderMocks } from '../testing/folderMocks';
import { setUpFoundry } from '../testing/foundry';
import { TEST_PACK } from '../testing/localBridge';
import { memoryFolder } from '../testing/memoryFolder';
import { glossaryFileText, projectFiles } from '../testing/projectSeed';
import { probedRecording } from '../testing/recording';
import { useProjectStore } from './project';
import { useProjectChoiceStore } from './projectChoice';
import { useRecordingStore } from './recording';
import { useSettingsStore } from './settings';
import { useSpeechPackStore } from './speechPack';
import { useTranscriptStore } from './transcript';

vi.mock('../storage/idb', () => ({
  saveLastTranscript: vi.fn(() => Promise.resolve(true)),
  loadLastTranscript: vi.fn(() => Promise.resolve(null)),
  clearLastTranscript: vi.fn(() => Promise.resolve()),
}));

// No folders, and so no projects, unless a spec turns them on.
vi.mock('../storage/folder', async (importOriginal) =>
  (await import('../testing/folderMocks')).mockFolderModule(await importOriginal()),
);

interface Call<E extends TranscriptionProviderId> {
  input: TranscriptionInput;
  setup: EngineSetups[E];
  signal: AbortSignal;
  onProgress: (p: TranscriptionProgress) => void;
  resolve: (r: NormalizedTranscription) => void;
  reject: (e: unknown) => void;
}

/** A provider whose every transcribe() call waits until the test settles it. */
function fakeProvider<E extends TranscriptionProviderId>(
  id: E,
  overrides: Partial<TranscriptionProvider<EngineSetups[E]>> = {},
) {
  const calls: Call<E>[] = [];
  const provider: TranscriptionProvider<EngineSetups[E]> = {
    id,
    model: 'scribe_v2',
    supports: { keyterms: true, zeroRetention: true, numSpeakers: true, autoDetect: true },
    limits: ELEVENLABS_LIMITS,
    languages: ['de', 'en', 'fr'],
    transcribe: (input, setup, { signal, onProgress }) =>
      new Promise((resolve, reject) => {
        calls.push({ input, setup, signal, onProgress, resolve, reject });
      }),
    ...overrides,
  };
  return { provider, calls };
}

const RESULT = toNormalized(twoSpeakers);
const FILE = new File(['0123456789'], 'interview.wav', { type: 'audio/wav', lastModified: 1000 });

function makeReady() {
  const settings = useSettingsStore();
  settings.elevenLabsKey = 'test-key';
  useRecordingStore().setRecordings([probedRecording(FILE, 17.5)], '');
  settings.languageHint = 'de';
  useRecordingStore().numSpeakers = 2;
  settings.zeroRetention = true;
  useGlossaryStore().addFromText('Oticon\nFoo [bar]'); // the second term is invalid and not sent
  return settings;
}

const beforeUnloadPrevented = () => {
  const event = new Event('beforeunload', { cancelable: true });
  window.dispatchEvent(event);
  return event.defaultPrevented;
};

describe('job store', () => {
  let fake: ReturnType<typeof fakeProvider<'elevenlabs'>>;

  beforeEach(() => {
    localStorage.clear();
    sessionStorage.clear();
    resetKeysForTests();
    resetFolderMocks();
    folderMocks.supported = false;
    setActivePinia(createPinia());
    fake = fakeProvider('elevenlabs');
    setTranscriptionProviderForTests(fake.provider);
  });

  afterEach(() => {
    useJobStore().$dispose();
    setTranscriptionProviderForTests(null);
    vi.useRealTimers();
  });

  const call = (i = 0) => fake.calls[i]!;

  describe('start', () => {
    it('leaves idle synchronously, so Output can be entered straight away', () => {
      makeReady();
      const job = useJobStore();
      void job.start();
      expect(job.status).toBe('uploading');
      expect(job.isActive).toBe(true);
      expect(job.progress).toEqual({ loaded: 0, total: FILE.size });
      expect(useNavStore().goTo('output')).toBe(true);
    });

    it('sends the settings and only the valid glossary terms', () => {
      makeReady();
      void useJobStore().start();
      expect(fake.calls).toHaveLength(1);
      expect(call().input).toEqual({
        file: FILE,
        languageHint: 'de',
        numSpeakers: 2,
        zeroRetention: true,
        keyterms: ['Oticon'],
      });
      expect(call().setup).toEqual({ apiKey: 'test-key' });
    });

    it('builds the transcript with the source and request info, and saves it', async () => {
      makeReady();
      const job = useJobStore();
      const done = job.start();
      call().resolve(RESULT);
      await done;

      expect(job.status).toBe('done');
      expect(job.isActive).toBe(false);
      const doc = useTranscriptStore().doc!;
      expect(doc.source).toEqual({
        fileName: 'interview.wav',
        fileSize: FILE.size,
        mimeType: 'audio/wav',
        lastModified: 1000,
        durationSec: 17.5,
      });
      expect(doc.request).toEqual({
        provider: 'elevenlabs',
        model: 'scribe_v2',
        languageHint: 'de',
        numSpeakers: 2,
        zeroRetention: true,
        keyterms: ['Oticon'],
      });
      expect(doc.speakers).toHaveLength(2);
      expect(doc.turns).toHaveLength(5);
      expect(doc.result.languageCode).toBe('de');
    });

    it("attaches the run's file for playback", async () => {
      const createUrl = vi.spyOn(URL, 'createObjectURL').mockReturnValue('blob:run');
      makeReady();
      const done = useJobStore().start();
      call().resolve(RESULT);
      await done;

      const playback = usePlaybackStore();
      expect(createUrl).toHaveBeenCalledExactlyOnceWith(FILE);
      expect(playback.audioUrl).toBe('blob:run');
      expect(playback.sourceMatch).toBe('same-run');
      createUrl.mockRestore();
    });

    it('attaches nothing when the run fails', async () => {
      const createUrl = vi.spyOn(URL, 'createObjectURL').mockReturnValue('blob:run');
      makeReady();
      const done = useJobStore().start();
      call().reject(new ProviderError('network', 'offline'));
      await done;

      expect(createUrl).not.toHaveBeenCalled();
      expect(usePlaybackStore().audioUrl).toBeNull();
      createUrl.mockRestore();
    });

    it('does nothing while a run is active', () => {
      makeReady();
      const job = useJobStore();
      void job.start();
      void job.start();
      void job.retry();
      expect(fake.calls).toHaveLength(1);
    });

    it('sends nothing without a key, and forgets the run before, so Try again can’t repeat that', async () => {
      const settings = makeReady();
      const job = useJobStore();
      const first = job.start();
      call(0).reject(new ProviderError('server', 'oops'));
      await first;
      settings.elevenLabsKey = ' ';
      await job.start();
      expect(job.status).toBe('error');
      expect(job.error?.userMessage).toBe('Add your ElevenLabs API key in Settings.');
      expect(fake.calls).toHaveLength(1);
      settings.elevenLabsKey = 'test-key';
      settings.languageHint = 'fr';
      void job.retry();
      expect(call(1).input.languageHint).toBe('fr');
    });

    it('fails clearly without a file', () => {
      const job = useJobStore();
      void job.start();
      expect(job.status).toBe('error');
      expect(job.error?.kind).toBe('validation');
      expect(fake.calls).toHaveLength(0);
    });
  });

  describe('progress and the elapsed timer', () => {
    it('reports upload progress, then ticks once a second while processing', async () => {
      vi.useFakeTimers({ now: 0 });
      makeReady();
      const job = useJobStore();
      const done = job.start();

      call().onProgress({ phase: 'uploading', loaded: 4, total: 10 });
      expect(job.progress).toEqual({ loaded: 4, total: 10 });
      expect(job.startedAt).toBe(0);

      vi.advanceTimersByTime(2000);
      call().onProgress({ phase: 'processing' });
      expect(job.status).toBe('processing');
      expect(job.uploadDoneAt).toBe(2000);
      expect(job.elapsedSec).toBe(0);

      vi.advanceTimersByTime(3000);
      expect(job.elapsedSec).toBe(3);

      call().resolve(RESULT);
      await done;
      vi.advanceTimersByTime(5000);
      expect(job.elapsedSec).toBe(3); // the ticker stopped
      expect(vi.getTimerCount()).toBe(0);
    });
  });

  describe('errors', () => {
    const KINDS: ProviderErrorKind[] = [
      'auth',
      'quota',
      'validation',
      'rate_limit',
      'server',
      'network',
      'refused',
      'bad_output',
      'unknown',
    ];

    it.each(KINDS)('keeps a %s error as it is', async (kind) => {
      makeReady();
      const job = useJobStore();
      const done = job.start();
      const err = new ProviderError(kind, `message for ${kind}`);
      call().reject(err);
      await done;
      expect(job.status).toBe('error');
      expect(job.error).toBe(err);
      expect(useTranscriptStore().doc).toBeNull();
    });

    it('turns anything else into an unknown error', async () => {
      makeReady();
      const job = useJobStore();
      const done = job.start();
      call().reject(new TypeError('boom'));
      await done;
      expect(job.status).toBe('error');
      expect(job.error).toBeInstanceOf(ProviderError);
      expect(job.error?.kind).toBe('unknown');
      expect(job.error?.userMessage).toBe('Something went wrong while transcribing. Try again.');
    });

    it('turns a response the app cannot use into an unknown error', async () => {
      makeReady();
      const job = useJobStore();
      const done = job.start();
      call().resolve({ ...RESULT, tokens: null } as unknown as NormalizedTranscription);
      await done;
      expect(job.status).toBe('error');
      expect(job.error?.kind).toBe('unknown');
    });
  });

  describe('cancel', () => {
    it.each(['uploading', 'processing'] as const)(
      'aborts while %s and ignores a late response',
      async (phase) => {
        makeReady();
        const job = useJobStore();
        const done = job.start();
        if (phase === 'processing') call().onProgress({ phase: 'processing' });
        expect(job.status).toBe(phase);

        job.cancel();
        expect(job.status).toBe('cancelled');
        expect(call().signal.aborted).toBe(true);

        call().onProgress({ phase: 'uploading', loaded: 9, total: 10 });
        call().resolve(RESULT);
        await done;
        expect(job.status).toBe('cancelled');
        expect(job.progress?.loaded).not.toBe(9);
        expect(useTranscriptStore().doc).toBeNull();
      },
    );

    it('ignores a late error', async () => {
      makeReady();
      const job = useJobStore();
      const done = job.start();
      job.cancel();
      call().reject(new ProviderError('aborted', 'Transcription cancelled.'));
      await done;
      expect(job.status).toBe('cancelled');
      expect(job.error).toBeNull();
    });

    it('does nothing when no run is active', () => {
      const job = useJobStore();
      job.cancel();
      expect(job.status).toBe('idle');
    });
  });

  describe('retry', () => {
    it('repeats the same request with the current key, even after the settings changed', async () => {
      const settings = makeReady();
      const job = useJobStore();
      const first = job.start();
      call(0).reject(new ProviderError('quota', 'no credits'));
      await first;

      settings.elevenLabsKey = 'other-key';
      settings.languageHint = 'fr';
      useGlossaryStore().clear();

      const second = job.retry();
      expect(job.status).toBe('uploading');
      expect(job.error).toBeNull();
      expect(call(1).input).toEqual(call(0).input);
      expect(call(1).setup).toEqual({ apiKey: 'other-key' });
      call(1).resolve(RESULT);
      await second;
      expect(job.status).toBe('done');
      expect(useTranscriptStore().doc?.request.languageHint).toBe('de');
    });

    it('starts again after a cancel, with the current key', () => {
      const settings = makeReady();
      const job = useJobStore();
      void job.start();
      job.cancel();
      settings.elevenLabsKey = 'other-key';
      void job.retry();
      expect(job.status).toBe('uploading');
      expect(fake.calls).toHaveLength(2);
      expect(call(1).signal.aborted).toBe(false);
      expect(call(1).setup.apiKey).toBe('other-key');
    });

    it('fails with a validation error and sends nothing when the key was removed', async () => {
      const settings = makeReady();
      const job = useJobStore();
      const first = job.start();
      call(0).reject(new ProviderError('rate_limit', 'busy'));
      await first;

      settings.elevenLabsKey = '  ';
      await job.retry();
      expect(job.status).toBe('error');
      expect(job.error?.kind).toBe('validation');
      expect(job.error?.userMessage).toBe('Add your ElevenLabs API key in Settings.');
      expect(fake.calls).toHaveLength(1);
      expect(beforeUnloadPrevented()).toBe(false);
    });

    it('starts a new run when there was none', () => {
      makeReady();
      const job = useJobStore();
      void job.retry();
      expect(fake.calls).toHaveLength(1);
    });
  });

  describe("with a project's glossary (D97)", () => {
    beforeEach(async () => {
      const folder = memoryFolder('first', {
        ...projectFiles([], { id: 'first', name: 'Project first' }),
        [GLOSSARY_FILE]: glossaryFileText(['Oticon']),
      });
      folderMocks.supported = true;
      folderMocks.recent = [recentEntry(folder, 'first', 'Project first')];
      setActivePinia(createPinia());
      await useProjectStore().init();
      makeReady();
      useProjectChoiceStore().choose('first');
    });

    afterEach(() => useProjectStore().$dispose());

    async function openProject() {
      await useProjectChoiceStore().open();
      await vi.waitFor(() => expect(useGlossaryStore().state).toBe('ready'));
    }

    it('sends nothing while the project isn’t open, and Try again then starts afresh', async () => {
      await openProject();
      const job = useJobStore();
      const first = job.start();
      call(0).reject(new ProviderError('server', 'oops'));
      await first;

      useProjectStore().status = 'reconnect';
      await job.start();
      expect(job.status).toBe('error');
      expect(job.error?.kind).toBe('validation');
      expect(job.error?.userMessage).toBe('Open “Project first” to use its glossary.');
      expect(fake.calls).toHaveLength(1);

      await openProject();
      useSettingsStore().languageHint = 'fr';
      void job.retry();
      expect(call(1).input).toMatchObject({ languageHint: 'fr', keyterms: ['Oticon'] });
    });

    it('sends nothing while no project is chosen, rather than the terms for none', async () => {
      useProjectChoiceStore().choose(null);
      const job = useJobStore();
      await job.start();
      expect(job.error?.userMessage).toBe(
        'Choose a project, or No project, on the Setup tab first.',
      );
      expect(fake.calls).toHaveLength(0);
    });

    it('waits for the project on this computer too, as its terms are saved (D98)', async () => {
      const local = fakeProvider('local', {
        supports: { keyterms: false, zeroRetention: false, numSpeakers: false, autoDetect: false },
      });
      setTranscriptionProviderForTests(local.provider, 'local');
      vi.stubGlobal('__DESKTOP__', true);
      try {
        useSpeechPackStore().status = { state: 'ready', pack: TEST_PACK };
        useSettingsStore().setTranscriptionEngine('local');
        const job = useJobStore();
        await job.start();
        expect(job.error?.userMessage).toBe('Open “Project first” to use its glossary.');
        expect(local.calls).toHaveLength(0);
      } finally {
        setTranscriptionProviderForTests(null, 'local');
        vi.unstubAllGlobals();
      }
    });

    it('repeats a failed run with its own terms after the project was closed', async () => {
      await openProject();
      const job = useJobStore();
      const first = job.start();
      call(0).reject(new ProviderError('server', 'oops'));
      await first;
      useProjectStore().status = 'reconnect';
      expect(useGlossaryStore().state).toBe('closed');
      void job.retry();
      expect(call(1).input).toEqual(call(0).input);
      expect(call(1).input.keyterms).toEqual(['Oticon']);
    });
  });

  describe('leave-page confirmation', () => {
    it('is on while uploading and processing, and off once done', async () => {
      makeReady();
      const job = useJobStore();
      expect(beforeUnloadPrevented()).toBe(false);
      const done = job.start();
      expect(beforeUnloadPrevented()).toBe(true);
      call().onProgress({ phase: 'processing' });
      expect(beforeUnloadPrevented()).toBe(true);
      call().resolve(RESULT);
      await done;
      expect(beforeUnloadPrevented()).toBe(false);
    });

    it('is off after an error or a cancel', async () => {
      makeReady();
      const job = useJobStore();
      const first = job.start();
      call(0).reject(new ProviderError('server', 'oops'));
      await first;
      expect(beforeUnloadPrevented()).toBe(false);

      void job.retry();
      expect(beforeUnloadPrevented()).toBe(true);
      job.cancel();
      expect(beforeUnloadPrevented()).toBe(false);
    });
  });

  describe('several recordings (Phase 48)', () => {
    const part = (n: number) =>
      new File(['x'.repeat(n)], `part${n}.mp3`, { type: 'audio/mpeg', lastModified: n });
    const [A, B, C] = [part(1), part(2), part(3)];
    const offline = () => new ProviderError('network', 'offline');

    const choose = (...files: File[]) =>
      useRecordingStore().setRecordings(
        files.map((file) => probedRecording(file, 20)),
        'P01 Anna',
      );
    function makeSeveral(...files: File[]) {
      const settings = makeReady();
      choose(...files);
      return settings;
    }
    const sent = () => fake.calls.map(({ input }) => input.file.name);
    const last = () => fake.calls.at(-1)!;
    async function answer(result = RESULT) {
      last().resolve(result);
      await flushPromises();
    }
    async function fail(error: unknown = offline()) {
      last().reject(error);
      await flushPromises();
    }
    /** A run of all three in which part1 is finished and part2 failed. */
    async function secondFails() {
      const settings = makeSeveral(A, B, C);
      const job = useJobStore();
      void job.start();
      await answer();
      await fail();
      expect(job.status).toBe('error');
      return { settings, job };
    }

    it('sends one at a time, in order, with the same options and no number of speakers', async () => {
      makeSeveral(C, A, B);
      useRecordingStore().numSpeakers = Number.NaN; // typed for one recording, and invalid
      const job = useJobStore();
      const done = job.start();
      expect(sent()).toEqual(['part3.mp3']);
      await answer();
      expect(sent()).toEqual(['part3.mp3', 'part1.mp3']);
      expect(job.isActive).toBe(true);
      expect(useTranscriptStore().doc).toBeNull();
      await answer();
      await answer();
      await done;
      expect(sent()).toEqual(['part3.mp3', 'part1.mp3', 'part2.mp3']);
      for (const { input } of fake.calls) {
        expect(input).toEqual({
          file: input.file,
          languageHint: 'de',
          numSpeakers: null,
          zeroRetention: true,
          keyterms: ['Oticon'],
        });
      }

      expect([job.status, job.file]).toEqual(['done', null]);
      const doc = useTranscriptStore().doc!;
      expect(doc.source.fileName).toBe('P01 Anna');
      expect(doc.source.files?.map((f) => f.fileName)).toEqual([
        'part3.mp3',
        'part1.mp3',
        'part2.mp3',
      ]);
      expect(doc.request.numSpeakers).toBeNull();
      expect(doc.turns).toHaveLength(15);
    });

    it('starts each file afresh, and ignores a late message from the one before', async () => {
      vi.useFakeTimers({ now: 0 });
      makeSeveral(A, B);
      const job = useJobStore();
      void job.start();
      expect(job.file).toEqual({ index: 1, of: 2, name: 'part1.mp3' });
      call().onProgress({ phase: 'converting', doneSec: 1, totalSec: 2 });
      call().onProgress({ phase: 'processing', part: { index: 2, of: 2 } });
      vi.advanceTimersByTime(3000);
      expect([job.status, job.elapsedSec]).toEqual(['processing', 3]);
      call().resolve(RESULT);
      await vi.advanceTimersByTimeAsync(0);

      expect(job.file).toEqual({ index: 2, of: 2, name: 'part2.mp3' });
      const afresh = () => {
        expect(job.status).toBe('uploading');
        expect(job.progress).toEqual({ loaded: 0, total: B.size });
        expect([job.part, job.audioProgress, job.uploadDoneAt]).toEqual([null, null, null]);
        expect(job.elapsedSec).toBe(0);
        expect(vi.getTimerCount()).toBe(0);
      };
      afresh();
      call().onProgress({ phase: 'transcribing', doneSec: 9, totalSec: 9 });
      afresh();
      vi.advanceTimersByTime(1000);
      call(1).onProgress({ phase: 'processing' });
      vi.advanceTimersByTime(2000);
      expect([job.status, job.elapsedSec]).toEqual(['processing', 2]);
    });

    it('goes on from the file that failed, and says which it was', async () => {
      const { job } = await secondFails();
      expect(job.file).toEqual({ index: 2, of: 3, name: 'part2.mp3' });
      expect(job.canContinue).toBe(true);
      expect(useTranscriptStore().doc).toBeNull();

      void job.retry();
      expect(job.file?.index).toBe(2);
      await answer();
      await answer();
      expect(sent()).toEqual(['part1.mp3', 'part2.mp3', 'part2.mp3', 'part3.mp3']);
      expect(job.status).toBe('done');
      expect(useTranscriptStore().doc?.source.files).toHaveLength(3);
      expect(job.canContinue).toBe(false);

      // The results went with the transcript, so a new run sends everything.
      void job.start();
      expect(sent().at(-1)).toBe('part1.mp3');
    });

    it('sends only what is missing once the file is removed on Setup, or the order changed', async () => {
      const { job } = await secondFails();
      choose(C, A);
      void job.start();
      expect(sent().slice(2)).toEqual(['part3.mp3']);
      expect(job.file).toEqual({ index: 1, of: 2, name: 'part3.mp3' });
      await answer();
      expect(job.status).toBe('done');
      const names = useTranscriptStore().doc?.source.files?.map((f) => f.fileName);
      expect(names).toEqual(['part3.mp3', 'part1.mp3']);
    });

    it('sends every file again with another language', async () => {
      const { settings, job } = await secondFails();
      settings.languageHint = 'fr';
      void job.start();
      expect(last().input).toMatchObject({ file: A, languageHint: 'fr' });
      expect(job.canContinue).toBe(false); // what is finished was asked for in German
      job.cancel();
      expect(job.canContinue).toBe(false);
    });

    it('counts the finished files that Run would send again, whatever changed', async () => {
      const { settings, job } = await secondFails();
      const glossary = useGlossaryStore();
      const oticon = () => glossary.terms.find(({ text }) => text.startsWith('Oticon'))!.id;
      expect(job.resendCount).toBe(0);

      glossary.addFromText('Demant');
      expect(job.resendCount).toBe(1);
      glossary.removeTerm(glossary.terms.find(({ text }) => text === 'Demant')!.id);
      expect(job.resendCount).toBe(0);
      glossary.updateTerm(oticon(), 'Oticon A/S');
      expect(job.resendCount).toBe(1);
      glossary.updateTerm(oticon(), 'Oticon');
      expect(job.resendCount).toBe(0);
      settings.languageHint = 'fr';
      expect(job.resendCount).toBe(1);
      settings.languageHint = 'de';
      glossary.removeTerm(oticon());
      expect(job.resendCount).toBe(1);

      choose(A, A, B);
      expect(job.resendCount).toBe(1); // the same file twice is sent once
      choose(B, C);
      expect(job.resendCount).toBe(0);
    });

    it('is done when start() returns if every file is finished', async () => {
      const { job } = await secondFails();
      void job.retry();
      await answer();
      await fail(); // part3
      const before = fake.calls.length;
      choose(A, B);
      void job.start();
      expect(job.status).toBe('done');
      expect(job.askToMatch).toBe(useTranscriptStore().doc!.id);
      expect(useNavStore().goTo('output')).toBe(true);
      expect(fake.calls).toHaveLength(before);
      expect(useTranscriptStore().doc?.source.files).toHaveLength(2);
      await flushPromises();
    });

    it('makes an ordinary transcript of a finished file that is left alone', async () => {
      const { job } = await secondFails();
      choose(A);
      useRecordingStore().numSpeakers = null;
      void job.start();
      expect(job.status).toBe('done');
      expect(sent()).toEqual(['part1.mp3', 'part2.mp3']);
      const { source } = useTranscriptStore().doc!;
      expect([source.fileName, source.files]).toEqual(['part1.mp3', undefined]);
      await flushPromises();
    });

    it('sends a file that is left alone again if a number of speakers is typed', async () => {
      const { job } = await secondFails();
      choose(A);
      expect(useRecordingStore().numSpeakers).toBe(2);
      void job.start();
      expect(last().input).toMatchObject({ file: A, numSpeakers: 2 });
      // What was finished for the session still waits while the file is on Setup, but this run can't go on from it.
      await fail();
      expect(job.file).toBeNull();
      expect(job.canContinue).toBe(false);
      expect(beforeUnloadPrevented()).toBe(true);
      void job.retry();
      await answer();
      expect(job.status).toBe('done');
      expect(beforeUnloadPrevented()).toBe(false);
    });

    it('sends the same file chosen twice once', async () => {
      makeSeveral(A, A);
      const job = useJobStore();
      void job.start();
      await answer();
      expect(sent()).toEqual(['part1.mp3']);
      expect(job.status).toBe('done');
      expect(useTranscriptStore().doc?.source.files).toHaveLength(2);
      expect(useTranscriptStore().doc?.turns).toHaveLength(10);
    });

    it('sends every file again if no transcript can be made of the results', async () => {
      makeSeveral(A, B);
      const job = useJobStore();
      void job.start();
      await answer({ ...RESULT, tokens: null } as unknown as NormalizedTranscription);
      await answer();
      expect(job.status).toBe('error');
      expect(job.error?.kind).toBe('unknown');
      expect([job.file, job.canContinue]).toEqual([null, false]);
      expect(beforeUnloadPrevented()).toBe(false);
      void job.retry();
      expect(sent()).toEqual(['part1.mp3', 'part2.mp3', 'part1.mp3']);
    });

    it('sends nothing more after a cancel between two files', async () => {
      makeSeveral(A, B);
      const job = useJobStore();
      void job.start();
      call().resolve(RESULT);
      job.cancel(); // before the run has seen the result
      await flushPromises();
      expect(job.status).toBe('cancelled');
      expect(sent()).toEqual(['part1.mp3']);
    });

    it('ignores the old run when a new one starts between two files', async () => {
      makeSeveral(A, B);
      const job = useJobStore();
      void job.start();
      call().resolve({ ...RESULT, providerTranscriptId: 'stale' });
      job.cancel();
      choose(C, B);
      void job.start();
      await flushPromises();
      expect(sent()).toEqual(['part1.mp3', 'part3.mp3']);
      expect(job.file).toEqual({ index: 1, of: 2, name: 'part3.mp3' });
      await answer();
      await answer();
      const ids = useTranscriptStore().doc?.source.files?.map((f) => f.providerTranscriptId);
      expect(ids).toEqual([RESULT.providerTranscriptId, RESULT.providerTranscriptId]);
    });

    it('keeps what is finished on a cancel', async () => {
      makeSeveral(A, B);
      const job = useJobStore();
      void job.start();
      expect(job.canContinue).toBe(false);
      await answer();
      job.cancel();
      expect(call(1).signal.aborted).toBe(true);
      expect(job.canContinue).toBe(true);
      expect(beforeUnloadPrevented()).toBe(true);
      void job.retry();
      expect(sent()).toEqual(['part1.mp3', 'part2.mp3', 'part2.mp3']);
    });

    it('goes on after a missing key is back', async () => {
      const { settings, job } = await secondFails();
      settings.elevenLabsKey = '';
      await job.retry();
      expect(job.error?.userMessage).toBe('Add your ElevenLabs API key in Settings.');
      expect([job.file, job.canContinue]).toEqual([null, true]);
      expect(beforeUnloadPrevented()).toBe(true);
      settings.elevenLabsKey = 'other-key';
      void job.retry();
      expect(sent().slice(2)).toEqual(['part2.mp3']);
      expect(last().setup.apiKey).toBe('other-key');
    });

    it('still goes on after Setup got the next recording during the run', async () => {
      makeSeveral(A, B);
      const job = useJobStore();
      void job.start();
      await answer();
      choose(C);
      await fail();
      void job.retry();
      await fail();
      void job.retry();
      expect(sent()).toEqual(['part1.mp3', 'part2.mp3', 'part2.mp3', 'part2.mp3']);
      await answer();
      expect(useTranscriptStore().doc?.source.fileName).toBe('P01 Anna');
    });

    it('forgets what neither Setup nor Output’s run needs any more', async () => {
      const { job } = await secondFails();
      choose(C);
      expect(beforeUnloadPrevented()).toBe(true); // Output still offers Try again
      void job.start(); // another recording, alone
      await fail();
      expect(beforeUnloadPrevented()).toBe(false);
      expect(job.canContinue).toBe(false);
      choose(A, C);
      void job.start();
      expect(sent().at(-1)).toBe('part1.mp3');
    });

    it('asks before the page is left until the files are dismissed and gone from Setup', async () => {
      const { job } = await secondFails();
      job.dismiss();
      expect([job.status, job.file]).toEqual(['idle', null]);
      expect(beforeUnloadPrevented()).toBe(true);
      useRecordingStore().clear();
      expect(beforeUnloadPrevented()).toBe(false);
    });

    it('stops asking when the store ends, or the files are forgotten', async () => {
      const { job } = await secondFails();
      job.forgetFinished();
      expect(beforeUnloadPrevented()).toBe(false);
      void job.retry();
      job.forgetFinished(); // nothing finished yet
      await answer();
      job.forgetFinished(); // the run needs it
      job.cancel();
      expect(job.canContinue).toBe(true);
      job.$dispose();
      expect(beforeUnloadPrevented()).toBe(false);
    });

    it('asks who is who once, in the transcript it made (decision 23)', async () => {
      makeSeveral(A, B);
      const job = useJobStore();
      void job.start();
      await answer();
      expect(job.askToMatch).toBeNull();
      await answer();
      const { doc } = useTranscriptStore();
      expect(job.askToMatch).toBe(doc!.id);

      // A later run that comes to nothing leaves the question; so does an edit.
      choose(C, A);
      void job.start();
      job.cancel();
      job.dismiss();
      useTranscriptStore().renameSpeaker(doc!.speakers[0]!.id, 'Anna');
      expect(job.askToMatch).toBe(doc!.id);
      job.matchAsked();
      expect(job.askToMatch).toBeNull();
    });

    it('does not ask with speech in one file only, for one file, or once the transcript is gone', async () => {
      makeSeveral(A, B);
      const job = useJobStore();
      void job.start();
      await answer();
      await answer({ ...RESULT, tokens: [] });
      expect([job.status, job.askToMatch]).toEqual(['done', null]);

      choose(A);
      void job.start();
      await answer();
      expect([job.status, job.askToMatch]).toEqual(['done', null]);

      choose(A, B);
      void job.start();
      await answer();
      await answer();
      expect(job.askToMatch).not.toBeNull();
      await useTranscriptStore().clear();
      expect(job.askToMatch).toBeNull();
    });

    it('attaches its files in order, and drops the audio of the transcript before', async () => {
      const createUrl = vi.spyOn(URL, 'createObjectURL').mockReturnValue('blob:run');
      makeReady();
      const job = useJobStore();
      void job.start();
      await answer();
      expect(usePlaybackStore().audioUrl).toBe('blob:run');
      choose(A, B);
      void job.start();
      await answer();
      await answer();
      expect(job.status).toBe('done');
      const playback = usePlaybackStore();
      expect([...playback.attachedFiles]).toEqual([0, 1]);
      expect(playback.sourceMatch).toBe('same-run');
      expect(createUrl).toHaveBeenCalledTimes(2); // one for each run: only the file in the player has one
      expect(createUrl).toHaveBeenLastCalledWith(A);
      createUrl.mockRestore();
    });
  });

  describe('dismiss', () => {
    it('clears a run that has ended, and leaves an active one alone', async () => {
      makeReady();
      const job = useJobStore();
      const done = job.start();
      job.dismiss();
      expect(job.status).toBe('uploading');

      job.cancel();
      call(0).reject(new ProviderError('aborted', 'Transcription cancelled.'));
      job.dismiss();
      expect(job.status).toBe('idle');
      expect(job.progress).toBeNull();

      const again = job.start();
      call(1).reject(new ProviderError('server', 'oops'));
      await Promise.all([done, again]);
      job.dismiss();
      expect(job.status).toBe('idle');
      expect(job.error).toBeNull();
    });

    it('clears a finished run', async () => {
      makeReady();
      const job = useJobStore();
      const done = job.start();
      call(0).resolve(RESULT);
      await done;
      expect(job.status).toBe('done');
      job.dismiss();
      expect(job.status).toBe('idle');
    });
  });

  describe('on this computer (a provider that needs no key)', () => {
    const TIMINGS = {
      decodeSec: 0.5,
      wordsSec: 10,
      speakersSec: 8,
      totalSec: 10.2,
      threads: 8,
      device: null,
      peakMemoryBytes: 950_000_000,
      fellBack: null,
    };
    let local: ReturnType<typeof fakeProvider<'local'>>;

    beforeEach(() => {
      local = fakeProvider('local', {
        model: 'nvidia-parakeet-nemotron-1',
        supports: { keyterms: false, zeroRetention: false, numSpeakers: false, autoDetect: false },
      });
      setTranscriptionProviderForTests(local.provider, 'local');
      vi.stubGlobal('__DESKTOP__', true);
    });

    afterEach(() => {
      setTranscriptionProviderForTests(null, 'local');
      vi.unstubAllGlobals();
    });

    function makeLocalReady() {
      const settings = makeReady();
      settings.elevenLabsKey = '';
      useSpeechPackStore().status = { state: 'ready', pack: TEST_PACK };
      settings.setTranscriptionEngine('local');
      return settings;
    }

    it('runs without a key and sends none of ElevenLabs’ options', () => {
      makeLocalReady();
      void useJobStore().start();
      expect(fake.calls).toHaveLength(0);
      expect(local.calls[0]!.input).toMatchObject({
        keyterms: [],
        zeroRetention: false,
        numSpeakers: null,
        languageHint: 'de',
      });
      expect(local.calls[0]!.setup).toEqual({ device: null, cleanUp: true });
    });

    describe('on a graphics card (Phase 37)', () => {
      const CARD = { name: 'AMD Radeon 740M Graphics', nth: 0 };
      const gpuFailure = () =>
        new ProviderError('server', 'The graphics card stopped while transcribing.', {
          retryOn: 'processor',
        });

      it('sends the saved card, even one Settings doesn’t list', () => {
        const settings = makeLocalReady();
        settings.setLocalDevice(CARD);
        expect(settings.gpuDevices).toEqual([]);
        void useJobStore().start();
        expect(local.calls[0]!.setup.device).toEqual(CARD);
      });

      it('sends none to ElevenLabs', () => {
        const settings = makeReady();
        settings.setLocalDevice(CARD);
        void useJobStore().start();
        expect(fake.calls[0]!.setup).toEqual({ apiKey: 'test-key' });
      });

      it('runs the same job once on the processor, and keeps the card chosen', async () => {
        const settings = makeLocalReady();
        settings.setLocalDevice(CARD);
        const job = useJobStore();
        const done = job.start();
        local.calls[0]!.reject(gpuFailure());
        await done;
        expect(job.status).toBe('error');
        const second = job.retryOnProcessor();
        expect(local.calls).toHaveLength(2);
        expect(local.calls[1]!.input).toEqual(local.calls[0]!.input);
        expect(local.calls[1]!.setup).toEqual({ ...local.calls[0]!.setup, device: null });
        expect(settings.localDevice).toEqual(CARD);
        // Try again repeats that run; a new start uses Settings again.
        local.calls[1]!.reject(new ProviderError('server', 'stopped'));
        await second;
        void job.retry();
        expect(local.calls[2]!.setup.device).toBeNull();
        job.cancel();
        void job.start();
        expect(local.calls[3]!.setup.device).toEqual(CARD);
      });

      it('goes on from the finished files on the processor, and keeps the last run’s timings', async () => {
        const settings = makeLocalReady();
        settings.setLocalDevice(CARD);
        const parts = [1, 2].map((n) => new File(['x'], `part${n}.mp3`));
        useRecordingStore().setRecordings(
          parts.map((file) => probedRecording(file)),
          '',
        );
        const job = useJobStore();
        void job.start();
        const timed = (totalSec: number) =>
          ({ ...RESULT, timings: { ...TIMINGS, totalSec } }) as NormalizedTranscription;
        local.calls[0]!.resolve(timed(1));
        await flushPromises();
        local.calls[1]!.reject(gpuFailure());
        await flushPromises();
        expect(job.lastLocalRun?.timings.totalSec).toBe(1);

        void job.retryOnProcessor();
        expect(local.calls.map(({ input }) => input.file)).toEqual([parts[0], parts[1], parts[1]]);
        expect(local.calls[2]!.setup.device).toBeNull();
        local.calls[2]!.resolve(timed(2));
        await flushPromises();
        expect(job.status).toBe('done');
        expect(job.lastLocalRun?.timings.totalSec).toBe(2);
        expect(JSON.stringify(useTranscriptStore().doc)).not.toContain('totalSec');
      });

      it('does nothing on the processor while a run is active', () => {
        makeLocalReady();
        const job = useJobStore();
        void job.start();
        void job.retryOnProcessor();
        expect(local.calls).toHaveLength(1);
      });

      it('does nothing on the processor after an ElevenLabs run', async () => {
        makeReady();
        const job = useJobStore();
        const done = job.start();
        fake.calls[0]!.reject(new ProviderError('server', 'busy'));
        await done;
        void job.retryOnProcessor();
        expect(fake.calls).toHaveLength(1);
        expect(local.calls).toHaveLength(0);
      });

      it('remembers where the last run ran, and reads an older record as the processor', async () => {
        makeLocalReady();
        const job = useJobStore();
        const done = job.start();
        // The second of two identical cards stays the second (audit GPU-6).
        const onCard = { ...TIMINGS, threads: null, device: { ...CARD, nth: 1 } };
        local.calls[0]!.resolve({ ...RESULT, timings: onCard } as NormalizedTranscription);
        await done;
        setActivePinia(createPinia());
        expect(useJobStore().lastLocalRun?.timings).toEqual(onCard);
        const { device: _device, fellBack: _fellBack, ...before } = TIMINGS;
        localStorage.setItem(
          'describe.v1.lastLocalRun',
          JSON.stringify({ at: '2026-11-17T10:00:00.000Z', audioSec: 60, timings: before }),
        );
        setActivePinia(createPinia());
        expect(useJobStore().lastLocalRun?.timings).toEqual({
          ...before,
          device: null,
          fellBack: null,
        });
      });

      it('remembers a run that fell back to the processor, and why (audit GPU-3)', async () => {
        makeLocalReady();
        const job = useJobStore();
        const done = job.start();
        const fellBack = {
          ...TIMINGS,
          fellBack: { device: CARD, reason: 'the Vulkan engine found no graphics card' },
        };
        local.calls[0]!.resolve({ ...RESULT, timings: fellBack } as NormalizedTranscription);
        await done;
        setActivePinia(createPinia());
        expect(useJobStore().lastLocalRun?.timings).toEqual(fellBack);
      });

      it('reads a card saved by name alone as the first with that name (before audit GPU-6)', () => {
        const reason = 'the Vulkan engine found no graphics card';
        localStorage.setItem(
          'describe.v1.lastLocalRun',
          JSON.stringify({
            at: '2026-11-19T10:00:00.000Z',
            audioSec: 60,
            timings: { ...TIMINGS, threads: null, device: CARD.name },
          }),
        );
        expect(useJobStore().lastLocalRun?.timings.device).toEqual(CARD);
        localStorage.setItem(
          'describe.v1.lastLocalRun',
          JSON.stringify({
            at: '2026-11-19T10:00:00.000Z',
            audioSec: 60,
            timings: { ...TIMINGS, fellBack: { device: CARD.name, reason } },
          }),
        );
        setActivePinia(createPinia());
        expect(useJobStore().lastLocalRun?.timings.fellBack).toEqual({ device: CARD, reason });
      });
    });

    it('shows the processing state from the start, with the seconds done', () => {
      makeLocalReady();
      const job = useJobStore();
      void job.start();
      local.calls[0]!.onProgress({ phase: 'preparing' });
      expect(job.status).toBe('processing');
      local.calls[0]!.onProgress({ phase: 'transcribing', doneSec: 12, totalSec: 60 });
      expect(job.audioProgress).toEqual({ doneSec: 12, totalSec: 60 });
    });

    it('records the engine and pack, and keeps the run’s timings outside the doc', async () => {
      makeLocalReady();
      const job = useJobStore();
      const done = job.start();
      local.calls[0]!.resolve({ ...RESULT, timings: TIMINGS } as NormalizedTranscription);
      await done;
      const doc = useTranscriptStore().doc!;
      expect(doc.request).toEqual({
        provider: 'local',
        model: 'nvidia-parakeet-nemotron-1',
        languageHint: 'de',
        numSpeakers: null,
        zeroRetention: false,
        keyterms: [],
      });
      expect(JSON.stringify(doc)).not.toContain('peakMemoryBytes');
      expect(job.lastLocalRun).toMatchObject({ timings: TIMINGS });
      // It survives a restart, and Clear saved data forgets it.
      setActivePinia(createPinia());
      expect(useJobStore().lastLocalRun).toMatchObject({ timings: TIMINGS });
      useJobStore().clearLastLocalRun();
      setActivePinia(createPinia());
      expect(useJobStore().lastLocalRun).toBeNull();
    });

    it('translates with the glossary’s terms, though none was sent to transcribe', async () => {
      makeLocalReady();
      const done = useJobStore().start();
      local.calls[0]!.resolve(RESULT);
      await done;
      expect(local.calls[0]!.input.keyterms).toEqual([]);
      const doc = useTranscriptStore().doc!;
      expect(doc.request.keyterms).toEqual([]);
      expect(doc.translationTerms).toEqual(['Oticon']); // D98
      const inputs: string[] = [];
      const llm = {
        generateStructured: ({ input }: { input: string }) => {
          inputs.push(input);
          const { segments } = JSON.parse(input) as { segments: { id: string }[] };
          return Promise.resolve({ translations: segments.map(({ id }) => ({ id, text: 'x' })) });
        },
      } as unknown as LlmProvider;
      await translateTranscript(doc, llm);
      expect(JSON.parse(inputs[0]!)).toMatchObject({ glossary: ['Oticon'] });
    });

    it('saves no terms for translation from an empty glossary, or from an engine that was sent them', async () => {
      makeLocalReady();
      useGlossaryStore().clear();
      const done = useJobStore().start();
      local.calls[0]!.resolve(RESULT);
      await done;
      expect(useTranscriptStore().doc).not.toHaveProperty('translationTerms');

      makeReady();
      useSettingsStore().setTranscriptionEngine('elevenlabs');
      const again = useJobStore().start();
      fake.calls[0]!.resolve(RESULT);
      await again;
      expect(useTranscriptStore().doc!.request.keyterms).toEqual(['Oticon']);
      expect(useTranscriptStore().doc).not.toHaveProperty('translationTerms');
    });

    it('goes on from the finished files with a term added since, and saves it with the session', async () => {
      makeLocalReady();
      const parts = [1, 2].map((n) => new File(['x'], `part${n}.mp3`));
      useRecordingStore().setRecordings(
        parts.map((file) => probedRecording(file)),
        'Interview',
      );
      const language = useSettingsStore().languageHint;
      const job = useJobStore();
      void job.start();
      local.calls[0]!.resolve(RESULT);
      await flushPromises();
      local.calls[1]!.reject(new ProviderError('server', 'stopped'));
      await flushPromises();

      useGlossaryStore().addFromText('Demant');
      expect(job.resendCount).toBe(0);
      useSettingsStore().languageHint = 'fr';
      expect(job.resendCount).toBe(1);
      useSettingsStore().languageHint = language;
      void job.start();
      expect(local.calls.map(({ input }) => input.file)).toEqual([parts[0], parts[1], parts[1]]);
      local.calls[2]!.resolve(RESULT);
      await flushPromises();
      expect(job.status).toBe('done');
      expect(useTranscriptStore().doc!.source.files).toHaveLength(2);
      expect(useTranscriptStore().doc!.translationTerms).toEqual(['Oticon', 'Demant']);
    });

    it('tries again without asking for a key', async () => {
      makeLocalReady();
      const job = useJobStore();
      const done = job.start();
      local.calls[0]!.reject(new ProviderError('server', 'stopped'));
      await done;
      void job.retry();
      expect(local.calls).toHaveLength(2);
      expect(job.status).not.toBe('error');
    });
  });

  describe('with Microsoft Foundry (Phase 42)', () => {
    let foundry: ReturnType<typeof fakeProvider<'foundry'>>;

    beforeEach(() => {
      foundry = fakeProvider('foundry', {
        model: 'MAI-Transcribe-2.5',
        supports: { keyterms: true, zeroRetention: false, numSpeakers: false, autoDetect: true },
        limits: { ...FOUNDRY_SPEECH_LIMITS, ...CONVERTED_LIMITS },
      });
      setTranscriptionProviderForTests(foundry.provider, 'foundry');
      vi.stubGlobal('__DESKTOP__', true);
    });

    afterEach(() => {
      setTranscriptionProviderForTests(null, 'foundry');
      vi.unstubAllGlobals();
    });

    function makeFoundryReady() {
      const settings = makeReady();
      setUpFoundry(settings);
      settings.setTranscriptionEngine('foundry');
      return settings;
    }

    const sent = (i = 0) => foundry.calls[i]!;

    it('sends the connection, and never the ElevenLabs key', () => {
      const settings = makeFoundryReady();
      void useJobStore().start();
      expect(fake.calls).toHaveLength(0);
      expect(sent().input).toMatchObject({
        languageHint: 'de',
        numSpeakers: null, // Setup has 2, entered for ElevenLabs: MAI refuses a request with a number
        zeroRetention: false,
      });
      expect(sent().setup).toEqual(settings.foundry);
      expect(sent().setup.resource).toBe('contoso');
      expect(JSON.stringify(sent().setup)).not.toContain('"test-key"');
    });

    it('records the engine and what was sent, and nothing of the resource (decision 8)', async () => {
      makeFoundryReady();
      const done = useJobStore().start();
      sent().resolve(RESULT);
      await done;
      const doc = useTranscriptStore().doc!;
      expect(doc.request).toEqual({
        provider: 'foundry',
        model: 'MAI-Transcribe-2.5',
        languageHint: 'de',
        numSpeakers: null,
        zeroRetention: false,
        keyterms: sent().input.keyterms,
      });
      expect(JSON.stringify(doc)).not.toMatch(/contoso|test-key/);
    });

    it('converts, then uploads and processes each part, timing each from its own upload', async () => {
      vi.useFakeTimers({ now: 0 });
      makeFoundryReady();
      const job = useJobStore();
      const done = job.start();
      const { onProgress } = sent();

      onProgress({ phase: 'converting', doneSec: 0, totalSec: null });
      expect([job.status, job.isActive]).toEqual(['converting', true]);
      onProgress({ phase: 'converting', doneSec: 30, totalSec: 9000 });
      expect(job.audioProgress).toEqual({ doneSec: 30, totalSec: 9000 });

      onProgress({ phase: 'uploading', loaded: 0, total: 100, part: { index: 1, of: 3 } });
      expect(job.status).toBe('uploading');
      expect(job.audioProgress).toBeNull();
      expect(job.part).toEqual({ index: 1, of: 3 });
      onProgress({ phase: 'processing', part: { index: 1, of: 3 } });
      vi.advanceTimersByTime(4000);
      expect([job.status, job.elapsedSec]).toEqual(['processing', 4]);

      // The parts got shorter, so there are more of them.
      onProgress({ phase: 'uploading', loaded: 5, total: 50, part: { index: 2, of: 5 } });
      expect([job.status, job.part?.of]).toEqual(['uploading', 5]);
      expect(job.progress).toEqual({ loaded: 5, total: 50 });
      expect(vi.getTimerCount()).toBe(0);
      vi.advanceTimersByTime(10_000);
      onProgress({ phase: 'processing', part: { index: 2, of: 5 } });
      expect(job.elapsedSec).toBe(0);
      vi.advanceTimersByTime(2000);
      expect(job.elapsedSec).toBe(2);

      sent().resolve(RESULT);
      await done;
      expect(job.status).toBe('done');
      expect(vi.getTimerCount()).toBe(0);
    });

    it('names no part for a recording that goes whole, and forgets the last run’s', () => {
      makeFoundryReady();
      const job = useJobStore();
      void job.start();
      sent().onProgress({ phase: 'processing', part: { index: 2, of: 2 } });
      job.cancel();
      void job.start();
      expect(job.part).toBeNull();
      sent(1).onProgress({ phase: 'uploading', loaded: 0, total: 10 });
      expect(job.part).toBeNull();
    });

    it.each<TranscriptionProgress>([
      { phase: 'converting', doneSec: 1, totalSec: 60 },
      { phase: 'uploading', loaded: 1, total: 10, part: { index: 2, of: 3 } },
      { phase: 'processing', part: { index: 2, of: 3 } },
    ])('asks before the page is left while $phase, until the run is cancelled', (progress) => {
      makeFoundryReady();
      const job = useJobStore();
      void job.start();
      sent().onProgress(progress);
      expect(job.status).toBe(progress.phase);
      expect(beforeUnloadPrevented()).toBe(true);
      job.cancel();
      expect(sent().signal.aborted).toBe(true);
      expect(beforeUnloadPrevented()).toBe(false);
      sent().onProgress({ phase: 'uploading', loaded: 9, total: 10 });
      expect(job.status).toBe('cancelled');
    });

    it('tries again with the resource and key as they are now, and the same options', async () => {
      const settings = makeFoundryReady();
      const job = useJobStore();
      const done = job.start();
      sent().reject(new ProviderError('quota', 'no hours left'));
      await done;
      settings.setFoundryEndpoint('fabrikam');
      settings.foundryKey = 'other-key';
      settings.languageHint = 'fr';
      void job.retry();
      expect(sent(1).input).toEqual(sent().input);
      expect(sent(1).setup).toMatchObject({
        resource: 'fabrikam',
        auth: { kind: 'key', key: 'other-key' },
      });
    });

    it('sends nothing on Try again once Foundry isn’t set up, and points to Settings', async () => {
      const settings = makeFoundryReady();
      const job = useJobStore();
      const done = job.start();
      sent().reject(new ProviderError('network', 'offline'));
      await done;
      settings.foundryKey = '';
      await job.retry();
      expect(job.status).toBe('error');
      expect(job.error?.userMessage).toBe('Set up Microsoft Foundry in Settings.');
      expect(job.error?.opts.fixIn).toBe('settings');
      expect(foundry.calls).toHaveLength(1);
      expect(fake.calls).toHaveLength(0);
    });

    describe('in the web build', () => {
      beforeEach(() => vi.stubGlobal('__DESKTOP__', false));

      it('starts by uploading to Foundry', () => {
        makeFoundryReady();
        const job = useJobStore();
        void job.start();
        expect(job.status).toBe('uploading');
        expect([foundry.calls.length, fake.calls.length]).toEqual([1, 0]);
      });

      it('sends nothing to anyone while Foundry is chosen and its key is gone', async () => {
        makeFoundryReady().foundryKey = '';
        const job = useJobStore();
        await job.start();
        expect(job.error?.userMessage).toBe('Set up Microsoft Foundry in Settings.');
        expect([foundry.calls.length, fake.calls.length]).toEqual([0, 0]);
      });

      /** Three recordings on the real provider. The connection fails before the upload of each request in `lost` (from 1). */
      function threeFiles(...lost: number[]) {
        const post = vi.fn<SpeechPost>(async (_url, _form, _headers, opts) => {
          if (lost.includes(post.mock.calls.length)) {
            return { status: 0, bodyText: '', requestId: null };
          }
          opts.onUploadProgress?.(10, 10);
          opts.onUploadDone?.();
          return { status: 200, bodyText: JSON.stringify(foundryReply), requestId: null };
        });
        const pause = vi.fn<Wait>(async () => {});
        const provider = createFoundryProvider(wholeFileRoute(), { post, pause });
        setTranscriptionProviderForTests(provider, 'foundry');
        makeFoundryReady();
        const files = [1, 2, 3].map((n) => new File(['ID3', 'x'.repeat(5000)], `part${n}.mp3`));
        useRecordingStore().setRecordings(
          files.map((file) => probedRecording(file, 20)),
          'P01 Anna',
        );
        return { job: useJobStore(), post, pause };
      }

      it('sends the second file again when the connection is gone for a moment as it starts', async () => {
        const { job, post, pause } = threeFiles(2);
        await job.start();
        expect([job.status, job.error]).toEqual(['done', null]);
        expect(post).toHaveBeenCalledTimes(4);
        expect(pause.mock.calls.map(([ms]) => ms)).toEqual([5000]);
      });

      it('ends when the connection stays away, and keeps the first file', async () => {
        const { job, post } = threeFiles(2, 3, 4);
        await job.start();
        expect([job.status, job.file?.index]).toEqual(['error', 2]);
        expect(job.error?.userMessage).toBe(FOUNDRY_MESSAGES.network);
        expect(post).toHaveBeenCalledTimes(4);
        await job.retry();
        expect(job.status).toBe('done');
        expect(post).toHaveBeenCalledTimes(6); // the second and third file
      });

      it('can be cancelled while it waits to send the second file again', async () => {
        const { job, post, pause } = threeFiles(2);
        pause.mockImplementation((ms, signal) => {
          job.cancel();
          return wait(ms, signal);
        });
        await job.start();
        expect([job.status, job.error]).toEqual(['cancelled', null]);
        expect(post).toHaveBeenCalledTimes(2);
      });
    });
  });
});
