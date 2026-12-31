// From Settings to the request, for every language model provider: the stores run through the real factories
// (`providers/index.ts`) and the real adapters, with only the network and Gemma's bridge faked. The stores' own specs
// replace the factories, so only these notice a key, a model, a deployment or a card that goes to the wrong place.
import 'fake-indexeddb/auto';
import { createPinia, setActivePinia } from 'pinia';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { LlmProviderId, TranscriptDoc } from '../domain/transcript';
import type { SessionSummaryFile } from '../domain/summary';
import { setLocalLlmBridgeForTests } from '../providers/index';
import { claudeBaseUrl } from '../providers/foundry/resource';
import { LOCAL_MODEL } from '../providers/llm/models';
import { clearCorpusCache } from '../storage/corpusCache';
import { clearLastTranscript, saveTranscriptLink } from '../storage/idb';
import { resetKeysForTests } from '../storage/secrets';
import { agentMessage, textBlock } from '../testing/agent';
import { claudeSse } from '../testing/claudeSse';
import { rememberFolder, resetFolderMocks } from '../testing/folderMocks';
import { setUpFoundry, TEST_DEPLOYMENT } from '../testing/foundry';
import { geminiSse, geminiSseEvents } from '../testing/geminiSse';
import { LocalLlmError } from '../providers/llm/local/bridge';
import { fakeLlmBridge, textTokens, type FakeLlmBridge } from '../testing/localLlmBridge';
import { memoryFolder } from '../testing/memoryFolder';
import { makeProjectFile, projectFiles, summaryPath } from '../testing/projectSeed';
import { makeProjectSession, makeSessionText, openForTest } from '../testing/projectSessions';
import { summaryReplyForInput } from '../testing/summary';
import { makeDoc, withTranslation } from '../testing/transcriptDoc';
import { DEFAULT_GEMINI, STRONG_CLAUDE, STRONG_FOUNDRY } from '../testing/modelRoles';
import { useChatStore, type ChatAssistantMessage } from './chat';
import { usePipelineStore } from './pipeline';
import { useProjectStore } from './project';
import { useSettingsStore } from './settings';
import { useTranscriptStore } from './transcript';
import { useTranslationStore } from './translation';

vi.mock('../storage/folder', async (importOriginal) =>
  (await import('../testing/folderMocks')).mockFolderModule(await importOriginal()),
);

// The project models are listed when their module loads, so the desktop app's need this before any import.
vi.hoisted(() => vi.stubGlobal('__DESKTOP__', true));

const CARD = { name: 'NVIDIA GeForce RTX 2070 SUPER', nth: 1 };
const ANTHROPIC_URL = 'https://api.anthropic.com/v1/messages';
const GEMINI_URL = 'https://generativelanguage.googleapis.com/';

interface Sent {
  url: string;
  /** Every header that could carry a key. */
  keys: { anthropic: string | null; google: string | null; bearer: string | null };
  /** The model a request names: in its body for Claude, in its address for Gemini. */
  model: string;
  input: string;
}

/** The text of the last thing the user said, in either API's request. */
function inputOf(body: Record<string, unknown>): string {
  if (Array.isArray(body.messages)) {
    const { content } = body.messages.at(-1) as { content: string };
    return content;
  }
  const { parts } = (body.contents as { parts: { text: string }[] }[]).at(-1)!;
  return parts.map((p) => p.text).join('');
}

/** Answers every request with `reply`, in the API's own format, and keeps what was sent. */
function fakeNetwork(reply: (input: string) => string): Sent[] {
  const sent: Sent[] = [];
  vi.stubGlobal('fetch', async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = input instanceof Request ? input.url : String(input);
    const headers = new Headers(init?.headers);
    const body = JSON.parse(String(init?.body)) as Record<string, unknown>;
    const gemini = url.startsWith(GEMINI_URL);
    const request: Sent = {
      url: url.split('?')[0]!,
      keys: {
        anthropic: headers.get('x-api-key'),
        google: headers.get('x-goog-api-key'),
        bearer: headers.get('authorization'),
      },
      model: gemini ? (/models\/([^:]+):/.exec(url)?.[1] ?? '') : String(body.model),
      input: inputOf(body),
    };
    sent.push(request);
    const text = reply(request.input);
    const stream = gemini
      ? geminiSse({
          candidates: [{ content: { role: 'model', parts: [{ text }] }, finishReason: 'STOP' }],
          usageMetadata: { promptTokenCount: 10, candidatesTokenCount: 10 },
        })
      : claudeSse(agentMessage([textBlock(text)]));
    return new Response(stream, { headers: { 'content-type': 'text/event-stream' } });
  });
  return sent;
}

