import { flushPromises } from '@vue/test-utils';
import { createPinia, setActivePinia } from 'pinia';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { setTranscriptionProviderForTests } from '../providers/index';
import type { LocalSttStatus } from '../providers/transcription/local/bridge';
import { createFoundryProvider } from '../providers/transcription/foundry/provider';
import { wholeFileRoute } from '../providers/transcription/foundry/wholeFileRoute';
import { createLocalProvider } from '../providers/transcription/local/provider';
import { resetKeysForTests } from '../storage/secrets';
import { setUpFoundry } from '../testing/foundry';
import { fakeLocalBridge, TEST_PACK } from '../testing/localBridge';
import { probedRecording } from '../testing/recording';
import { newRecording, useRecordingStore } from './recording';
import { useSettingsStore } from './settings';
import { useSpeechPackStore } from './speechPack';

const mocks = vi.hoisted(() => ({
  probeDuration:
    vi.fn<(file: File, timeoutMs?: number, signal?: AbortSignal) => Promise<number | null>>(),
}));

vi.mock('../media/probeDuration', () => ({ probeDuration: mocks.probeDuration }));

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((r) => (resolve = r));
  return { promise, resolve };
}

const wav = (name = 'interview.wav', size?: number) => {
  const file = new File(['RIFF'], name, { type: 'audio/wav' });
  if (size !== undefined) Object.defineProperty(file, 'size', { value: size });
  return file;
};

/** The check of the first recording. */
const onlyCheck = (recording: ReturnType<typeof useRecordingStore>) =>
  recording.checks.get(recording.recordings[0]?.id ?? '');

/** A valid key and a probed 5 s file: ready unless a test breaks one piece. */
async function readyStore() {
  const settings = useSettingsStore();
  const recording = useRecordingStore();
  settings.elevenLabsKey = 'test-key';
  mocks.probeDuration.mockResolvedValueOnce(5);
  recording.setRecordings([newRecording(wav())], '');
  await flushPromises();
  return { settings, recording };
}

