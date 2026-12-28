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
import { useRecordingStore } from './recording';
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

/** A valid key and a probed 5 s file: ready unless a test breaks one piece. */
async function readyStore() {
  const settings = useSettingsStore();
  const recording = useRecordingStore();
  settings.elevenLabsKey = 'test-key';
  mocks.probeDuration.mockResolvedValueOnce(5);
  await recording.setFile(wav());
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
    expect(recording.file).not.toBeNull();
    expect(recording.numSpeakers).toBe(2);

    setActivePinia(createPinia());
    expect(useRecordingStore().numSpeakers).toBeNull();
    expect(useRecordingStore().file).toBeNull();
  });

  describe('file', () => {
    it('probes the duration and checks the file', async () => {
      const recording = useRecordingStore();
      const probe = deferred<number | null>();
      mocks.probeDuration.mockReturnValueOnce(probe.promise);
      const file = wav();

      const selecting = recording.setFile(file);
      expect(recording.file).toBe(file);
      expect(recording.fileProbing).toBe(true);
      expect(recording.fileCheck).toBeNull();
      expect(mocks.probeDuration).toHaveBeenCalledWith(file, undefined, expect.any(AbortSignal));

      probe.resolve(65);
      await selecting;
      expect(recording.fileProbing).toBe(false);
      expect(recording.fileDurationSec).toBe(65);
      expect(recording.fileCheck).toEqual({ ok: true, errors: [], warnings: [] });
    });

    it('lets a newer selection win over a slower, older probe', async () => {
      const recording = useRecordingStore();
      const first = deferred<number | null>();
      const second = deferred<number | null>();
      mocks.probeDuration.mockReturnValueOnce(first.promise).mockReturnValueOnce(second.promise);
      const older = wav('older.wav');
      const newer = wav('newer.wav');

      const selectingOlder = recording.setFile(older);
      const olderSignal = mocks.probeDuration.mock.calls[0]?.[2];
      const selectingNewer = recording.setFile(newer);
      expect(olderSignal?.aborted).toBe(true);

      second.resolve(12);
      await selectingNewer;
      first.resolve(99_999); // too long, but stale: must be ignored
      await selectingOlder;

      expect(recording.file).toBe(newer);
      expect(recording.fileDurationSec).toBe(12);
      expect(recording.fileProbing).toBe(false);
      expect(recording.fileCheck?.ok).toBe(true);
    });

    it('clearFile cancels a running probe and resets the selection', async () => {
      const recording = useRecordingStore();
      const probe = deferred<number | null>();
      mocks.probeDuration.mockReturnValueOnce(probe.promise);

      const selecting = recording.setFile(wav());
      const signal = mocks.probeDuration.mock.calls[0]?.[2];
      recording.clearFile();
      expect(signal?.aborted).toBe(true);
      probe.resolve(5);
      await selecting;

      expect(recording.file).toBeNull();
      expect(recording.fileDurationSec).toBeNull();
      expect(recording.fileProbing).toBe(false);
      expect(recording.fileCheck).toBeNull();
    });

    it('accepts a file whose duration could not be read, with a warning', async () => {
      const settings = useSettingsStore();
      const recording = useRecordingStore();
      settings.elevenLabsKey = 'test-key';
      mocks.probeDuration.mockResolvedValueOnce(null);
      await recording.setFile(wav());
      expect(recording.fileCheck?.ok).toBe(true);
      expect(recording.fileCheck?.warnings).toHaveLength(1);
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
      void recording.setFile(wav());
      expect(recording.isReady).toBe(false);
      expect(recording.missingRequirements).toEqual(['Wait while the recording is checked.']);
    });

    it('rejects a 4 GB file', async () => {
      const settings = useSettingsStore();
      const recording = useRecordingStore();
      settings.elevenLabsKey = 'test-key';
      mocks.probeDuration.mockResolvedValueOnce(600);
      await recording.setFile(wav('huge.wav', 4 * 1024 ** 3));
      expect(recording.fileCheck?.ok).toBe(false);
      expect(recording.fileCheck?.errors[0]).toMatch(/too large \(4\.0 GB\)/);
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
      await recording.setFile(wav());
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
      recording.fileDurationSec = 11 * 3600; // past ElevenLabs' 10 hours
      expect(recording.fileCheck?.ok).toBe(true);
      settings.setTranscriptionEngine('elevenlabs');
      expect(recording.fileCheck?.ok).toBe(false);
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
      await recording.setFile(wav(name, size));
      expect(recording.isReady).toBe(true);
      settings.setTranscriptionEngine('foundry');
      expect(recording.fileCheck?.errors).toEqual([expect.stringMatching(error)]);
      expect(recording.isReady).toBe(false);
      settings.setTranscriptionEngine('elevenlabs');
      expect(recording.isReady).toBe(true);
    });
  });
});
