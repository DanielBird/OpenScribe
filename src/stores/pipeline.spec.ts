import 'fake-indexeddb/auto';
import { flushPromises } from '@vue/test-utils';
import { createPinia, setActivePinia } from 'pinia';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { toSessionText } from '../domain/corpus/sessionText';
import { briefHash } from '../domain/project';
import type { SessionSummaryFile } from '../domain/summary';
import type { TranscriptDoc } from '../domain/transcript';
import { needsTranslation, staleTurnIds } from '../domain/translation';
import { ProviderError } from '../providers/errors';
import { setLlmProviderFactoryForTests } from '../providers/index';
import type { FoundryClaudeSetup } from '../providers/foundry/types';
import type { LocalLlmSetup } from '../providers/llm/local/provider';
import type { LlmProvider, StructuredRequest } from '../providers/llm/types';
import { clearCorpusCache } from '../storage/corpusCache';
import { clearLastTranscript, saveTranscriptLink } from '../storage/idb';
import { resetKeysForTests } from '../storage/secrets';
import { setUpFoundry, TEST_DEPLOYMENT } from '../testing/foundry';
import { askedFor } from '../testing/llmSetup';
import { folderMocks, pickNext, rememberFolder, resetFolderMocks } from '../testing/folderMocks';
import { memoryFolder, type MemoryFolder } from '../testing/memoryFolder';
import {
  projectFiles,
  projectFileText,
  summaryFileText,
  summaryPath,
  TEST_BRIEF,
  transcriptFileText,
  transcriptPath,
} from '../testing/projectSeed';
import { summaryReplyForInput } from '../testing/summary';
import {
  makeDoc,
  makeLargeDoc,
  withEditedTurn,
  withSourceHashes,
  withTranslation,
} from '../testing/transcriptDoc';
import { PIPELINE_MESSAGES, usePipelineStore, usesModel } from './pipeline';
import { useProjectStore } from './project';
import { NO_FOUNDRY_DEPLOYMENT } from './llmRequest';
import { useSettingsStore } from './settings';
import { useTranscriptStore } from './transcript';

vi.mock('../storage/folder', async (importOriginal) =>
  (await import('../testing/folderMocks')).mockFolderModule(await importOriginal()),
);

interface Request {
  schemaName: string;
  input: string;
  provider: string;
  model: string;
  apiKey: string;
}

/** Called for each request; return a reply, throw, or return `undefined` for the default reply. */
type Respond = (req: StructuredRequest<unknown>, n: number) => unknown;

/**
 * Claude, faked: translations come back as "EN <id>", summaries quote the turns they were sent, unless `respond`
 * says otherwise. `writesAt` records how many files had been written when each request was made.
 */
function fakeClaude(folder: MemoryFolder | null = null) {
  const requests: Request[] = [];
  const writesAt: number[] = [];
  const state: {
    respond: Respond | null;
    local: LocalLlmSetup | undefined;
    foundry: FoundryClaudeSetup | undefined;
  } = { respond: null, local: undefined, foundry: undefined };
  setLlmProviderFactoryForTests((llm): LlmProvider => {
    const { id, apiKey, model } = askedFor(llm);
    state.local = llm.id === 'local' ? llm.setup : undefined;
    state.foundry = llm.id === 'foundry' ? llm.setup : undefined;
    return {
      id,
      model,
      async generateStructured<T>(req: StructuredRequest<T>): Promise<T> {
        const n =
          requests.push({
            schemaName: req.schemaName,
            input: req.input,
            provider: id,
            model,
            apiKey,
          }) - 1;
        writesAt.push(folder?.writes.length ?? 0);
        const custom = state.respond
          ? await state.respond(req as StructuredRequest<unknown>, n)
          : undefined;
        if (custom !== undefined) return custom as T;
        if (req.schemaName === 'translation_batch') {
          const { segments } = JSON.parse(req.input) as { segments: { id: string }[] };
          return { translations: segments.map((s) => ({ id: s.id, text: `EN ${s.id}` })) } as T;
        }
        return summaryReplyForInput(req.input) as T;
      },
    };
  });
  return { requests, writesAt, state };
}

/** A request that waits until the test lets it go. */
function held() {
  let release!: (reply?: unknown) => void;
  let fail!: (err: unknown) => void;
  const promise = new Promise<unknown>((resolve, reject) => {
    release = resolve;
    fail = reject;
  });
  return { promise, release, fail };
}

const english = (id: string, n = 1): TranscriptDoc => {
  const base = makeDoc();
  return {
    ...base,
    id,
    source: { ...base.source, fileName: `P0${n} english.m4a`, lastModified: Date.UTC(2026, 8, n) },
    result: { ...base.result, languageCode: 'eng' },
  };
};

const german = (id: string, n = 1, base = makeDoc()): TranscriptDoc => ({
  ...base,
  id,
  source: { ...base.source, fileName: `P0${n} german.m4a`, lastModified: Date.UTC(2026, 8, n) },
});

const fileJson = <T>(folder: MemoryFolder, path: string): T => JSON.parse(folder.text(path)!) as T;

const summaryOf = (folder: MemoryFolder, doc: TranscriptDoc) =>
  fileJson<SessionSummaryFile>(folder, summaryPath(doc));

const docOf = (folder: MemoryFolder, doc: TranscriptDoc) =>
  fileJson<{ doc: TranscriptDoc }>(folder, transcriptPath(doc)).doc;

async function readyProject(folder: MemoryFolder) {
  rememberFolder(folder);
  const project = useProjectStore();
  await project.init();
  expect(project.status).toBe('ready');
  return project;
}

const beforeUnloadPrevented = () => {
  const event = new Event('beforeunload', { cancelable: true });
  window.dispatchEvent(event);
  return event.defaultPrevented;
};

beforeEach(async () => {
  resetFolderMocks();
  localStorage.clear();
  sessionStorage.clear();
  resetKeysForTests();
  await clearCorpusCache();
  await clearLastTranscript();
  await saveTranscriptLink(null);
  setActivePinia(createPinia());
  useSettingsStore().claudeKey = 'test-key';
});

afterEach(() => {
  setLlmProviderFactoryForTests(null);
  usePipelineStore().$dispose();
  useTranscriptStore().$dispose();
  useProjectStore().$dispose();
});

