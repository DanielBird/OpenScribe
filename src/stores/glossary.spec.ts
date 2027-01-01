import 'fake-indexeddb/auto';
import { createPinia, setActivePinia } from 'pinia';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { GLOSSARY_FILE } from '../domain/projectGlossary';
import { clearCorpusCache } from '../storage/corpusCache';
import {
  folderMocks as mocks,
  handleFor,
  pickNext,
  recentEntry,
  resetFolderMocks,
} from '../testing/folderMocks';
import { TEST_PACK } from '../testing/localBridge';
import { memoryFolder } from '../testing/memoryFolder';
import { glossaryFileText, glossaryTexts, projectFiles } from '../testing/projectSeed';
import { useGlossaryStore } from './glossary';
import { useProjectStore } from './project';
import { NO_PROJECT, useProjectChoiceStore } from './projectChoice';
import { useRecordingStore } from './recording';
import { useSettingsStore } from './settings';
import { useSpeechPackStore } from './speechPack';

vi.mock('../storage/folder', async (importOriginal) =>
  (await import('../testing/folderMocks')).mockFolderModule(await importOriginal()),
);

beforeEach(() => {
  localStorage.clear();
  sessionStorage.clear();
  resetFolderMocks();
  setActivePinia(createPinia());
});

describe('for no project', () => {
  /** The store, with **No project** chosen and `terms` typed. */
  function withTerms(terms = '') {
    useProjectChoiceStore().choose(NO_PROJECT);
    const glossary = useGlossaryStore();
    if (terms) glossary.addFromText(terms);
    const idOf = (text: string) => glossary.terms.find((term) => term.text === text)!.id;
    return { glossary, idOf };
  }

  it('starts blank, whatever an earlier version saved here, and saves nothing (D97)', () => {
    localStorage.setItem('describe.v1.glossary', '["Oticon"]');
    const { glossary } = withTerms();
    expect(glossary.state).toBe('ready');
    expect(glossary.terms).toEqual([]);
    expect(glossary.validTerms).toEqual([]);
    glossary.addFromText('Philips');
    // Left for the earlier version, which someone may open again to copy the list.
    expect(localStorage.getItem('describe.v1.glossary')).toBe('["Oticon"]');

    setActivePinia(createPinia());
    expect(withTerms().glossary.terms).toEqual([]);
  });

  it('adds, edits, deletes and clears', () => {
    const { glossary, idOf } = withTerms();
    expect(glossary.addFromText('Oticon\nPhilips; hearing aid, Hörgerät\n\n oticon ')).toEqual({
      added: 4,
      duplicates: 1,
    });
    expect(glossary.updateTerm(idOf('Philips'), '  "Philips   Hue" ')).toEqual({ ok: true });
    glossary.removeTerm(idOf('hearing aid'));
    expect(glossary.texts).toEqual(['Oticon', 'Philips Hue', 'Hörgerät']);
    expect(glossary.count).toBe(3);
    glossary.clear();
    expect(glossary.texts).toEqual([]);
    expect(glossary.addFromText('A\n ,;')).toEqual({ added: 1, duplicates: 0 });
  });

  describe('updateTerm', () => {
    it('rejects an empty value, and a duplicate of another term, ignoring case', () => {
      const { glossary, idOf } = withTerms('Oticon, Philips');
      expect(glossary.updateTerm(idOf('Oticon'), '   ')).toEqual({ ok: false, reason: 'empty' });
      expect(glossary.updateTerm(idOf('Oticon'), '""')).toEqual({ ok: false, reason: 'empty' });
      expect(glossary.updateTerm(idOf('Philips'), 'OTICON')).toEqual({
        ok: false,
        reason: 'duplicate',
      });
      expect(glossary.texts).toEqual(['Oticon', 'Philips']);
    });

    it('allows changing only the case of the edited term', () => {
      const { glossary, idOf } = withTerms('oticon, Philips');
      expect(glossary.updateTerm(idOf('oticon'), 'Oticon')).toEqual({ ok: true });
      expect(glossary.texts).toEqual(['Oticon', 'Philips']);
    });

    it('keeps a value with a comma as one term', () => {
      const { glossary, idOf } = withTerms('a');
      expect(glossary.updateTerm(idOf('a'), 'Smith, John')).toEqual({ ok: true });
      expect(glossary.texts).toEqual(['Smith, John']);
    });

    it('ignores a term that is gone', () => {
      const { glossary } = withTerms('a');
      expect(glossary.updateTerm('gone', 'b')).toEqual({ ok: true });
      glossary.removeTerm('gone');
      expect(glossary.texts).toEqual(['a']);
    });
  });

  describe('validation', () => {
    it('leaves invalid terms out of validTerms but keeps them in the list', () => {
      const glossary = useGlossaryStore();
      const fifty = 'a'.repeat(50);
      const fortyNine = 'b'.repeat(49);
      glossary.addFromText(
        ['Oticon', fifty, fortyNine, 'Foo [bar]', 'one two three four five six'].join('\n'),
      );
      expect(glossary.count).toBe(5);
      expect(glossary.validTerms).toEqual(['Oticon', fortyNine]);
      expect(glossary.validation.invalid).toEqual([
        { term: fifty, issues: ['too_long'] },
        { term: 'Foo [bar]', issues: ['unsupported_chars'] },
        { term: 'one two three four five six', issues: ['too_many_words'] },
      ]);
    });

    it.each([...'<>{}[]\\'])('leaves a term containing %s out of validTerms', (char) => {
      const glossary = useGlossaryStore();
      glossary.addFromText(`ok\nbad ${char} term`);
      expect(glossary.validTerms).toEqual(['ok']);
    });

    it('leaves terms beyond 1000 out of validTerms', () => {
      const glossary = useGlossaryStore();
      glossary.addFromText(Array.from({ length: 1002 }, (_, i) => `term ${i}`).join('\n'));
      expect(glossary.validTerms).toHaveLength(1000);
      expect(glossary.validation.overLimit).toEqual(['term 1000', 'term 1001']);
    });

    it('uses the ElevenLabs keyterm limits', () => {
      expect(useGlossaryStore().limits).toEqual({
        maxTerms: 1000,
        maxChars: 49,
        maxWords: 5,
        forbiddenChars: '<>{}[]\\',
      });
    });
  });

  describe('with Microsoft Foundry (Phase 42)', () => {
    beforeEach(() => vi.stubGlobal('__DESKTOP__', true));
    afterEach(() => vi.unstubAllGlobals());

    it('sends the terms ElevenLabs would refuse, and follows a change of engine', () => {
      const glossary = useGlossaryStore();
      const settings = useSettingsStore();
      const long = 'a'.repeat(50);
      glossary.addFromText(['Oticon', long, 'Foo [bar]', 'one two three four five six'].join('\n'));
      expect(glossary.validTerms).toEqual(['Oticon']);
      settings.setTranscriptionEngine('foundry');
      expect(glossary.validTerms).toEqual(glossary.texts);
      expect(glossary.validation.invalid).toEqual([]);
      settings.setTranscriptionEngine('elevenlabs');
      expect(glossary.validTerms).toEqual(['Oticon']);
    });

    it('holds the whole list to 10,000 words', () => {
      const glossary = useGlossaryStore();
      useSettingsStore().setTranscriptionEngine('foundry');
      const words = (n: number) => Array.from({ length: n }, (_, i) => `w${i}`).join(' ');
      glossary.addFromText([words(9999), 'last', 'over'].join('\n'));
      expect(glossary.validTerms).toHaveLength(2);
      expect(glossary.validation.overLimit).toEqual(['over']);
    });
  });
});

