// A transcription from Settings to what leaves the page, for each engine: the real stores, providers and status panel,
// with fakes only where the page ends (XMLHttpRequest, and the desktop app's commands). It names no type or function of
// the provider contract, so the wiring between them can change while this stays as it is. The e2e specs do the same in a
// browser, but only for the web build, which has ElevenLabs and Microsoft Foundry.
import { flushPromises, mount, type VueWrapper } from '@vue/test-utils';
import { createPinia, setActivePinia } from 'pinia';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import elevenLabs401 from '../../fixtures/elevenlabs/error-401.json';
import elevenLabs429 from '../../fixtures/elevenlabs/error-429.json';
import elevenLabsReply from '../../fixtures/elevenlabs/two-speakers-short.json';
import foundry400 from '../../fixtures/foundry/error-400-language.json';
import foundry401 from '../../fixtures/foundry/error-401.json';
import foundry403 from '../../fixtures/foundry/error-403.json';
import foundry404 from '../../fixtures/foundry/error-404.json';
import foundryDaily from '../../fixtures/foundry/error-429-daily-assumed.json';
import foundryReply from '../../fixtures/foundry/two-speakers-de.json';
import { resetKeysForTests } from '../storage/secrets';
import { useGlossaryStore } from '../stores/glossary';
import { useJobStore } from '../stores/job';
import { useRecordingStore } from '../stores/recording';
import { useSettingsStore } from '../stores/settings';
import { useSpeechPackStore } from '../stores/speechPack';
import { useTranscriptStore } from '../stores/transcript';
import { setUpFoundry } from '../testing/foundry';
import { TEST_PACK } from '../testing/localBridge';
import { probedRecording } from '../testing/recording';
import JobStatus from './components/JobStatus.vue';

vi.mock('../storage/idb', () => ({
  saveLastTranscript: vi.fn(() => Promise.resolve(true)),
  loadLastTranscript: vi.fn(() => Promise.resolve(null)),
  clearLastTranscript: vi.fn(() => Promise.resolve()),
}));

// --- The desktop app's commands -------------------------------------------------------------------

type Args = Record<string, unknown>;
/** What each command answers; a thrown value is what Rust rejects with. One without an answer never settles. */
let answers: Record<string, (args: Args) => unknown> = {};
let commands: { command: string; args: Args }[] = [];
const sentTo = (command: string) => commands.filter((c) => c.command === command);
const TOKEN = 'a'.repeat(32);

vi.mock('../desktop/ipc', () => ({
  invokeCommand: async (command: string, args: Args = {}) => {
    commands.push({ command, args });
    const answer = answers[command];
    return answer ? answer(args) : new Promise(() => {});
  },
  openChannel: (listener: (message: unknown) => void) => listener,
  onHostMessage: () => () => {},
}));
vi.mock('../desktop/recordings', async (original) => ({
  ...(await original<object>()),
  tokenOf: () => TOKEN,
}));

const LOCAL_RESULT = {
  language: null,
  durationSec: 5,
  words: [
    { text: 'Um', start: 0.1, end: 0.2, confidence: 1 },
    { text: 'hello.', start: 0.3, end: 0.6, confidence: 1 },
  ],
  speakerSegments: [{ speaker: 0, start: 0, end: 1 }],
  timings: {
    decodeSec: 0.1,
    wordsSec: 1,
    speakersSec: 1,
    totalSec: 1.2,
    threads: 8,
    device: null,
    peakMemoryBytes: null,
    fellBack: null,
  },
};

// --- The network ----------------------------------------------------------------------------------

type Handler = (() => void) | null;

class FakeXHR {
  static sent: FakeXHR[] = [];
  url = '';
  headers: Record<string, string> = {};
  body = new FormData();
  timeout = 0;
  status = 0;
  responseText = '';
  aborted = false;
  upload: { onprogress: unknown; onload: Handler } = { onprogress: null, onload: null };
  onload: Handler = null;
  onerror: Handler = null;
  ontimeout: Handler = null;
  onabort: Handler = null;

  open(_method: string, url: string) {
    this.url = url;
  }
  setRequestHeader(name: string, value: string) {
    this.headers[name] = value;
  }
  getAllResponseHeaders() {
    return '';
  }
  send(body: FormData) {
    this.body = body;
    FakeXHR.sent.push(this);
  }
  abort() {
    this.aborted = true;
    this.onabort?.();
  }
  async respond(status: number, reply: unknown) {
    this.upload.onload?.();
    this.status = status;
    this.responseText = JSON.stringify(reply);
    this.onload?.();
    await flushPromises();
  }
}