describe('trying again after a failure (BUG-4)', () => {
  const busy = () => {
    throw new ProviderError('server', 'Claude is busy. Try again.');
  };
  const translated = (id = 's1') => withSourceHashes(withTranslation(german(id)));

  it('translates a turn that was edited since, then summarises', async () => {
    const doc = translated();
    const folder = memoryFolder('P', projectFiles([doc]));
    const claude = fakeClaude(folder);
    await readyProject(folder);
    const pipeline = usePipelineStore();
    const transcript = useTranscriptStore();
    claude.state.respond = busy;
    await pipeline.summarise([doc.id]);
    await transcript.openFromProject(doc.id);
    transcript.editTurnText('t2', 'Ganz anders.');

    claude.state.respond = null;
    const before = claude.requests.length;
    await pipeline.summarise([doc.id]);
    expect(claude.requests.slice(before).map((r) => r.schemaName)).toEqual([
      'translation_batch',
      'session_summary',
    ]);
    expect(pipeline.statusOf(doc.id)).toBe('ok');
  });

  it('does the same when the translation was already done before the failure', async () => {
    const folder = memoryFolder('P', projectFiles([]));
    const claude = fakeClaude(folder);
    await readyProject(folder);
    const doc = german('de-1');
    const transcript = useTranscriptStore();
    await transcript.setDoc(doc);
    claude.state.respond = (req) => (req.schemaName === 'session_summary' ? busy() : undefined);
    const pipeline = usePipelineStore();
    await pipeline.addCurrentTranscript({ summarise: true });
    expect(pipeline.failureFor(doc.id)).toMatchObject({ step: 'summarise' });
    transcript.editTurnText('t2', 'Ganz anders.');

    claude.state.respond = null;
    await pipeline.resume();
    expect(pipeline.statusOf(doc.id)).toBe('ok');
  });

  it("is over once a colleague's summary arrives, which Summarise all leaves alone", async () => {
    const doc = translated();
    const folder = memoryFolder('P', projectFiles([doc]));
    const claude = fakeClaude(folder);
    const project = await readyProject(folder);
    const pipeline = usePipelineStore();
    claude.state.respond = busy;
    await pipeline.summarise([doc.id]);
    await project.refresh();
    expect(pipeline.statusOf(doc.id)).toBe('failed');
    folder.put(summaryPath(doc), summaryFileText(doc, { model: 'theirs' }));
    await project.refresh();
    expect(pipeline.failureFor(doc.id)).toBeNull();
    expect(pipeline.statusOf(doc.id)).toBe('ok');
    expect(pipeline.summariseAllIds).toEqual([]);
  });

  it('stays failed while the summary is the one that was there before', async () => {
    const doc = translated();
    const folder = memoryFolder('P', {
      ...projectFiles([doc]),
      [summaryPath(doc)]: summaryFileText(doc),
    });
    const claude = fakeClaude(folder);
    const project = await readyProject(folder);
    const pipeline = usePipelineStore();
    claude.state.respond = busy;
    await pipeline.summarise([doc.id]);
    // Edited by hand elsewhere: the same summary.
    const same = JSON.parse(folder.text(summaryPath(doc))!) as SessionSummaryFile;
    folder.put(
      summaryPath(doc),
      JSON.stringify({ ...same, summary: { ...same.summary, title: 'By hand' } }),
    );
    await project.refresh();
    expect(pipeline.statusOf(doc.id)).toBe('failed');
  });

  it("keeps English corrected since, over the failed translation's", async () => {
    const doc = withEditedTurn(translated(), 't2', 'Ganz anders.');
    const folder = memoryFolder('P', projectFiles([doc]));
    const claude = fakeClaude(folder);
    await readyProject(folder);
    const pipeline = usePipelineStore();
    const transcript = useTranscriptStore();
    // Translated, but not saved: the texts are kept for the next try.
    claude.state.respond = () => {
      folder.failOn(transcriptPath(doc), 'io');
      return undefined;
    };
    await pipeline.summarise([doc.id]);
    expect(pipeline.failureFor(doc.id)?.partial?.texts.t1).toBe('EN t1');
    folder.failOn(transcriptPath(doc), null);
    claude.state.respond = null;
    await transcript.openFromProject(doc.id);
    const before = claude.requests.length;
    await pipeline.resume();
    expect(claude.requests.slice(before).map((r) => r.schemaName)).toEqual(['session_summary']);
    // t1's English was current all along; only t2 needed the new one.
    expect(docOf(folder, doc).translations.en?.texts).toMatchObject({
      t1: doc.translations.en!.texts.t1,
      t2: 'EN t2',
    });
  });
});

describe('while another project is being opened', () => {
  it("never writes into it, and doesn't list it under the old name", async () => {
    const doc = english('e');
    const a = memoryFolder('A', projectFiles([doc]));
    const b = memoryFolder('B', projectFiles([], { id: 'b', name: 'B' }));
    const claude = fakeClaude(a);
    const project = await readyProject(a);
    const pipeline = usePipelineStore();
    const reply = held();
    claude.state.respond = () => reply.promise;
    const run = pipeline.summarise([doc.id]);
    await vi.waitFor(() => expect(claude.requests).toHaveLength(1));

    // A rescan is rereading A's changed project file as B is opened.
    a.put('describe-project.json', projectFileText({ name: 'A, renamed' }));
    const releaseA = a.hold();
    const rescan = project.refresh();
    await flushPromises();
    // Remembering B's folder takes a while, and so does reading it.
    let saved!: () => void;
    folderMocks.saveGate = new Promise((resolve) => (saved = resolve));
    pickNext(b);
    const opening = project.openProject();
    await flushPromises();
    releaseA();
    await rescan;
    reply.release();
    await run;
    saved();
    await opening;

    expect(project.project?.name).toBe('B');
    expect(b.writes).toEqual([]);
    const names = folderMocks.recent.map((r) => [r.projectName, r.handle.name]);
    expect(names).toContainEqual(['B', 'B']);
    expect(names).not.toContainEqual(['A, renamed', 'B']);
  });

  it('refuses writes from the moment the folder changes', async () => {
    const doc = english('e');
    const a = memoryFolder('A', projectFiles([doc]));
    const b = memoryFolder('B', projectFiles([german('b')], { id: 'b', name: 'B' }));
    const project = await readyProject(a);
    // The first read (is it a project?) goes through; the load waits for the session.
    let release = () => {};
    const readText = b.readText.bind(b);
    b.readText = async (path) => {
      const read = await readText(path);
      release = b.hold();
      return read;
    };
    pickNext(b);
    const opening = project.openProject();
    await vi.waitFor(() => expect(project.status).toBe('loading'));
    await expect(project.addSessionTranscript(german('new'))).rejects.toMatchObject({
      kind: 'permission',
    });
    const { project: file, projectStat } = project;
    expect(await project.saveBrief('A', file!.brief, projectStat!)).toMatchObject({ ok: false });
    b.readText = readText;
    release();
    await opening;
    expect(b.writes).toEqual([]);
  });
});

describe("a summary that can't be read", () => {
  const doc = english('e');

  it('is not taken for missing: nothing summarises over it, and it is back once it can be read', async () => {
    const hand = summaryFileText(doc, { model: 'by hand' });
    const folder = memoryFolder('P', { ...projectFiles([doc]), [summaryPath(doc)]: hand });
    folder.failOn(summaryPath(doc), 'offline');
    const claude = fakeClaude(folder);
    const project = await readyProject(folder);
    const pipeline = usePipelineStore();
    expect(pipeline.statusOf(doc.id)).toBe('unreadable');
    expect(pipeline.summariseAllIds).toEqual([]);
    folder.failOn(summaryPath(doc), null);
    await pipeline.summarise([doc.id]);
    expect(claude.requests).toEqual([]);
    expect(folder.text(summaryPath(doc))).toBe(hand);

    await project.refresh();
    expect(pipeline.statusOf(doc.id)).toBe('ok');
  });

  it("isn't replaced when it was written by a newer build", async () => {
    const newer = JSON.stringify({ kind: 'describe.summary', schemaVersion: 2 });
    const folder = memoryFolder('P', { ...projectFiles([doc]), [summaryPath(doc)]: newer });
    await readyProject(folder);
    expect(usePipelineStore().statusOf(doc.id)).toBe('unreadable');
    expect(usePipelineStore().summariseAllIds).toEqual([]);
  });

  it('refuses before the request when a file arrived since the last look', async () => {
    const folder = memoryFolder('P', projectFiles([doc]));
    const claude = fakeClaude(folder);
    const project = await readyProject(folder);
    const pipeline = usePipelineStore();
    const theirs = summaryFileText(doc, { model: 'theirs' });
    folder.put(summaryPath(doc), theirs);
    await pipeline.summarise([doc.id]);
    expect(claude.requests).toEqual([]);
    expect(pipeline.failureFor(doc.id)?.error.kind).toBe('changed');
    expect(folder.text(summaryPath(doc))).toBe(theirs);
    // Once it has been read, Summarise all has nothing to do there.
    await project.refresh();
    expect(pipeline.summariseAllIds).toEqual([]);
  });

  it('refuses the save when a file arrived during the request', async () => {
    const folder = memoryFolder('P', projectFiles([doc]));
    const claude = fakeClaude(folder);
    await readyProject(folder);
    const theirs = summaryFileText(doc, { model: 'theirs' });
    claude.state.respond = () => {
      folder.put(summaryPath(doc), theirs);
      return undefined;
    };
    await usePipelineStore().summarise([doc.id]);
    expect(folder.text(summaryPath(doc))).toBe(theirs);
  });
});