let bridge: FakeLlmBridge;

/** Gemma answers once with `text`, after loading. */
function gemmaAnswers(text: string): void {
  bridge.replies.push({ events: [{ event: 'loading' }], tokens: textTokens(text) });
}

const gemmaInput = () => (bridge.requests[0]?.request.segments ?? []).map((s) => s.text).join('');

interface Case {
  id: LlmProviderId;
  /** The project model, as Settings saves it. */
  projectModel: string;
  /** The model that work records. */
  model: string;
  /** What the one request must be: `null` for Gemma, which sends nothing. */
  sent: Omit<Sent, 'input'> | null;
}

const NO_KEYS = { anthropic: null, google: null, bearer: null };
const CASES: Case[] = [
  {
    id: 'claude',
    projectModel: STRONG_CLAUDE.id,
    model: STRONG_CLAUDE.id,
    sent: {
      url: ANTHROPIC_URL,
      keys: { ...NO_KEYS, anthropic: 'test-key-claude' },
      model: STRONG_CLAUDE.id,
    },
  },
  {
    id: 'gemini',
    projectModel: DEFAULT_GEMINI.id,
    model: DEFAULT_GEMINI.id,
    sent: {
      url: `${GEMINI_URL}v1beta/models/${DEFAULT_GEMINI.id}:streamGenerateContent`,
      keys: { ...NO_KEYS, google: 'test-key-gemini' },
      model: DEFAULT_GEMINI.id,
    },
  },
  {
    id: 'foundry',
    projectModel: STRONG_FOUNDRY.projectId,
    model: STRONG_FOUNDRY.id,
    sent: {
      url: `${claudeBaseUrl('contoso')}/v1/messages`,
      keys: { ...NO_KEYS, anthropic: 'test-key-foundry' },
      model: TEST_DEPLOYMENT,
    },
  },
  { id: 'local', projectModel: LOCAL_MODEL.id, model: LOCAL_MODEL.id, sent: null },
];

/** Every provider is set up, so what goes to the wrong one shows. The keys have spaces, as pasted ones do. */
function setUpAll() {
  const settings = useSettingsStore();
  settings.setKey('claude', ' test-key-claude ');
  settings.setKey('gemini', ' test-key-gemini ');
  setUpFoundry(settings, STRONG_FOUNDRY.id);
  settings.setLlmDevice(CARD);
  return settings;
}

/** The one request went where `expected` says, and nowhere else. */
function expectSent({ sent: expected }: Case, sent: Sent[]): void {
  if (expected) {
    expect(sent.map(({ input: _, ...request }) => request)).toEqual([expected]);
    expect(bridge.requests).toEqual([]);
  } else {
    expect(sent).toEqual([]);
    expect(bridge.requests.map((r) => r.device)).toEqual([CARD]);
  }
}

const translationOf = (doc: TranscriptDoc) =>
  JSON.stringify({ translations: doc.turns.map((t) => ({ id: t.id, text: `EN ${t.id}` })) });

function seedChat() {
  const project = useProjectStore();
  const text = makeSessionText(1);
  openForTest(project, makeProjectFile());
  project.corpus = [text];
  project.sessions = [makeProjectSession(text)];
  project.saveChat = vi.fn(async (file) => ({
    file,
    name: 'chat.chat.json',
    stat: { size: 1, lastModified: 1 },
  }));
}

const lastAnswer = () => useChatStore().messages.at(-1) as ChatAssistantMessage;

beforeEach(async () => {
  vi.stubGlobal('__DESKTOP__', true);
  resetFolderMocks();
  localStorage.clear();
  sessionStorage.clear();
  resetKeysForTests();
  await clearCorpusCache();
  await clearLastTranscript();
  await saveTranscriptLink(null);
  setActivePinia(createPinia());
  bridge = fakeLlmBridge();
  setLocalLlmBridgeForTests(bridge);
});