const requests = () => FakeXHR.sent;
const request = (i = 0) => FakeXHR.sent[i]!;
/** Everything a request carries, as text, to look for what must not be in it. */
const textOf = ({ url, headers, body }: FakeXHR) =>
  JSON.stringify([url, headers, [...body].map(([name, v]) => [name, v instanceof File ? '' : v])]);
/** The fields of ElevenLabs' form, without the file. */
const fields = (i = 0) =>
  [...request(i).body].filter(([name]) => name !== 'file').map(([name, value]) => [name, value]);
const definition = (i = 0) =>
  JSON.parse(request(i).body.get('definition') as string) as Record<string, unknown>;

// --- The app --------------------------------------------------------------------------------------

const ELEVENLABS_URL = 'https://api.elevenlabs.io/v1/speech-to-text';
const CARD = { name: 'AMD Radeon 740M Graphics', nth: 1 };
const FILE = new File(['0123456789'], 'P01 Anna.m4a', { type: 'audio/mp4', lastModified: 1000 });

let wrapper: VueWrapper | null = null;

/** Everything is set up for every engine, so that one engine's settings could reach another. */
function setUp(engine: 'elevenlabs' | 'foundry' | 'local') {
  const settings = useSettingsStore();
  settings.elevenLabsKey = 'test-key-elevenlabs';
  setUpFoundry(settings);
  useSpeechPackStore().status = { state: 'ready', pack: TEST_PACK };
  settings.setLocalDevice(CARD);
  settings.setTranscriptionEngine(engine);
  useRecordingStore().setRecordings([probedRecording(FILE, 17.5)], '');
  settings.languageHint = 'de';
  useRecordingStore().numSpeakers = 2;
  settings.zeroRetention = true;
  useGlossaryStore().addFromText('Oticon');
  const job = useJobStore();
  wrapper = mount(JobStatus);
  return { settings, job };
}

const start = async () => {
  void useJobStore().start();
  await flushPromises();
};
const buttons = () => wrapper!.findAll('button').map((b) => b.text());
const click = async (name: string) => {
  await wrapper!
    .findAll('button')
    .find((b) => b.text() === name)!
    .trigger('click');
  await flushPromises();
};
const transcribed = () =>
  useTranscriptStore()
    .doc?.turns.map((t) => t.text)
    .join(' ');