describe('a summary that changed since it was read (D79)', () => {
  const doc = english('e');
  const theirs = summaryFileText(doc, { model: 'their edit, longer' });
  const withSummary = () => ({
    ...projectFiles([doc]),
    [summaryPath(doc)]: summaryFileText(doc, { model: 'first' }),
  });

  it("isn't regenerated over: no request, and Try again works once it has been read", async () => {
    const folder = memoryFolder('P', withSummary());
    const claude = fakeClaude(folder);
    const project = await readyProject(folder);
    const pipeline = usePipelineStore();
    folder.put(summaryPath(doc), theirs);
    await pipeline.summarise([doc.id]);
    expect(claude.requests).toEqual([]);
    expect(pipeline.failureFor(doc.id)?.error.kind).toBe('changed');
    expect(folder.text(summaryPath(doc))).toBe(theirs);

    await project.refresh();
    expect(project.session(doc.id)?.summary?.model).toBe('their edit, longer');
    await pipeline.summarise([doc.id]);
    expect(pipeline.failureFor(doc.id)).toBeNull();
    expect(summaryOf(folder, doc).model).not.toBe('their edit, longer');
  });

  it('is kept when the change came during the request', async () => {
    const folder = memoryFolder('P', withSummary());
    const claude = fakeClaude(folder);
    await readyProject(folder);
    claude.state.respond = () => {
      folder.put(summaryPath(doc), theirs);
      return undefined;
    };
    await usePipelineStore().summarise([doc.id]);
    expect(claude.requests).toHaveLength(1);
    expect(folder.text(summaryPath(doc))).toBe(theirs);
  });

  it('is written anew when its file was deleted', async () => {
    const folder = memoryFolder('P', withSummary());
    fakeClaude(folder);
    await readyProject(folder);
    folder.remove(summaryPath(doc));
    await usePipelineStore().summarise([doc.id]);
    expect(usePipelineStore().failureFor(doc.id)).toBeNull();
    expect(summaryOf(folder, doc).sessionId).toBe(doc.id);
  });
});

describe('a session that is in two projects', () => {
  it("uses the open project's files, not the other project's transcript on Output", async () => {
    const inA = german('same');
    const inB: TranscriptDoc = {
      ...inA,
      turns: inA.turns.map((t, i) => (i === 0 ? { ...t, text: 'Nur in B.' } : t)),
    };
    const a = memoryFolder('A', projectFiles([inA]));
    const b = memoryFolder('B', projectFiles([inB], { id: 'b', name: 'B' }));
    const claude = fakeClaude(b);
    const project = await readyProject(a);
    const transcript = useTranscriptStore();
    await transcript.openFromProject(inA.id);
    pickNext(b);
    await project.openProject();
    expect(project.status).toBe('ready');
    await usePipelineStore().summarise([inB.id]);

    expect(claude.requests[0]!.input).toContain('Nur in B.');
    expect(docOf(b, inB).translations.en?.texts.t1).toBe('EN t1');
    expect(summaryOf(b, inB).transcriptHash).toBe(toSessionText(docOf(b, inB)).transcriptHash);
    expect(a.writes).toEqual([]);
    expect(transcript.doc?.translations.en).toBeUndefined();
  });
});

describe('needsTranslation', () => {
  it('is true for a German or French transcript without English text', () => {
    expect(needsTranslation(makeDoc())).toBe(true);
    expect(needsTranslation(withTranslation(makeDoc()))).toBe(false);
    expect(needsTranslation(english('e'))).toBe(false);
  });

  it('is true for an English transcript only once a translated turn changed (D68)', () => {
    const translated = withSourceHashes(withTranslation(english('e')));
    expect(needsTranslation(translated)).toBe(false);
    expect(needsTranslation(withEditedTurn(translated, 't2', 'Danke.'))).toBe(true);
  });

  it('is true when a turn changed since it was translated (D39)', () => {
    const translated = withSourceHashes(withTranslation(makeDoc()));
    expect(needsTranslation(translated)).toBe(false);
    expect(needsTranslation(withEditedTurn(translated, 't2', 'Danke.'))).toBe(true);
    // A translation from before D39 doesn't say what it was made from: it counts as current.
    expect(needsTranslation(withEditedTurn(withTranslation(makeDoc()), 't2', 'Danke.'))).toBe(
      false,
    );
  });
});

