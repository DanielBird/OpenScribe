import 'fake-indexeddb/auto';
import { createPinia, setActivePinia } from 'pinia';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { clearCorpusCache } from '../storage/corpusCache';
import { makeCorpus } from '../testing/corpus';
import { rememberFolder, resetFolderMocks } from '../testing/folderMocks';
import { memoryFolder, type MemoryFolder } from '../testing/memoryFolder';
import { projectFiles } from '../testing/projectSeed';
import { docAt, makeDoc, withTranslation } from '../testing/transcriptDoc';
import { useProjectStore } from './project';
import {
  SEARCH_HITS_PER_SESSION,
  SEARCH_PAGE_SESSIONS,
  useProjectSearchStore,
} from './projectSearch';

// The browser side of storage/folder.ts is replaced: a "handle" here carries the MemoryFolder it opens.
vi.mock('../storage/folder', async (importOriginal) =>
  (await import('../testing/folderMocks')).mockFolderModule(await importOriginal()),
);

/** The project store, ready on `folder`. */
async function readyStore(folder: MemoryFolder) {
  rememberFolder(folder);
  const project = useProjectStore();
  await project.init();
  return project;
}

beforeEach(async () => {
  localStorage.clear();
  resetFolderMocks();
  await clearCorpusCache();
  setActivePinia(createPinia());
});

describe('search', () => {
  async function corpusStore() {
    const { docs, planted } = makeCorpus({ hours: 30, seed: 7 });
    const folder = memoryFolder('P', projectFiles(docs));
    await readyStore(folder);
    return { search: useProjectSearchStore(), docs, planted };
  }

  it('finds the planted phrases across sessions, in English and in the original text', async () => {
    const { search, planted } = await corpusStore();
    expect(planted.some((p) => p.field === 'english')).toBe(true);
    expect(planted.some((p) => p.field === 'original')).toBe(true);
    for (const plant of planted) {
      const outcome = search.search(`"${plant.phrase}"`);
      expect(outcome.kind).toBe('result');
      if (outcome.kind !== 'result') continue;
      const session = outcome.result.sessions.find((s) => s.sessionId === plant.sessionId);
      expect(
        session?.hits.map((h) => h.turnId),
        plant.phrase,
      ).toContain(plant.turnId);
      expect(session?.hits.find((h) => h.turnId === plant.turnId)?.field).toBe(plant.field);
    }
  });

  it("gives a bad query's message", async () => {
    const { search } = await corpusStore();
    expect(search.search('"charger')).toEqual({
      kind: 'error',
      message: 'Close the quotation marks.',
    });
  });

  it('pages by sessions, at most 4 hits each', async () => {
    const { search } = await corpusStore();
    const first = search.search('the OR die OR le');
    if (first.kind !== 'result') throw new Error('expected a result');
    expect(SEARCH_HITS_PER_SESSION).toBe(4);
    expect(first.result.sessions.length).toBeLessThanOrEqual(SEARCH_PAGE_SESSIONS);
    expect(first.result.sessions.every((s) => s.hits.length <= SEARCH_HITS_PER_SESSION)).toBe(true);
    if (first.result.nextOffset !== null) {
      const next = search.search('the OR die OR le', first.result.nextOffset);
      if (next.kind !== 'result') throw new Error('expected a result');
      expect(next.result.sessions[0]?.sessionId).not.toBe(first.result.sessions[0]?.sessionId);
    }
  });

  it("lists every hit in one session, starting with the page's", async () => {
    const { search } = await corpusStore();
    const page = search.search('the OR die OR le');
    if (page.kind !== 'result') throw new Error('expected a result');
    const listed = page.result.sessions[0]!;
    expect(listed.hitCount).toBeGreaterThan(SEARCH_HITS_PER_SESSION);
    const all = search.searchSession('the OR die OR le', listed.sessionId);
    expect(all?.sessionId).toBe(listed.sessionId);
    expect(all?.hits).toHaveLength(listed.hitCount);
    expect(all?.hits.slice(0, listed.hits.length)).toEqual(listed.hits);
  });

  it('lists no hits in one session for a bad query, or one that no longer finds it', async () => {
    const { search, docs } = await corpusStore();
    expect(search.searchSession('"charger', docs[0]!.id)).toBeNull();
    expect(search.searchSession('zzzzqqq', docs[0]!.id)).toBeNull();
  });

  it('copies the whole English turn with its citation, saying when it was translated', async () => {
    const translated = withTranslation(docAt(1));
    const english = docAt(2, {
      result: { ...makeDoc().result, languageCode: 'eng' },
    });
    const folder = memoryFolder('P', projectFiles([translated, english]));
    await readyStore(folder);
    const search = useProjectSearchStore();
    const turn = translated.turns[0]!;
    const citation = search.citationFor(translated.id, turn.id);
    expect(citation).toBe(
      `"${translated.translations.en!.texts[turn.id]}" — ${translated.speakers[0]!.label}, 00:00:00, ` +
        'P01 interview.m4a (translated from German)',
    );
    const englishTurn = english.turns[1]!;
    expect(search.citationFor(english.id, englishTurn.id)).toMatch(
      new RegExp(`^".+" — .+, 00:00:\\d\\d, P02 interview\\.m4a$`),
    );
    expect(search.citationFor(english.id, 'nope')).toBeNull();
  });

  it('copies the original text of a session that has no translation', async () => {
    const folder = memoryFolder('P', projectFiles([docAt(1)]));
    await readyStore(folder);
    const search = useProjectSearchStore();
    const turn = docAt(1).turns[2]!;
    expect(search.citationFor(docAt(1).id, turn.id)).toContain(
      `"${turn.text.replace(/\s+/g, ' ').trim()}"`,
    );
    expect(search.citationFor(docAt(1).id, turn.id)).not.toContain('translated');
  });
});