describe('a transcription, from Settings to what leaves the page', () => {
  beforeEach(() => {
    localStorage.clear();
    sessionStorage.clear();
    resetKeysForTests();
    setActivePinia(createPinia());
    commands = [];
    answers = {
      foundry_prepare: () => ({ job: 'job-1', bytes: 64_044, sampleRate: 16_000, dataStart: 44 }),
      foundry_read: ({ length }) => new ArrayBuffer(length as number),
      foundry_release: () => null,
      foundry_cancel: () => null,
      stt_start: () => LOCAL_RESULT,
      stt_cancel: () => null,
    };
    FakeXHR.sent = [];
    vi.stubGlobal('XMLHttpRequest', FakeXHR);
    vi.stubGlobal('__DESKTOP__', true);
  });

  afterEach(() => {
    useJobStore().$dispose();
    wrapper?.unmount();
    wrapper = null;
    vi.unstubAllGlobals();
    vi.useRealTimers();
  });

  describe('with ElevenLabs', () => {
    it('sends the recording, the options and its own key, and nothing else', async () => {
      setUp('elevenlabs');
      await start();
      expect(requests()).toHaveLength(1);
      expect(request().url).toBe(`${ELEVENLABS_URL}?enable_logging=false`);
      expect(request().headers).toEqual({ 'xi-api-key': 'test-key-elevenlabs' });
      expect((request().body.get('file') as File).name).toBe('P01 Anna.m4a');
      expect(fields()).toEqual([
        ['model_id', 'scribe_v2'],
        ['language_code', 'deu'],
        ['diarize', 'true'],
        ['num_speakers', '2'],
        ['timestamps_granularity', 'word'],
        ['tag_audio_events', 'false'],
        ['no_verbatim', 'true'],
        ['keyterms', 'Oticon'],
      ]);
      expect(textOf(request())).not.toMatch(/contoso|test-key-foundry|Radeon/);
      expect(sentTo('stt_start')).toEqual([]);
      expect(sentTo('foundry_prepare')).toEqual([]);

      await request().respond(200, elevenLabsReply);
      expect(useJobStore().status).toBe('done');
      expect(transcribed()).toContain('Guten Tag und willkommen');
      expect(useTranscriptStore().doc?.request).toEqual({
        provider: 'elevenlabs',
        model: 'scribe_v2',
        languageHint: 'de',
        numSpeakers: 2,
        zeroRetention: true,
        keyterms: ['Oticon'],
      });
    });

    it('sends several recordings one by one, without a number of speakers, and joins them', async () => {
      setUp('elevenlabs');
      const second = new File(['01234'], 'P01 Anna 2.m4a', { type: 'audio/mp4' });
      useRecordingStore().setRecordings(
        [probedRecording(FILE, 17.5), probedRecording(second, 17.5)],
        '',
      );
      await start();
      expect(requests()).toHaveLength(1);
      await request().respond(200, elevenLabsReply);
      expect(requests()).toHaveLength(2);
      expect((request(1).body.get('file') as File).name).toBe('P01 Anna 2.m4a');
      expect(fields().map(([name]) => name)).not.toContain('num_speakers');
      expect(fields(1)).toEqual(fields(0));
      await request(1).respond(200, elevenLabsReply);
      expect(useJobStore().status).toBe('done');
      expect(useTranscriptStore().doc?.source).toMatchObject({
        fileName: 'P01 Anna',
        files: [{ fileName: 'P01 Anna.m4a' }, { fileName: 'P01 Anna 2.m4a' }],
      });
    });

    it('trims the key, and leaves out what isn’t set', async () => {
      const { settings } = setUp('elevenlabs');
      settings.elevenLabsKey = '  test-key-elevenlabs\n';
      settings.languageHint = 'auto';
      useRecordingStore().numSpeakers = null;
      settings.zeroRetention = false;
      useGlossaryStore().clear();
      await start();
      expect(request().url).toBe(ELEVENLABS_URL);
      expect(request().headers).toEqual({ 'xi-api-key': 'test-key-elevenlabs' });
      expect(fields().map(([name]) => name)).toEqual([
        'model_id',
        'diarize',
        'timestamps_granularity',
        'tag_audio_events',
        'no_verbatim',
      ]);
    });

    it('tries again with the key as it is now and the options as they were', async () => {
      const { settings } = setUp('elevenlabs');
      await start();
      await request().respond(429, elevenLabs429);
      settings.elevenLabsKey = 'test-key-2';
      settings.languageHint = 'fr';
      useRecordingStore().numSpeakers = 5;
      settings.zeroRetention = false;
      useGlossaryStore().clear();
      await click('Try again');
      expect(requests()).toHaveLength(2);
      expect(request(1).headers).toEqual({ 'xi-api-key': 'test-key-2' });
      expect(request(1).url).toBe(request(0).url);
      expect(fields(1)).toEqual(fields(0));
    });

    it('sends nothing on Try again without a key, and says so', async () => {
      const { settings } = setUp('elevenlabs');
      await start();
      await request().respond(429, elevenLabs429);
      settings.elevenLabsKey = '  ';
      await click('Try again');
      expect(requests()).toHaveLength(1);
      expect(wrapper!.get('[role="status"]').text()).toBe(
        'Add your ElevenLabs API key in Settings.',
      );
      expect(buttons()).toEqual([]);
    });

    it.each([
      [401, elevenLabs401],
      [403, { detail: 'Forbidden' }],
    ])('offers no retry for a %i, also with Foundry set up', async (status, body) => {
      setUp('elevenlabs');
      await start();
      await request().respond(status, body);
      expect(useJobStore().status).toBe('error');
      expect(buttons()).toEqual([]);
    });

    it('cancels the request', async () => {
      setUp('elevenlabs');
      await start();
      await click('Cancel');
      expect(request().aborted).toBe(true);
      expect(buttons()).toEqual(['Start again']);
    });
  });

  describe('with Microsoft Foundry', () => {
    it('converts here, then sends to the user’s resource with its key, and nowhere else', async () => {
      setUp('foundry');
      await start();
      expect(sentTo('foundry_prepare')).toMatchObject([{ args: { token: TOKEN } }]);
      expect(requests()).toHaveLength(1);
      expect(new URL(request().url).host).toBe('contoso.cognitiveservices.azure.com');
      expect(request().headers).toEqual({ 'Ocp-Apim-Subscription-Key': 'test-key-foundry' });
      expect((request().body.get('audio') as File).name).toBe('audio.wav');
      expect(definition()).toMatchObject({ phraseList: { phrases: ['Oticon'] } });
      expect(definition().locales).toEqual([expect.stringMatching(/^de/)]);
      expect(textOf(request())).not.toMatch(/elevenlabs|Radeon|Anna|contoso-deployment/);
      expect(sentTo('stt_start')).toEqual([]);

      await request().respond(200, foundryReply);
      expect(useJobStore().status).toBe('done');
      expect(transcribed()).toContain('Guten Tag und willkommen');
      const doc = useTranscriptStore().doc!;
      expect(doc.request).toEqual({
        provider: 'foundry',
        model: 'MAI-Transcribe-2.5',
        languageHint: 'de',
        numSpeakers: null,
        zeroRetention: false,
        keyterms: ['Oticon'],
      });
      expect(JSON.stringify(doc)).not.toMatch(/contoso|test-key/);
      expect(sentTo('foundry_release')).toHaveLength(1);
    });

    it('tries again with the resource and key as they are now, also with another engine chosen', async () => {
      const { settings } = setUp('foundry');
      await start();
      await request().respond(429, foundryDaily);
      settings.setFoundryEndpoint('fabrikam');
      settings.foundryKey = 'test-key-2';
      settings.languageHint = 'fr';
      useGlossaryStore().clear();
      settings.setTranscriptionEngine('elevenlabs');
      await click('Try again');
      expect(requests()).toHaveLength(2);
      expect(new URL(request(1).url).host).toBe('fabrikam.cognitiveservices.azure.com');
      expect(request(1).headers).toEqual({ 'Ocp-Apim-Subscription-Key': 'test-key-2' });
      expect(definition(1)).toEqual(definition(0));
    });

    it('sends nothing on Try again once it isn’t set up, and offers it again once it is', async () => {
      const { settings } = setUp('foundry');
      await start();
      await request().respond(429, foundryDaily);
      settings.foundryKey = '';
      await click('Try again');
      expect(requests()).toHaveLength(1);
      expect(sentTo('foundry_prepare')).toHaveLength(1);
      expect(wrapper!.get('[role="status"]').text()).toBe('Set up Microsoft Foundry in Settings.');
      expect(buttons()).toEqual(['Open Settings']);
      settings.foundryKey = 'test-key-2';
      await flushPromises();
      expect(buttons()).toEqual(['Open Settings', 'Try again']);
      await click('Try again');
      expect(request(1).headers).toEqual({ 'Ocp-Apim-Subscription-Key': 'test-key-2' });
    });

    it.each<[number, unknown, string[]]>([
      // The network, the key and the endpoint can be put right, and the same request then works.
      [403, foundry403, ['Try again']],
      [401, foundry401, ['Open Settings', 'Try again']],
      [404, foundry404, ['Open Settings', 'Try again']],
      // The recording would be refused again.
      [400, foundry400, []],
    ])('after a %i offers what can help, while it is set up', async (status, body, offered) => {
      const { settings } = setUp('foundry');
      await start();
      await request().respond(status, body);
      expect(useJobStore().status).toBe('error');
      expect(buttons()).toEqual(offered);
      settings.foundryKey = '';
      await flushPromises();
      expect(buttons()).toEqual(offered.filter((b) => b !== 'Try again'));
    });

    it('cancels the conversion, and sends nothing', async () => {
      delete answers.foundry_prepare; // still converting
      setUp('foundry');
      await start();
      await click('Cancel');
      expect(sentTo('foundry_cancel')).toHaveLength(1);
      expect(requests()).toEqual([]);
    });
  });

  describe('on this computer', () => {
    it('runs on the chosen card, cleans the text up and sends nothing over the network', async () => {
      setUp('local');
      await start();
      expect(requests()).toEqual([]);
      expect(sentTo('foundry_prepare')).toEqual([]);
      expect(sentTo('stt_start')).toHaveLength(1);
      expect(sentTo('stt_start')[0]!.args).toMatchObject({ token: TOKEN, device: CARD });
      expect(JSON.stringify(sentTo('stt_start'))).not.toMatch(/test-key|contoso/);
      expect(useJobStore().status).toBe('done');
      expect(transcribed()).toBe('Hello.');
      expect(useTranscriptStore().doc?.request).toEqual({
        provider: 'local',
        model: 'nvidia-parakeet-nemotron-1',
        languageHint: 'de',
        numSpeakers: null,
        zeroRetention: false,
        keyterms: [],
      });
      expect(useJobStore().lastLocalRun?.timings).toEqual(LOCAL_RESULT.timings);
    });

    it('names no card for the processor, and keeps every word with the clean-up off', async () => {
      const { settings } = setUp('local');
      settings.setLocalDevice('cpu');
      settings.localTextCleanUp = false;
      await start();
      expect(sentTo('stt_start')[0]!.args).not.toHaveProperty('device');
      expect(transcribed()).toBe('Um hello.');
    });

    it('needs no key, and tries again with the card and clean-up as they were', async () => {
      const { settings } = setUp('local');
      settings.elevenLabsKey = '';
      settings.foundryKey = '';
      answers.stt_start = () => {
        throw { kind: 'engine', detail: 'stopped' };
      };
      await start();
      expect(buttons()).toEqual(['Try again']);
      settings.setLocalDevice('cpu');
      settings.localTextCleanUp = false;
      answers.stt_start = () => LOCAL_RESULT;
      await click('Try again');
      expect(sentTo('stt_start')).toHaveLength(2);
      expect(sentTo('stt_start')[1]!.args).toMatchObject({ device: CARD });
      expect(transcribed()).toBe('Hello.');
      expect(requests()).toEqual([]);
    });

    it('runs again on the processor after the card failed, then stays there for that run', async () => {
      const { settings } = setUp('local');
      answers.stt_start = ({ device }) => {
        throw { kind: device ? 'gpu' : 'engine', detail: 'stopped' };
      };
      await start();
      expect(buttons()).toEqual(['Try again', 'Try on the processor']);
      settings.localTextCleanUp = false;
      await click('Try on the processor');
      expect(sentTo('stt_start')[1]!.args).not.toHaveProperty('device');
      expect(buttons()).toEqual(['Try again']);
      answers.stt_start = () => LOCAL_RESULT;
      await click('Try again');
      expect(sentTo('stt_start')[2]!.args).not.toHaveProperty('device');
      expect(transcribed()).toBe('Hello.');
      // The choice in Settings is still the card.
      await start();
      expect(sentTo('stt_start')[3]!.args).toMatchObject({ device: CARD });
    });

    it('offers Settings alone when the speech models are gone, also with the other engines set up', async () => {
      setUp('local');
      answers.stt_start = () => {
        throw { kind: 'pack-missing', detail: 'gone' };
      };
      await start();
      expect(buttons()).toEqual(['Open Settings']);
    });

    it('cancels the run', async () => {
      delete answers.stt_start; // still transcribing
      setUp('local');
      await start();
      await click('Cancel');
      expect(sentTo('stt_cancel')).toHaveLength(1);
      expect(sentTo('stt_cancel')[0]!.args.runId).toBe(sentTo('stt_start')[0]!.args.runId);
    });
  });

  describe('what a run still needs', () => {
    const KEY = 'Add your ElevenLabs API key in Settings.';
    const SETUP = 'Set up Microsoft Foundry in Settings.';

    it('asks for the chosen engine’s own setup, whatever the others have', () => {
      const { settings } = setUp('elevenlabs');
      const missing = () =>
        useRecordingStore().missingRequirements.filter((m) => m === KEY || m === SETUP);
      expect(missing()).toEqual([]);
      settings.elevenLabsKey = ' ';
      expect(missing()).toEqual([KEY]);
      settings.setTranscriptionEngine('foundry');
      expect(missing()).toEqual([]);
      settings.foundryKey = ' ';
      expect(missing()).toEqual([SETUP]);
      settings.setTranscriptionEngine('local');
      expect(missing()).toEqual([]);
    });

    it('never sends a recording meant for Foundry anywhere else', async () => {
      const { settings, job } = setUp('foundry');
      settings.foundryKey = '';
      await start();
      expect(job.status).toBe('error');
      expect(requests()).toEqual([]);
      expect(sentTo('stt_start')).toEqual([]);
      // Once it is set up, the same screen can send it.
      settings.foundryKey = 'test-key-foundry';
      await flushPromises();
      await click('Try again');
      expect(new URL(request().url).host).toBe('contoso.cognitiveservices.azure.com');
    });
  });
});