describe('Add to project', () => {
  it('saves an English transcript first, then summarises it, and links it', async () => {
    const folder = memoryFolder('P', projectFiles([], { brief: TEST_BRIEF }));
    const claude = fakeClaude(folder);
    await readyProject(folder);
    const transcript = useTranscriptStore();
    const doc = english('en-1');
    await transcript.setDoc(doc);
    const pipeline = usePipelineStore();

    await pipeline.addCurrentTranscript({ summarise: true });

    expect(claude.requests.map((r) => r.schemaName)).toEqual(['session_summary']);
    // The transcript was in the folder before the request was made.
    expect(claude.writesAt).toEqual([1]);
    expect(folder.writes).toEqual([transcriptPath(doc), summaryPath(doc)]);
    expect(docOf(folder, doc)).toEqual(doc);
    expect(summaryOf(folder, doc)).toMatchObject({
      kind: 'describe.summary',
      schemaVersion: 1,
      sessionId: doc.id,
      model: 'claude-sonnet-5-5',
      transcriptHash: toSessionText(doc).transcriptHash,
      briefHash: briefHash(TEST_BRIEF),
      droppedQuotes: 0,
    });
    expect(transcript.projectLink).toMatchObject({ docId: doc.id });
    expect(pipeline.statusOf(doc.id)).toBe('ok');
    expect(pipeline.current).toBeNull();
  });

  it('translates a German transcript before summarising it, and shows the English on Output', async () => {
    const folder = memoryFolder('P', projectFiles([]));
    const claude = fakeClaude(folder);
    await readyProject(folder);
    const transcript = useTranscriptStore();
    const doc = german('de-1');
    await transcript.setDoc(doc);

    await usePipelineStore().addCurrentTranscript({ summarise: true });

    expect(claude.requests.map((r) => r.schemaName)).toEqual([
      'translation_batch',
      'session_summary',
    ]);
    expect(transcript.doc?.translations.en).toMatchObject({
      provider: 'claude',
      model: 'claude-sonnet-5-5',
      texts: { t1: 'EN t1', t5: 'EN t5' },
    });
    expect(transcript.view).toBe('en');
    const saved = docOf(folder, doc);
    expect(saved.translations.en?.texts.t1).toBe('EN t1');
    expect(summaryOf(folder, doc).transcriptHash).toBe(toSessionText(saved).transcriptHash);
    expect(claude.requests[1]!.input).toContain('EN t2');
  });

  it('summarises a German transcript although a turn comes back empty twice (D42)', async () => {
    const folder = memoryFolder('P', projectFiles([]));
    const claude = fakeClaude(folder);
    claude.state.respond = (req) => {
      if (req.schemaName !== 'translation_batch') return undefined;
      const { segments } = JSON.parse(req.input) as { segments: { id: string }[] };
      return {
        translations: segments.map((s) => ({ id: s.id, text: s.id === 't2' ? '' : `EN ${s.id}` })),
      };
    };
    await readyProject(folder);
    const doc = german('de-1');
    await useTranscriptStore().setDoc(doc);
    const pipeline = usePipelineStore();

    await pipeline.addCurrentTranscript({ summarise: true });

    expect(claude.requests.map((r) => r.schemaName)).toEqual([
      'translation_batch',
      'translation_batch',
      'session_summary',
    ]);
    const saved = docOf(folder, doc);
    expect(saved.translations.en?.texts).toMatchObject({ t1: 'EN t1', t2: doc.turns[1]!.text });
    expect(staleTurnIds(saved)).toEqual([]);
    expect(summaryOf(folder, doc).transcriptHash).toBe(toSessionText(saved).transcriptHash);
    expect(pipeline.statusOf(doc.id)).toBe('ok');
  });

  it('uses the project model and the Claude key', async () => {
    const folder = memoryFolder('P', projectFiles([]));
    const claude = fakeClaude(folder);
    await readyProject(folder);
    useSettingsStore().projectModel = 'claude-opus-5-5';
    const doc = english('en-1');
    await useTranscriptStore().setDoc(doc);
    await usePipelineStore().addCurrentTranscript({ summarise: true });
    expect(claude.requests[0]).toMatchObject({
      provider: 'claude',
      model: 'claude-opus-5-5',
      apiKey: 'test-key',
    });
    expect(summaryOf(folder, doc)).toMatchObject({ model: 'claude-opus-5-5', provider: 'claude' });
  });

  it('with a Gemini model, translates and summarises with Gemini and its key, and records it', async () => {
    const folder = memoryFolder('P', projectFiles([]));
    const llm = fakeClaude(folder);
    await readyProject(folder);
    const settings = useSettingsStore();
    settings.projectModel = 'gemini-4-carbon';
    settings.geminiKey = 'test-key-gemini';
    const doc = german('de-1');
    await useTranscriptStore().setDoc(doc);

    await usePipelineStore().addCurrentTranscript({ summarise: true });

    expect(llm.requests.map((r) => [r.schemaName, r.provider, r.model, r.apiKey])).toEqual([
      ['translation_batch', 'gemini', 'gemini-4-carbon', 'test-key-gemini'],
      ['session_summary', 'gemini', 'gemini-4-carbon', 'test-key-gemini'],
    ]);
    expect(docOf(folder, doc).translations.en).toMatchObject({
      provider: 'gemini',
      model: 'gemini-4-carbon',
    });
    expect(summaryOf(folder, doc)).toMatchObject({ model: 'gemini-4-carbon', provider: 'gemini' });
  });

  it('asks for the Gemini key when a Gemini model has none, and stops', async () => {
    const folder = memoryFolder('P', projectFiles([]));
    const llm = fakeClaude(folder);
    await readyProject(folder);
    const settings = useSettingsStore();
    settings.projectModel = 'gemini-4-hydrogen';
    settings.geminiKey = '';
    const doc = english('en-1');
    await useTranscriptStore().setDoc(doc);
    const pipeline = usePipelineStore();
    expect(pipeline.needsKey).toBe(true);
    settings.projectModel = 'claude-sonnet-5-5';
    expect(pipeline.needsKey).toBe(false);
    settings.projectModel = 'gemini-4-hydrogen';

    await pipeline.addCurrentTranscript({ summarise: true });
    expect(llm.requests).toEqual([]);
    expect(pipeline.failureFor(doc.id)?.error).toMatchObject({
      kind: 'auth',
      userMessage: PIPELINE_MESSAGES.keyMissing.gemini,
    });
  });

  it('a failed summary leaves the session in the project, and Resume summarises only', async () => {
    const folder = memoryFolder('P', projectFiles([]));
    const claude = fakeClaude(folder);
    await readyProject(folder);
    const doc = english('en-1');
    await useTranscriptStore().setDoc(doc);
    claude.state.respond = () => {
      throw new ProviderError('server', 'Claude is busy. Try again.');
    };
    const pipeline = usePipelineStore();

    await pipeline.addCurrentTranscript({ summarise: true });

    expect(folder.text(transcriptPath(doc))).toBeDefined();
    expect(folder.text(summaryPath(doc))).toBeUndefined();
    expect(pipeline.statusOf(doc.id)).toBe('failed');
    expect(pipeline.failureFor(doc.id)).toMatchObject({
      step: 'summarise',
      error: { kind: 'server', userMessage: 'Claude is busy. Try again.' },
    });

    claude.state.respond = null;
    const writes = folder.writes.length;
    await pipeline.resume();
    expect(folder.writes.slice(writes)).toEqual([summaryPath(doc)]);
    expect(pipeline.statusOf(doc.id)).toBe('ok');
    expect(pipeline.failureFor(doc.id)).toBeNull();
  });

  it('a failed translation resumes from the batches it finished', async () => {
    const folder = memoryFolder('P', projectFiles([]));
    const claude = fakeClaude(folder);
    await readyProject(folder);
    const doc = german('de-1', 1, makeLargeDoc(150));
    await useTranscriptStore().setDoc(doc);
    claude.state.respond = (_req, n) => {
      if (n === 1) throw new ProviderError('network', 'No connection.');
      return undefined;
    };
    const pipeline = usePipelineStore();

    await pipeline.addCurrentTranscript({ summarise: true });
    expect(pipeline.failureFor(doc.id)).toMatchObject({ step: 'translate' });
    expect(Object.keys(pipeline.failureFor(doc.id)!.partial?.texts ?? {})).toHaveLength(60);

    claude.state.respond = null;
    await pipeline.resume();
    const batches = claude.requests.filter((r) => r.schemaName === 'translation_batch');
    // Batch 1 once, batch 2 twice (failed, then again), batch 3 once.
    expect(batches).toHaveLength(4);
    expect(batches[2]!.input).toContain('"t61"');
    expect(pipeline.statusOf(doc.id)).toBe('ok');
  });

  it('Resume translates again a finished turn that was edited after the failure', async () => {
    const folder = memoryFolder('P', projectFiles([]));
    const claude = fakeClaude(folder);
    await readyProject(folder);
    const doc = german('de-1', 1, makeLargeDoc(150));
    const transcript = useTranscriptStore();
    await transcript.setDoc(doc);
    claude.state.respond = (_req, n) => {
      if (n === 1) throw new ProviderError('network', 'No connection.');
      return undefined;
    };
    const pipeline = usePipelineStore();
    await pipeline.addCurrentTranscript({ summarise: true });
    expect(pipeline.failureFor(doc.id)).toMatchObject({ step: 'translate' });

    transcript.editTurnText('t5', 'Korrigiert.');
    claude.state.respond = null;
    await pipeline.resume();

    const batches = claude.requests.filter((r) => r.schemaName === 'translation_batch');
    // Batch 1, batch 2 (failed), then batch 1 again for the edited turn, batch 2 and batch 3.
    expect(batches).toHaveLength(5);
    expect(batches[2]!.input).toContain('Korrigiert.');
    expect(staleTurnIds(transcript.doc!)).toEqual([]);
    expect(pipeline.statusOf(doc.id)).toBe('ok');
  });

  it('a save that fails stops before any request, and Resume saves', async () => {
    const folder = memoryFolder('P', projectFiles([]));
    const claude = fakeClaude(folder);
    await readyProject(folder);
    const doc = english('en-1');
    await useTranscriptStore().setDoc(doc);
    folder.failOn(transcriptPath(doc), 'io');
    const pipeline = usePipelineStore();

    await pipeline.addCurrentTranscript({ summarise: true });
    expect(claude.requests).toEqual([]);
    expect(pipeline.failureFor(doc.id)).toMatchObject({ step: 'save', error: { kind: 'io' } });

    folder.failOn(transcriptPath(doc), null);
    await pipeline.resume();
    expect(pipeline.statusOf(doc.id)).toBe('ok');
  });

  it('Cancel stops cleanly: the saved transcript stays, and a late reply is ignored', async () => {
    const folder = memoryFolder('P', projectFiles([]));
    const claude = fakeClaude(folder);
    await readyProject(folder);
    const doc = english('en-1');
    await useTranscriptStore().setDoc(doc);
    const reply = held();
    claude.state.respond = () => reply.promise;
    const pipeline = usePipelineStore();

    const done = pipeline.addCurrentTranscript({ summarise: true });
    await vi.waitFor(() => expect(pipeline.current?.current).toBe('summarise'));
    pipeline.cancel();
    await done;
    expect(pipeline.current).toBeNull();
    expect(pipeline.isBusy).toBe(false);

    reply.release(summaryReplyForInput(claude.requests[0]!.input));
    await flushPromises();
    expect(folder.text(transcriptPath(doc))).toBeDefined();
    expect(folder.text(summaryPath(doc))).toBeUndefined();
    expect(pipeline.statusOf(doc.id)).toBe('none');
  });

  it('keeps the "Leave site?" warning up while it works', async () => {
    const folder = memoryFolder('P', projectFiles([]));
    const claude = fakeClaude(folder);
    await readyProject(folder);
    await useTranscriptStore().setDoc(english('en-1'));
    const reply = held();
    claude.state.respond = () => reply.promise;
    const pipeline = usePipelineStore();

    expect(beforeUnloadPrevented()).toBe(false);
    const done = pipeline.addCurrentTranscript({ summarise: true });
    await vi.waitFor(() => expect(claude.requests).toHaveLength(1));
    expect(beforeUnloadPrevented()).toBe(true);
    reply.release();
    await done;
    expect(beforeUnloadPrevented()).toBe(false);
  });

  it('writes the translation into the file when the transcript is replaced on Output meanwhile', async () => {
    const folder = memoryFolder('P', projectFiles([]));
    const claude = fakeClaude(folder);
    await readyProject(folder);
    const transcript = useTranscriptStore();
    const doc = german('de-1');
    await transcript.setDoc(doc);
    const reply = held();
    claude.state.respond = (req) =>
      req.schemaName === 'translation_batch' ? reply.promise : undefined;

    const done = usePipelineStore().addCurrentTranscript({ summarise: true });
    await vi.waitFor(() => expect(claude.requests).toHaveLength(1));
    await transcript.setDoc(english('other'));
    reply.release();
    await done;

    expect(docOf(folder, doc).translations.en?.texts.t1).toBe('EN t1');
    expect(transcript.doc?.id).toBe('other');
    expect(summaryOf(folder, doc).sessionId).toBe(doc.id);
  });

  it('asks for the key when it is missing, and stops', async () => {
    const folder = memoryFolder('P', projectFiles([]));
    const claude = fakeClaude(folder);
    await readyProject(folder);
    useSettingsStore().claudeKey = '';
    const doc = english('en-1');
    await useTranscriptStore().setDoc(doc);
    const pipeline = usePipelineStore();
    expect(pipeline.needsKey).toBe(true);

    await pipeline.addCurrentTranscript({ summarise: true });
    expect(claude.requests).toEqual([]);
    expect(pipeline.failureFor(doc.id)?.error).toMatchObject({
      kind: 'auth',
      userMessage: PIPELINE_MESSAGES.keyMissing.claude,
    });
    expect(pipeline.stopped).not.toBeNull();
  });

  describe('without a summary (D62)', () => {
    it('only saves and links a German transcript: no key, no request, no summary', async () => {
      const folder = memoryFolder('P', projectFiles([]));
      const claude = fakeClaude(folder);
      await readyProject(folder);
      useSettingsStore().claudeKey = '';
      const transcript = useTranscriptStore();
      const doc = german('de-1');
      await transcript.setDoc(doc);
      const pipeline = usePipelineStore();

      await pipeline.addCurrentTranscript({ summarise: false });

      expect(claude.requests).toEqual([]);
      expect(folder.writes).toEqual([transcriptPath(doc)]);
      expect(docOf(folder, doc).translations.en).toBeUndefined();
      expect(transcript.projectLink).toMatchObject({ docId: doc.id });
      expect(pipeline.failureFor(doc.id)).toBeNull();
      expect(pipeline.stopped).toBeNull();
      expect(pipeline.statusOf(doc.id)).toBe('none');
    });

    it('resumes a failed save without a key', async () => {
      const folder = memoryFolder('P', projectFiles([]));
      fakeClaude(folder);
      await readyProject(folder);
      useSettingsStore().claudeKey = '';
      const doc = english('en-1');
      await useTranscriptStore().setDoc(doc);
      folder.failOn(transcriptPath(doc), 'io');
      const pipeline = usePipelineStore();

      await pipeline.addCurrentTranscript({ summarise: false });
      expect(pipeline.failureFor(doc.id)).toMatchObject({ step: 'save', steps: ['save'] });

      folder.failOn(transcriptPath(doc), null);
      await pipeline.resume();
      expect(pipeline.failureFor(doc.id)).toBeNull();
      expect(folder.writes).toContain(transcriptPath(doc));
    });

    it('can be summarised later from Output, translating first', async () => {
      const folder = memoryFolder('P', projectFiles([]));
      const claude = fakeClaude(folder);
      await readyProject(folder);
      const doc = german('de-1');
      await useTranscriptStore().setDoc(doc);
      const pipeline = usePipelineStore();
      await pipeline.addCurrentTranscript({ summarise: false });

      await pipeline.summarise([doc.id]);

      expect(claude.requests.map((r) => r.schemaName)).toEqual([
        'translation_batch',
        'session_summary',
      ]);
      expect(pipeline.statusOf(doc.id)).toBe('ok');
    });
  });
});