afterEach(() => {
  usePipelineStore().$dispose();
  useTranslationStore().$dispose();
  useTranscriptStore().$dispose();
  setLocalLlmBridgeForTests(null);
  vi.unstubAllGlobals();
});

describe('a request from Settings to the provider', () => {
  it.each(CASES)('$id translates a transcript', async (c) => {
    setUpAll();
    const doc = makeDoc();
    await useTranscriptStore().setDoc(doc);
    const sent = fakeNetwork(() => translationOf(doc));
    gemmaAnswers(translationOf(doc));
    const store = useTranslationStore();
    const waits: unknown[] = [];
    const stop = store.$subscribe(() => waits.push(store.gemma), { flush: 'sync' });
    await store.start(c.id, c.model);
    stop();

    expect(store.error).toBeNull();
    expectSent(c, sent);
    expect(useTranscriptStore().doc?.translations.en).toMatchObject({
      provider: c.id,
      model: c.model,
      texts: { t1: 'EN t1' },
    });
    // Only Gemma says what it waits for.
    expect(waits.includes('loading')).toBe(c.id === 'local');
    expect(store.gemma).toBeNull();
  });

  it.each(CASES)('$id summarises a session', async (c) => {
    const settings = setUpAll();
    settings.projectModel = c.projectModel;
    const doc = withTranslation(makeDoc());
    const folder = memoryFolder('P', projectFiles([doc]));
    rememberFolder(folder);
    await useProjectStore().init();
    const sent = fakeNetwork((input) => JSON.stringify(summaryReplyForInput(input)));
    // Gemma's reply is scripted before its request, so its quotes aren't checked here: none is given.
    gemmaAnswers(JSON.stringify(summaryReplyForInput('', { themes: [], respondents: [] })));
    const pipeline = usePipelineStore();
    await pipeline.summarise([doc.id]);

    expect(pipeline.failureFor(doc.id)).toBeNull();
    expectSent(c, sent);
    const file = JSON.parse(folder.text(summaryPath(doc))!) as SessionSummaryFile;
    expect(file).toMatchObject({ provider: c.id, model: c.model });
  });

  it.each(CASES)('$id answers a chat question, and compacts', async (c) => {
    const settings = setUpAll();
    settings.projectModel = c.projectModel;
    settings.agentEffort = 'low'; // Gemma answers without a thought
    seedChat();
    const sent = fakeNetwork(() => 'At night.');
    gemmaAnswers('At night.');
    const chat = useChatStore();
    await chat.ask('Who charges?');

    expect(lastAnswer()).toMatchObject({ status: 'done', text: 'At night.', error: null });
    // The chat keeps the project model's id, which says where the model runs.
    expect(chat.model).toBe(c.projectModel);
    expect(lastAnswer().model).toBe(c.projectModel);
    expectSent(c, sent);
    expect(c.sent ? sent[0]!.input : gemmaInput()).toContain('Who charges?');

    // `/compact` continues the conversation, which only works on the model that made it.
    gemmaAnswers('A summary.');
    await chat.compact();
    expect(chat.messages.at(-1)).toMatchObject({ role: 'compaction', status: 'done' });
    if (c.sent) expect(sent[1]).toMatchObject(c.sent);
    else expect(bridge.requests.map((r) => r.device)).toEqual([CARD, CARD]);
  });
});