describe('recording store', () => {
  beforeEach(() => {
    localStorage.clear();
    sessionStorage.clear();
    resetKeysForTests();
    mocks.probeDuration.mockReset();
    setActivePinia(createPinia());
  });

  afterEach(() => vi.restoreAllMocks());

  it('belongs to one run: nothing is saved, and Clear saved data leaves it', async () => {
    const { settings, recording } = await readyStore();
    recording.numSpeakers = 2;
    expect(localStorage.getItem('describe.v1.prefs')).toBeNull();
    settings.resetPrefs();
    expect(recording.recordings).toHaveLength(1);
    expect(recording.numSpeakers).toBe(2);

    setActivePinia(createPinia());
    expect(useRecordingStore().numSpeakers).toBeNull();
    expect(useRecordingStore().recordings).toEqual([]);
  });

  describe('file', () => {
    it('probes the duration and checks the file', async () => {
      const recording = useRecordingStore();
      const probe = deferred<number | null>();
      mocks.probeDuration.mockReturnValueOnce(probe.promise);
      const file = wav();

      recording.setRecordings([newRecording(file)], '');
      expect(recording.recordings[0]?.file).toBe(file);
      expect(recording.recordings[0]?.probing).toBe(true);
      expect(onlyCheck(recording)).toBeUndefined();
      expect(mocks.probeDuration).toHaveBeenCalledWith(file, undefined, expect.any(AbortSignal));

      probe.resolve(65);
      await flushPromises();
      expect(recording.recordings[0]?.probing).toBe(false);
      expect(recording.recordings[0]?.durationSec).toBe(65);
      expect(onlyCheck(recording)).toEqual({ ok: true, errors: [], warnings: [] });
    });

    it('lets a newer selection win over a slower, older probe', async () => {
      const recording = useRecordingStore();
      const first = deferred<number | null>();
      const second = deferred<number | null>();
      mocks.probeDuration.mockReturnValueOnce(first.promise).mockReturnValueOnce(second.promise);
      const older = wav('older.wav');
      const newer = wav('newer.wav');

      recording.setRecordings([newRecording(older)], '');
      const olderSignal = mocks.probeDuration.mock.calls[0]?.[2];
      recording.setRecordings([newRecording(newer)], '');
      expect(olderSignal?.aborted).toBe(true);

      second.resolve(12);
      await flushPromises();
      first.resolve(99_999); // too long, but stale: must be ignored
      await flushPromises();

      expect(recording.recordings[0]?.file).toBe(newer);
      expect(recording.recordings[0]?.durationSec).toBe(12);
      expect(recording.recordings[0]?.probing).toBe(false);
      expect(onlyCheck(recording)?.ok).toBe(true);
    });

    it('clear cancels a running probe and resets the selection', async () => {
      const recording = useRecordingStore();
      const probe = deferred<number | null>();
      mocks.probeDuration.mockReturnValueOnce(probe.promise);

      recording.setRecordings([newRecording(wav())], '');
      const signal = mocks.probeDuration.mock.calls[0]?.[2];
      recording.clear();
      expect(signal?.aborted).toBe(true);
      probe.resolve(5);
      await flushPromises();

      expect(recording.recordings).toEqual([]);
      expect(recording.checks.size).toBe(0);
    });

    it('accepts a file whose duration could not be read, with a warning', async () => {
      const settings = useSettingsStore();
      const recording = useRecordingStore();
      settings.elevenLabsKey = 'test-key';
      mocks.probeDuration.mockResolvedValueOnce(null);
      recording.setRecordings([newRecording(wav())], '');
      await flushPromises();
      expect(onlyCheck(recording)?.ok).toBe(true);
      expect(onlyCheck(recording)?.warnings).toHaveLength(1);
      expect(recording.isReady).toBe(true);
    });
  });

  describe('isReady and missingRequirements', () => {
    it('lists every missing piece for an empty form', () => {
      const recording = useRecordingStore();
      expect(recording.isReady).toBe(false);
      expect(recording.missingRequirements).toEqual([
        'Choose a recording.',
        'Add your ElevenLabs API key in Settings.',
      ]);
    });

    it('is ready with a key and a valid file', async () => {
      const { recording } = await readyStore();
      expect(recording.missingRequirements).toEqual([]);
      expect(recording.isReady).toBe(true);
    });

    it('needs a non-blank ElevenLabs key', async () => {
      const { settings, recording } = await readyStore();
      settings.elevenLabsKey = '   ';
      expect(recording.isReady).toBe(false);
      expect(recording.missingRequirements).toEqual(['Add your ElevenLabs API key in Settings.']);
    });

    it('does not need the translation keys', async () => {
      const { settings, recording } = await readyStore();
      expect(settings.claudeKey).toBe('');
      expect(settings.geminiKey).toBe('');
      expect(recording.isReady).toBe(true);
    });

    it('waits while the file is being checked', () => {
      const settings = useSettingsStore();
      const recording = useRecordingStore();
      settings.elevenLabsKey = 'test-key';
      mocks.probeDuration.mockReturnValueOnce(new Promise(() => {}));
      recording.setRecordings([newRecording(wav())], '');
      expect(recording.isReady).toBe(false);
      expect(recording.missingRequirements).toEqual(['Wait while the recording is checked.']);
    });

    it('rejects a 4 GB file', async () => {
      const settings = useSettingsStore();
      const recording = useRecordingStore();
      settings.elevenLabsKey = 'test-key';
      mocks.probeDuration.mockResolvedValueOnce(600);
      recording.setRecordings([newRecording(wav('huge.wav', 4 * 1024 ** 3))], '');
      await flushPromises();
      expect(onlyCheck(recording)?.ok).toBe(false);
      expect(onlyCheck(recording)?.errors[0]).toMatch(/too large \(4\.0 GB\)/);
      expect(recording.isReady).toBe(false);
      expect(recording.missingRequirements).toEqual([
        'Choose a recording that meets the limits shown above.',
      ]);
    });

    it('rejects a recording longer than 10 hours', async () => {
      const settings = useSettingsStore();
      const recording = useRecordingStore();
      settings.elevenLabsKey = 'test-key';
      mocks.probeDuration.mockResolvedValueOnce(10 * 3600 + 1);
      recording.setRecordings([newRecording(wav())], '');
      await flushPromises();
      expect(recording.isReady).toBe(false);
    });

    it.each([0, 33, 2.5, -1, Number.NaN])('rejects %s speakers', async (n) => {
      const { recording } = await readyStore();
      recording.numSpeakers = n;
      expect(recording.isReady).toBe(false);
      expect(recording.missingRequirements).toEqual([
        'Number of speakers must be a whole number from 1 to 32.',
      ]);
    });

    it.each([null, 1, 2, 32])('accepts %s speakers', async (n) => {
      const { recording } = await readyStore();
      recording.numSpeakers = n;
      expect(recording.isReady).toBe(true);
    });
  });

  describe('several recordings', () => {
    const SPEAKERS = 'Number of speakers must be a whole number from 1 to 32.';
    const OVER_LIMITS = "Remove the recordings that don't meet the limits shown above.";
    const part = (name: string, durationSec = 5) => probedRecording(wav(name), durationSec);

    it('keeps them in the order given, with the session’s name', () => {
      const recording = useRecordingStore();
      const [b, a] = [part('b.wav'), part('a.wav')];
      recording.setRecordings([b, a], ' Interview 12.3 ');
      expect(recording.recordings).toEqual([b, a]);
      expect(recording.sessionName).toBe('Interview 12.3');
      recording.setRecordings([a, b], '');
      expect(recording.sessionName).toBe('a');
    });

    it('has no session name for one recording or none', () => {
      const recording = useRecordingStore();
      recording.setRecordings([part('a.wav'), part('b.wav')], 'Anna');
      recording.setRecordings([part('a.wav')], 'Anna');
      expect(recording.sessionName).toBe('');
      recording.setRecordings([part('a.wav'), part('b.wav')], 'Anna');
      recording.clear();
      expect(recording.sessionName).toBe('');
      expect(recording.recordings).toEqual([]);
    });

    it('is ready when all are checked, and names a fault without waiting for the rest', async () => {
      const { recording } = await readyStore();
      const probe = deferred<number | null>();
      mocks.probeDuration.mockReturnValue(probe.promise);
      const waiting = newRecording(wav('b.wav'));
      recording.setRecordings([part('a.wav'), waiting], '');
      expect(recording.missingRequirements).toEqual(['Wait while the recordings are checked.']);
      recording.setRecordings([part('long.wav', 11 * 3600), waiting], '');
      expect(recording.missingRequirements).toEqual([OVER_LIMITS]);
      recording.setRecordings([part('a.wav'), waiting], '');
      probe.resolve(5);
      await flushPromises();
      expect(recording.missingRequirements).toEqual([]);
      expect(recording.isReady).toBe(true);
    });

    it('checks every file again when the engine changes', async () => {
      const { settings, recording } = await readyStore();
      setUpFoundry(settings);
      setTranscriptionProviderForTests(createFoundryProvider(wholeFileRoute()), 'foundry');
      try {
        const [short, long] = [part('a.wav'), part('b.wav', 7201)]; // over Foundry's 2 hours here
        recording.setRecordings([short, long], '');
        expect(recording.isReady).toBe(true);
        settings.setTranscriptionEngine('foundry');
        expect(recording.checks.get(short.id)?.ok).toBe(true);
        expect(recording.checks.get(long.id)?.ok).toBe(false);
        expect(recording.missingRequirements).toEqual([OVER_LIMITS]);
      } finally {
        setTranscriptionProviderForTests(null, 'foundry');
      }
    });

    it('ignores the number of speakers, and keeps it for one recording', async () => {
      const { recording } = await readyStore();
      recording.numSpeakers = 40;
      expect(recording.missingRequirements).toEqual([SPEAKERS]);
      recording.setRecordings([part('a.wav'), part('b.wav')], '');
      expect(recording.takesNumSpeakers).toBe(false);
      expect(recording.missingRequirements).toEqual([]);
      recording.setRecordings([part('a.wav')], '');
      expect(recording.takesNumSpeakers).toBe(true);
      expect(recording.numSpeakers).toBe(40);
      expect(recording.missingRequirements).toEqual([SPEAKERS]);
    });
  });

  describe('each engine’s own needs', () => {
    const ready: LocalSttStatus = { state: 'ready', pack: TEST_PACK };

    /** The desktop app, with the speech models in the given state, and a recording that is ready for ElevenLabs. */
    function desktop(status: LocalSttStatus | null = ready) {
      vi.stubGlobal('__DESKTOP__', true);
      useSpeechPackStore().status = status;
      return readyStore();
    }

    beforeEach(() =>
      setTranscriptionProviderForTests(createLocalProvider(fakeLocalBridge(ready)), 'local'),
    );
    afterEach(() => {
      setTranscriptionProviderForTests(null, 'local');
      vi.unstubAllGlobals();
    });

    it('needs no ElevenLabs key on this computer', async () => {
      const { settings, recording } = await desktop();
      settings.elevenLabsKey = '';
      settings.setTranscriptionEngine('local');
      expect(recording.missingRequirements).toEqual([]);
      settings.setTranscriptionEngine('elevenlabs');
      expect(recording.missingRequirements).toEqual(['Add your ElevenLabs API key in Settings.']);
    });

    it('ignores the number of speakers on this computer', async () => {
      const { settings, recording } = await desktop();
      recording.numSpeakers = 40;
      expect(recording.isReady).toBe(false);
      settings.setTranscriptionEngine('local');
      expect(recording.isReady).toBe(true);
    });

    it('checks the file against the limits of the engine', async () => {
      const { settings, recording } = await desktop();
      settings.setTranscriptionEngine('local');
      recording.setRecordings([probedRecording(wav(), 11 * 3600)], ''); // past ElevenLabs' 10 hours
      expect(onlyCheck(recording)?.ok).toBe(true);
      settings.setTranscriptionEngine('elevenlabs');
      expect(onlyCheck(recording)?.ok).toBe(false);
    });

    it('waits before Next while Rust first checks the models (audit BUG-6)', async () => {
      localStorage.setItem('describe.v1.prefs', JSON.stringify({ transcriptionEngine: 'local' }));
      const { settings, recording } = await desktop(null);
      settings.elevenLabsKey = '';
      expect(recording.missingRequirements).toEqual(['Wait while the speech models are checked.']);
      expect(recording.isReady).toBe(false);
      useSpeechPackStore().status = ready;
      expect(recording.missingRequirements).toEqual([]);
    });

    it('doesn’t wait for the models when ElevenLabs is the saved choice', async () => {
      const { recording } = await desktop(null);
      expect(recording.missingRequirements).toEqual([]);
    });
  });

  describe.each([
    ['in the web build', false],
    ['in the desktop app', true],
  ])('Microsoft Foundry %s', (_, desktop) => {
    beforeEach(() => vi.stubGlobal('__DESKTOP__', desktop));
    afterEach(() => vi.unstubAllGlobals());

    it('needs its setup, and no ElevenLabs key or number of speakers', async () => {
      const { settings, recording } = await readyStore();
      settings.elevenLabsKey = '';
      settings.setTranscriptionEngine('foundry');
      expect(recording.missingRequirements).toEqual(['Set up Microsoft Foundry in Settings.']);
      setUpFoundry(settings);
      expect(recording.missingRequirements).toEqual([]);
      recording.numSpeakers = 40; // not asked for: MAI takes no number
      expect(recording.missingRequirements).toEqual([]);
    });
  });

  describe('the HTML file’s route to Microsoft Foundry', () => {
    beforeEach(() =>
      setTranscriptionProviderForTests(createFoundryProvider(wholeFileRoute()), 'foundry'),
    );
    afterEach(() => setTranscriptionProviderForTests(null, 'foundry'));

    it.each([
      ['an M4A', 'interview.m4a', 1000, 5, /^Microsoft Foundry can't take this format here\./],
      ['a file over 249 MB', 'interview.wav', 249_000_001, 5, /^The file is too large/],
      ['one over 2 hours', 'interview.wav', 1000, 7201, /^The recording is too long/],
    ])('refuses %s, until the engine changes', async (_what, name, size, durationSec, error) => {
      const { settings, recording } = await readyStore();
      setUpFoundry(settings);
      mocks.probeDuration.mockResolvedValueOnce(durationSec);
      recording.setRecordings([newRecording(wav(name, size))], '');
      await flushPromises();
      expect(recording.isReady).toBe(true);
      settings.setTranscriptionEngine('foundry');
      expect(onlyCheck(recording)?.errors).toEqual([expect.stringMatching(error)]);
      expect(recording.isReady).toBe(false);
      settings.setTranscriptionEngine('elevenlabs');
      expect(recording.isReady).toBe(true);
    });

    it('only warns about a name with a dot and no extension', async () => {
      const { settings, recording } = await readyStore();
      setUpFoundry(settings);
      settings.setTranscriptionEngine('foundry');
      recording.setRecordings([newRecording(new File(['RIFF'], 'Interview 12.12.2026'))], '');
      await flushPromises();
      expect(onlyCheck(recording)?.warnings).toHaveLength(1);
      expect(recording.isReady).toBe(true);
    });
  });
});