describe('usesModel', () => {
  it('is true while a translate or summarise step is still to run', () => {
    expect(usesModel(['save'])).toBe(false);
    expect(usesModel(['save', 'summarise'])).toBe(true);
    expect(usesModel(['save', 'translate', 'summarise'], 'translate')).toBe(true);
    expect(usesModel(['save', 'summarise'], 'save')).toBe(true);
  });
});

describe('Summarise in Project mode', () => {
  it('translates a session that is only in the folder, in its file, then summarises it', async () => {
    const doc = german('de-1');
    const folder = memoryFolder('P', projectFiles([doc]));
    const claude = fakeClaude(folder);
    await readyProject(folder);
    const pipeline = usePipelineStore();

    await pipeline.summarise([doc.id]);

    expect(claude.requests.map((r) => r.schemaName)).toEqual([
      'translation_batch',
      'session_summary',
    ]);
    expect(docOf(folder, doc).translations.en?.texts.t3).toBe('EN t3');
    expect(useTranscriptStore().doc).toBeNull();
    expect(pipeline.statusOf(doc.id)).toBe('ok');
  });

  it('translates again only the batch of a turn corrected since the translation, then summarises it (D39)', async () => {
    const base = german('de-1', 1, makeLargeDoc(150));
    const old = Object.fromEntries(base.turns.map((t) => [t.id, `Old ${t.id}`]));
    const doc = withEditedTurn(withSourceHashes(withTranslation(base, old)), 't140', 'Neuer Text.');
    const folder = memoryFolder('P', projectFiles([doc]));
    const claude = fakeClaude(folder);
    const project = await readyProject(folder);
    expect(project.session(doc.id)?.text.turns.find((t) => t.id === 't140')?.en).toBeNull();
    const pipeline = usePipelineStore();

    await pipeline.summarise([doc.id]);

    expect(claude.requests.map((r) => r.schemaName)).toEqual([
      'translation_batch',
      'session_summary',
    ]);
    expect(claude.requests[0]!.input).toContain('Neuer Text.');
    expect(claude.requests[0]!.input).not.toContain('"t1"');
    const saved = docOf(folder, doc);
    expect(saved.translations.en?.texts.t140).toBe('EN t140');
    expect(saved.translations.en?.texts.t1).toBe('Old t1');
    expect(staleTurnIds(saved)).toEqual([]);
    expect(claude.requests[1]!.input).toContain('EN t140');
    expect(claude.requests[1]!.input).not.toContain('Old t140');
    expect(pipeline.statusOf(doc.id)).toBe('ok');
  });

  it('summarises a session open on Output through the Output tab, saving its changes first', async () => {
    const doc = withTranslation(german('de-1'));
    const folder = memoryFolder('P', projectFiles([doc]));
    const claude = fakeClaude(folder);
    await readyProject(folder);
    const transcript = useTranscriptStore();
    await transcript.openFromProject(doc.id);
    transcript.renameSpeaker('speaker_0', 'Interviewer');

    await usePipelineStore().summarise([doc.id]);

    expect(claude.requests[0]!.input).toContain('Interviewer (speaker_0)');
    expect(docOf(folder, doc).speakers[0]!.label).toBe('Interviewer');
    expect(usePipelineStore().statusOf(doc.id)).toBe('ok');
  });

  it('translates a session open on Output whose text was edited there since its translation', async () => {
    const doc = withSourceHashes(withTranslation(german('de-1')));
    const folder = memoryFolder('P', projectFiles([doc]));
    const claude = fakeClaude(folder);
    await readyProject(folder);
    const transcript = useTranscriptStore();
    await transcript.openFromProject(doc.id);
    transcript.editTurnText('t2', 'Neuer Text.');

    await usePipelineStore().summarise([doc.id]);

    expect(claude.requests.map((r) => r.schemaName)).toEqual([
      'translation_batch',
      'session_summary',
    ]);
    expect(claude.requests[0]!.input).toContain('Neuer Text.');
    expect(usePipelineStore().statusOf(doc.id)).toBe('ok');
  });

  it("gives the theme names of the other sessions, not the session's own", async () => {
    const [a, b] = [withTranslation(german('a', 1)), withTranslation(german('b', 2))];
    const theme = (name: string) => ({
      name,
      description: 'd',
      turnIds: [],
      isNew: false,
      quotes: [],
    });
    const withThemes = (doc: TranscriptDoc, names: string[]) =>
      summaryFileText(doc, {
        summary: { ...summaryReplyForInput(''), themes: names.map(theme) },
      });
    const folder = memoryFolder('P', {
      ...projectFiles([a, b]),
      [summaryPath(a)]: withThemes(a, ['stigma']),
      [summaryPath(b)]: withThemes(b, ['charging routines']),
    });
    const claude = fakeClaude(folder);
    await readyProject(folder);

    await usePipelineStore().summarise([a.id]);
    const input = claude.requests[0]!.input;
    expect(input).toContain('charging routines (1)');
    expect(input).not.toContain('stigma');
  });

  it('runs one session at a time, and moves on past a failure', async () => {
    const docs = [1, 2, 3].map((n) => withTranslation(german(`s${n}`, n)));
    const folder = memoryFolder('P', projectFiles(docs));
    const claude = fakeClaude(folder);
    await readyProject(folder);
    const pipeline = usePipelineStore();
    const first = held();
    claude.state.respond = (req, n) => {
      if (n === 0) return first.promise;
      if (req.input.includes('P02 german')) throw new ProviderError('server', 'Busy.');
      return undefined;
    };

    const done = pipeline.summarise(docs.map((d) => d.id));
    await vi.waitFor(() => expect(claude.requests).toHaveLength(1));
    expect(pipeline.statusOf('s1')).toBe('running');
    expect(pipeline.statusOf('s2')).toBe('queued');
    expect(pipeline.queued.map((j) => j.sessionId)).toEqual(['s2', 's3']);
    expect(pipeline.queueProgress).toEqual({ done: 0, total: 3 });
    first.release();
    await done;

    expect(claude.requests).toHaveLength(3);
    expect(docs.map((d) => pipeline.statusOf(d.id))).toEqual(['ok', 'failed', 'ok']);
    expect(pipeline.stopped).toBeNull();
    expect(pipeline.summariseAllIds).toEqual(['s2']);
  });

  it.each(['auth', 'quota'] as const)('stops the queue on %s', async (kind) => {
    const docs = [1, 2, 3].map((n) => withTranslation(german(`s${n}`, n)));
    const folder = memoryFolder('P', projectFiles(docs));
    const claude = fakeClaude(folder);
    await readyProject(folder);
    claude.state.respond = (_req, n) => {
      if (n === 1) throw new ProviderError(kind, 'Stop.');
      return undefined;
    };
    const pipeline = usePipelineStore();

    await pipeline.summarise(docs.map((d) => d.id));
    expect(claude.requests).toHaveLength(2);
    expect(docs.map((d) => pipeline.statusOf(d.id))).toEqual(['ok', 'failed', 'none']);
    expect(pipeline.stopped).toMatchObject({ kind });
    expect(pipeline.isBusy).toBe(false);
    if (kind === 'auth') expect(pipeline.needsKey).toBe(true);
  });

  describe('with Gemma on this computer (Phase 40)', () => {
    /** The project model's provider is Gemma: the model list offers it only in the desktop app. */
    function useGemma() {
      const settings = useSettingsStore();
      settings.claudeKey = '';
      vi.spyOn(settings, 'projectProvider', 'get').mockReturnValue('local');
      return settings;
    }

    it('needs no key, runs on the saved card, and says while Gemma loads or waits', async () => {
      const doc = withTranslation(german('s1'));
      const folder = memoryFolder('P', projectFiles([doc]));
      const llm = fakeClaude(folder);
      await readyProject(folder);
      const settings = useGemma();
      settings.setLlmDevice({ name: 'NVIDIA GeForce RTX 2070 SUPER', nth: 0 });
      const pipeline = usePipelineStore();
      expect(pipeline.needsKey).toBe(false);
      const seen: unknown[] = [];
      llm.state.respond = () => {
        llm.state.local?.onActivity?.({ state: 'waiting' });
        seen.push(pipeline.current?.gemma);
        llm.state.local?.onActivity?.({ state: 'loading' });
        seen.push(pipeline.current?.gemma);
        llm.state.local?.onActivity?.({ state: 'reading', done: 1, total: 4 });
        seen.push(pipeline.current?.gemma);
        return undefined;
      };

      await pipeline.summarise([doc.id]);
      expect(llm.requests[0]).toMatchObject({ provider: 'local', apiKey: '' });
      expect(llm.state.local?.device).toEqual({ name: 'NVIDIA GeForce RTX 2070 SUPER', nth: 0 });
      expect(seen).toEqual(['waiting', 'loading', null]);
      expect(pipeline.statusOf(doc.id)).toBe('ok');
    });

    it.each(['not-ready', 'no-card', 'memory', 'gpu'] as const)(
      'stops the queue on %s, which every session would meet',
      async (reason) => {
        const docs = [1, 2, 3].map((n) => withTranslation(german(`s${n}`, n)));
        const folder = memoryFolder('P', projectFiles(docs));
        const llm = fakeClaude(folder);
        await readyProject(folder);
        useGemma();
        llm.state.respond = () => {
          throw new ProviderError('validation', 'Gemma failed.', { local: reason });
        };
        const pipeline = usePipelineStore();
        await pipeline.summarise(docs.map((d) => d.id));
        expect(llm.requests).toHaveLength(1);
        expect(docs.map((d) => pipeline.statusOf(d.id))).toEqual(['failed', 'none', 'none']);
        expect(pipeline.stopped).toMatchObject({ opts: { local: reason } });
      },
    );

    it('moves on past a session too long for Gemma', async () => {
      const docs = [1, 2].map((n) => withTranslation(german(`s${n}`, n)));
      const folder = memoryFolder('P', projectFiles(docs));
      const llm = fakeClaude(folder);
      await readyProject(folder);
      useGemma();
      llm.state.respond = (_req, n) => {
        if (n === 0) throw new ProviderError('validation', 'Too long.', { local: 'too-long' });
        return undefined;
      };
      const pipeline = usePipelineStore();
      await pipeline.summarise(docs.map((d) => d.id));
      expect(docs.map((d) => pipeline.statusOf(d.id))).toEqual(['failed', 'ok']);
      expect(pipeline.stopped).toBeNull();
    });
  });

  describe('with Claude in Foundry (Phase 42)', () => {
    beforeEach(() => vi.stubGlobal('__DESKTOP__', true));
    afterEach(() => vi.unstubAllGlobals());

    /** The project on Foundry, with no Claude key. */
    function useFoundry(model = 'claude-sonnet-5-5') {
      const settings = useSettingsStore();
      settings.claudeKey = '';
      settings.projectModel = `foundry:${model}`;
      return settings;
    }

    it('translates and summarises on the deployment, and records the Claude model', async () => {
      const doc = german('s1');
      const folder = memoryFolder('P', projectFiles([doc]));
      const llm = fakeClaude(folder);
      await readyProject(folder);
      const settings = useFoundry('claude-opus-5-5');
      setUpFoundry(settings, 'claude-opus-5-5');
      const pipeline = usePipelineStore();
      expect(pipeline.needsKey).toBe(false);
      await pipeline.summarise([doc.id]);

      expect(llm.requests.map((r) => [r.provider, r.model, r.apiKey])).toEqual([
        ['foundry', 'claude-opus-5-5', ''],
        ['foundry', 'claude-opus-5-5', ''],
      ]);
      expect(llm.state.foundry).toEqual({
        resource: 'contoso',
        auth: { kind: 'key', key: 'test-key-foundry' },
        deployment: { name: TEST_DEPLOYMENT, model: 'claude-opus-5-5' },
      });
      const made = { provider: 'foundry', model: 'claude-opus-5-5' };
      expect(docOf(folder, doc).translations.en).toMatchObject(made);
      expect(summaryOf(folder, doc)).toMatchObject(made);
      for (const path of [transcriptPath(doc), summaryPath(doc)]) {
        expect(folder.text(path)).not.toContain(TEST_DEPLOYMENT);
      }
    });

    it('stops on a model without a deployment, and Resume takes the one chosen instead', async () => {
      const doc = withTranslation(german('s1'));
      const folder = memoryFolder('P', projectFiles([doc]));
      const llm = fakeClaude(folder);
      await readyProject(folder);
      const settings = useFoundry('claude-opus-5-5');
      setUpFoundry(settings, 'claude-sonnet-5-5');
      const pipeline = usePipelineStore();
      await pipeline.summarise([doc.id]);
      expect(llm.requests).toEqual([]);
      expect(pipeline.stopped).toMatchObject({
        userMessage: NO_FOUNDRY_DEPLOYMENT,
        opts: { fixIn: 'settings' },
      });

      settings.projectModel = 'foundry:claude-sonnet-5-5';
      await pipeline.resume();
      expect(llm.requests.map((r) => r.model)).toEqual(['claude-sonnet-5-5']);
    });

    it('offers Settings while Foundry isn’t set up, asks for no key, and Resume goes on once it is', async () => {
      const docs = [1, 2].map((n) => withTranslation(german(`s${n}`, n)));
      const folder = memoryFolder('P', projectFiles(docs));
      const llm = fakeClaude(folder);
      await readyProject(folder);
      const settings = useFoundry();
      const pipeline = usePipelineStore();
      await pipeline.summarise(docs.map((d) => d.id));
      expect(llm.requests).toEqual([]);
      expect(pipeline.needsKey).toBe(false);
      expect(pipeline.stopped).toMatchObject({
        userMessage: PIPELINE_MESSAGES.keyMissing.foundry,
        opts: { fixIn: 'settings' },
      });

      setUpFoundry(settings);
      await pipeline.resume();
      expect(pipeline.statusOf('s1')).toBe('ok');
    });

    it.each([
      ['a deployment that isn’t there', 'validation', { fixIn: 'settings' }],
      ['a resource that refuses the request', 'auth', { status: 403 }],
      ['a rate limit', 'rate_limit', { status: 429 }],
    ] as const)('stops the queue on %s, and asks for no key', async (_case, kind, opts) => {
      const docs = [1, 2, 3].map((n) => withTranslation(german(`s${n}`, n)));
      const folder = memoryFolder('P', projectFiles(docs));
      const llm = fakeClaude(folder);
      await readyProject(folder);
      const settings = useFoundry();
      setUpFoundry(settings);
      llm.state.respond = () => {
        throw new ProviderError(kind, 'No.', opts);
      };
      const pipeline = usePipelineStore();
      await pipeline.summarise(docs.map((d) => d.id));
      expect(llm.requests).toHaveLength(1);
      expect(docs.map((d) => pipeline.statusOf(d.id))).toEqual(['failed', 'none', 'none']);
      expect(pipeline.stopped).toMatchObject({ kind });
      expect(pipeline.needsKey).toBe(false);
      // Nor does it say anything about Claude's key after a switch to Claude.
      settings.claudeKey = 'test-key';
      settings.projectModel = 'claude-sonnet-5-5';
      expect(pipeline.needsKey).toBe(false);
    });

    it('goes on past a bad request, which is only that session’s', async () => {
      const docs = [1, 2].map((n) => withTranslation(german(`s${n}`, n)));
      const folder = memoryFolder('P', projectFiles(docs));
      const llm = fakeClaude(folder);
      await readyProject(folder);
      setUpFoundry(useFoundry());
      llm.state.respond = (_req, n) => {
        if (n === 0) throw new ProviderError('validation', 'Too long.', { status: 413 });
        return undefined;
      };
      const pipeline = usePipelineStore();
      await pipeline.summarise(docs.map((d) => d.id));
      expect(docs.map((d) => pipeline.statusOf(d.id))).toEqual(['failed', 'ok']);
    });
  });

  it('stops the queue on a Gemini rate limit, but not on a Claude one', async () => {
    const docs = [1, 2, 3].map((n) => withTranslation(german(`s${n}`, n)));
    const folder = memoryFolder('P', projectFiles(docs));
    const llm = fakeClaude(folder);
    await readyProject(folder);
    const settings = useSettingsStore();
    settings.geminiKey = 'test-key-gemini';
    llm.state.respond = (_req, n) => {
      if (n === 1) throw new ProviderError('rate_limit', 'Busy.');
      return undefined;
    };
    const pipeline = usePipelineStore();

    settings.projectModel = 'gemini-4-hydrogen';
    await pipeline.summarise(docs.map((d) => d.id));
    expect(docs.map((d) => pipeline.statusOf(d.id))).toEqual(['ok', 'failed', 'none']);
    expect(pipeline.stopped).toMatchObject({ kind: 'rate_limit' });

    settings.projectModel = 'claude-sonnet-5-5';
    llm.requests.length = 0;
    llm.state.respond = (_req, n) => {
      if (n === 0) throw new ProviderError('rate_limit', 'Busy.');
      return undefined;
    };
    await pipeline.summarise(['s2', 's3']);
    expect(llm.requests).toHaveLength(2);
    expect(pipeline.stopped).toBeNull();
    expect(pipeline.statusOf('s3')).toBe('ok');
  });

  it('puts Add to project right after the running session', async () => {
    const docs = [1, 2].map((n) => withTranslation(german(`s${n}`, n)));
    const folder = memoryFolder('P', projectFiles(docs));
    const claude = fakeClaude(folder);
    await readyProject(folder);
    await useTranscriptStore().setDoc(english('added', 9));
    const first = held();
    claude.state.respond = (_req, n) => (n === 0 ? first.promise : undefined);
    const pipeline = usePipelineStore();

    const done = pipeline.summarise(docs.map((d) => d.id));
    await vi.waitFor(() => expect(claude.requests).toHaveLength(1));
    void pipeline.addCurrentTranscript({ summarise: true });
    expect(pipeline.queued.map((j) => j.sessionId)).toEqual(['added', 's2']);
    first.release();
    await done;
    expect(claude.requests.map((r) => /Recording: ([^·]+)/.exec(r.input)?.[1]?.trim())).toEqual([
      'P01 german.m4a',
      'P09 english.m4a',
      'P02 german.m4a',
    ]);
  });

  it('stamps a summary with the brief it was made with, when the brief changes meanwhile', async () => {
    const doc = withTranslation(german('s1'));
    const folder = memoryFolder('P', projectFiles([doc], { brief: TEST_BRIEF }));
    const claude = fakeClaude(folder);
    const project = await readyProject(folder);
    const reply = held();
    claude.state.respond = () => reply.promise;
    const pipeline = usePipelineStore();

    const done = pipeline.summarise([doc.id]);
    await vi.waitFor(() => expect(claude.requests).toHaveLength(1));
    const edited = { ...TEST_BRIEF, researchQuestions: ['A new question?'] };
    await expect(project.saveBrief('P', edited, project.projectStat!)).resolves.toEqual({
      ok: true,
    });
    reply.release();
    await done;

    expect(summaryOf(folder, doc).briefHash).toBe(briefHash(TEST_BRIEF));
    expect(pipeline.statusOf(doc.id)).toBe('stale');
    expect(pipeline.summariseAllIds).toEqual([doc.id]);
  });

  it("doesn't attach a translation to text a colleague changed meanwhile; Resume translates what changed", async () => {
    const doc = german('de-1', 1, makeLargeDoc(150));
    const folder = memoryFolder('P', projectFiles([doc]));
    const claude = fakeClaude(folder);
    await readyProject(folder);
    const first = held();
    claude.state.respond = (_req, n) => (n === 0 ? first.promise : undefined);
    const pipeline = usePipelineStore();

    const done = pipeline.summarise([doc.id]);
    await vi.waitFor(() => expect(claude.requests).toHaveLength(1));
    // A colleague corrects a turn in the last batch, and OneDrive syncs it.
    const edited: TranscriptDoc = {
      ...doc,
      turns: doc.turns.map((t) => (t.id === 't140' ? { ...t, text: 'Neuer Text.' } : t)),
    };
    folder.put(transcriptPath(doc), transcriptFileText(edited));
    first.release();
    await done;

    expect(pipeline.failureFor(doc.id)).toMatchObject({
      step: 'translate',
      error: { kind: 'changed' },
    });
    expect(docOf(folder, doc)).toEqual(edited);
    expect(folder.text(summaryPath(doc))).toBeUndefined();

    const before = claude.requests.length;
    await pipeline.resume();
    const again = claude.requests.slice(before).filter((r) => r.schemaName === 'translation_batch');
    expect(again).toHaveLength(1);
    expect(again[0]!.input).toContain('Neuer Text.');
    const saved = docOf(folder, doc);
    expect(saved.turns.find((t) => t.id === 't140')?.text).toBe('Neuer Text.');
    expect(Object.keys(saved.translations.en?.texts ?? {})).toHaveLength(150);
    expect(pipeline.statusOf(doc.id)).toBe('ok');
    expect(summaryOf(folder, doc).transcriptHash).toBe(toSessionText(saved).transcriptHash);
  });

  it('cancels the work and forgets failures when another project opens', async () => {
    const doc = withTranslation(german('s1'));
    const folder = memoryFolder('P', projectFiles([doc]));
    const claude = fakeClaude(folder);
    const project = await readyProject(folder);
    claude.state.respond = () => {
      throw new ProviderError('server', 'Busy.');
    };
    const pipeline = usePipelineStore();
    await pipeline.summarise([doc.id]);
    expect(pipeline.statusOf(doc.id)).toBe('failed');

    await project.forget();
    expect(pipeline.failures.size).toBe(0);
  });
});