describe('a failure in the middle of the queue', () => {
  /** A reply that ends with a rate limit part-way, which the SDKs don't retry. Each event is a network read of its own. */
  function rateLimited(gemini: boolean): ReadableStream<Uint8Array> {
    const message = 'Slow down.';
    const events = gemini
      ? geminiSseEvents(
          { candidates: [{ content: { role: 'model', parts: [{ text: '{' }] } }] },
          { error: { code: 429, status: 'RESOURCE_EXHAUSTED', message } },
        )
      : [
          claudeSse(agentMessage([textBlock('{')]), {
            error: { type: 'rate_limit_error', message },
          }),
        ];
    const encoder = new TextEncoder();
    return new ReadableStream({
      pull(controller) {
        const next = events.shift();
        if (next === undefined) controller.close();
        else controller.enqueue(encoder.encode(next));
      },
    });
  }

  // Only the provider knows whether the next session would fail too (audit DES-1).
  it.each([
    ['claude', false],
    ['gemini', true],
    ['foundry', true],
    ['local', true],
  ] as const)(
    '%s: a rate limit, or Gemma without memory, stops the queue: %s',
    async (id, stops) => {
      const c = CASES.find((one) => one.id === id)!;
      setUpAll().projectModel = c.projectModel;
      const docs = ['s1', 's2'].map((name) => ({ ...withTranslation(makeDoc()), id: name }));
      rememberFolder(memoryFolder('P', projectFiles(docs)));
      await useProjectStore().init();
      let asked = 0;
      vi.stubGlobal('fetch', async () => {
        asked += 1;
        return new Response(rateLimited(id === 'gemini'), {
          headers: { 'content-type': 'text/event-stream' },
        });
      });
      const full = () => new LocalLlmError('memory', 'out of memory');
      bridge.replies.push({ error: full() }, { error: full() });
      const pipeline = usePipelineStore();
      await pipeline.summarise(['s1', 's2']);

      expect(id === 'local' ? bridge.requests.length : asked).toBe(stops ? 1 : 2);
      expect(pipeline.failureFor('s1')?.error.kind).toBe(id === 'local' ? 'server' : 'rate_limit');
      expect(pipeline.statusOf('s2')).toBe(stops ? 'none' : 'failed');
      expect(pipeline.stopped !== null).toBe(stops);
    },
  );
});

describe('a provider that can’t be asked', () => {
  const UNREADY: [LlmProviderId, string, string][] = [
    ['claude', STRONG_CLAUDE.id, 'Enter your Claude API key first.'],
    ['gemini', DEFAULT_GEMINI.id, 'Enter your Gemini API key first.'],
    ['foundry', STRONG_FOUNDRY.id, 'Set up Microsoft Foundry in Settings first.'],
  ];

  it.each(UNREADY)(
    '%s: translation says what is missing, and sends nothing',
    async (id, model, message) => {
      const sent = fakeNetwork(() => '');
      await useTranscriptStore().setDoc(makeDoc());
      const store = useTranslationStore();
      await store.start(id, model);
      expect(store.error).toMatchObject({ kind: 'validation', userMessage: message });
      expect(sent).toEqual([]);
    },
  );

  it.each(UNREADY)(
    '%s: the pipeline says what is missing, and sends nothing',
    async (id, model, message) => {
      const sent = fakeNetwork(() => '');
      useSettingsStore().projectModel = id === 'foundry' ? `foundry:${model}` : model;
      const doc = withTranslation(makeDoc());
      rememberFolder(memoryFolder('P', projectFiles([doc])));
      await useProjectStore().init();
      const pipeline = usePipelineStore();
      await pipeline.summarise([doc.id]);
      expect(pipeline.stopped).toMatchObject({ kind: 'auth', userMessage: message });
      expect(sent).toEqual([]);
    },
  );

  it('the web build never sends work meant for Gemma anywhere else', async () => {
    setUpAll();
    vi.stubGlobal('__DESKTOP__', false);
    const sent = fakeNetwork(() => '');
    await useTranscriptStore().setDoc(makeDoc());
    const store = useTranslationStore();
    await store.start('local', LOCAL_MODEL.id);
    expect(store.status).toBe('error');
    expect(sent).toEqual([]);
    expect(bridge.requests).toEqual([]);
  });

  it('the web build sends work meant for Foundry only there', async () => {
    vi.stubGlobal('__DESKTOP__', false);
    setUpAll();
    const c = CASES.find((one) => one.id === 'foundry')!;
    const doc = makeDoc();
    await useTranscriptStore().setDoc(doc);
    const sent = fakeNetwork(() => translationOf(doc));
    const store = useTranslationStore();
    await store.start(c.id, c.model);
    expect(store.error).toBeNull();
    expectSent(c, sent);
  });

  it.each(UNREADY)(
    '%s: a chat question says what is missing, and sends nothing',
    async (id, model, message) => {
      seedChat();
      useSettingsStore().projectModel = id === 'foundry' ? `foundry:${model}` : model;
      const sent = fakeNetwork(() => 'At night.');
      await useChatStore().ask('Who charges?');
      expect(lastAnswer()).toMatchObject({ status: 'error', error: { userMessage: message } });
      expect(sent).toEqual([]);
    },
  );
});