describe('for a project (D97)', () => {
  const folderOf = (id: string, terms: string[]) =>
    memoryFolder(id, {
      ...projectFiles([], { id, name: `Project ${id}` }),
      [GLOSSARY_FILE]: glossaryFileText(terms),
    });
  const first = () => folderOf('first', ['Oticon']);
  const second = () => folderOf('second', ['Philips']);

  beforeEach(async () => clearCorpusCache());
  afterEach(() => useProjectStore().$dispose());

  /** Both projects in the recent list and none open, as when DeScribe has just been opened. */
  async function started(a = first(), b = second()) {
    mocks.stored = { handle: handleFor(a), projectName: 'Project first' };
    mocks.permission = 'prompt';
    mocks.recent = [
      recentEntry(a, 'first', 'Project first'),
      recentEntry(b, 'second', 'Project second'),
    ];
    const project = useProjectStore();
    await project.init();
    return { project, chosen: useProjectChoiceStore(), glossary: useGlossaryStore() };
  }

  it('asks for a choice first', async () => {
    const { chosen, glossary } = await started();
    const recording = useRecordingStore();
    const ask = 'Choose a project, or No project.';
    expect(glossary.state).toBe('unchosen');
    expect(recording.missingRequirements).toContain(ask);
    chosen.choose(NO_PROJECT);
    expect(recording.missingRequirements).not.toContain(ask);
  });

  it('asks for nothing where folders are not supported', () => {
    mocks.supported = false;
    setActivePinia(createPinia());
    expect(useProjectChoiceStore().choice).toBe(NO_PROJECT);
    expect(useRecordingStore().missingRequirements).not.toContain(
      'Choose a project, or No project.',
    );
  });

  it('opens the chosen project and sends its terms; changes go to its file', async () => {
    const a = first();
    const { project, chosen, glossary } = await started(a);
    chosen.choose('first');
    expect(glossary.state).toBe('closed');
    expect(glossary.missingRequirements).toEqual(['Open “Project first” to use its glossary.']);
    expect(await chosen.open()).toBe(true);
    await vi.waitFor(() => expect(glossary.state).toBe('ready'));
    expect(glossary.validTerms).toEqual(['Oticon']);
    expect(glossary.missingRequirements).toEqual([]);

    glossary.addFromText('Demant, oticon');
    await project.saveGlossary();
    expect(glossaryTexts(a.text(GLOSSARY_FILE))).toEqual(['Oticon', 'Demant']);
  });

  it('keeps the two lists apart', async () => {
    const a = first();
    const { chosen, glossary, project } = await started(a);
    chosen.choose('first');
    await chosen.open();
    await vi.waitFor(() => expect(glossary.state).toBe('ready'));
    chosen.choose(NO_PROJECT);
    expect(glossary.texts).toEqual([]);
    glossary.addFromText('private');
    glossary.clear();
    chosen.choose('first');
    expect(glossary.texts).toEqual(['Oticon']);
    await project.saveGlossary();
    expect(a.writes).toEqual([]);
  });

  it('has to be open for This computer too, as its terms are saved for the translation (D98)', async () => {
    vi.stubGlobal('__DESKTOP__', true);
    try {
      const { chosen, glossary } = await started();
      const settings = useSettingsStore();
      useSpeechPackStore().status = { state: 'ready', pack: TEST_PACK };
      settings.setTranscriptionEngine('local');
      expect(settings.transcription.supports.keyterms).toBe(false);
      chosen.choose('first');
      expect(glossary.missingRequirements).toEqual(['Open “Project first” to use its glossary.']);
      await chosen.open();
      await vi.waitFor(() => expect(glossary.missingRequirements).toEqual([]));
      expect(glossary.validTerms).toEqual(['Oticon']);
      chosen.choose(NO_PROJECT);
      expect(glossary.missingRequirements).toEqual([]);
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it("offers No project when the project's glossary can't be read (GLO-9)", async () => {
    const a = first();
    a.put(GLOSSARY_FILE, 'x');
    const { chosen, glossary } = await started(a);
    chosen.choose('first');
    await chosen.open();
    await vi.waitFor(() => expect(glossary.state).toBe('error'));
    expect(glossary.missingRequirements).toEqual([
      "To run without the project's terms, choose No project on Setup.",
    ]);
    chosen.choose(NO_PROJECT);
    expect(glossary.missingRequirements).toEqual([]);
  });

  it("never takes another project's terms when that one is opened in Analyse", async () => {
    const { chosen, glossary, project } = await started();
    chosen.choose('first');
    await chosen.open();
    await project.openRecent('second');
    expect(glossary.state).toBe('closed');
    expect(glossary.validTerms).toEqual([]);
    expect(glossary.missingRequirements).toHaveLength(1);
    await chosen.open();
    await vi.waitFor(() => expect(glossary.texts).toEqual(['Oticon']));
  });

  it('stays closed when access is refused', async () => {
    const { chosen, glossary, project } = await started();
    mocks.grantOnRequest = false;
    chosen.choose('first');
    expect(await chosen.open()).toBe(false);
    expect(project.notice).toContain("didn't let DeScribe use this folder");
    expect(glossary.state).toBe('closed');
  });

  it('drops the choice of a project that is gone', async () => {
    const { chosen } = await started(memoryFolder('empty'));
    chosen.choose('first');
    expect(await chosen.open()).toBe(false);
    expect(chosen.choice).toBeNull();
  });

  it('chooses a project that was just opened from a folder', async () => {
    const { chosen, glossary, project } = await started();
    pickNext(folderOf('third', ['Demant']));
    await project.openProject();
    chosen.choose('third');
    expect(chosen.projectName).toBe('Project third');
    expect(glossary.texts).toEqual(['Demant']);
  });
});
