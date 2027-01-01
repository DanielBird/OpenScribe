import 'fake-indexeddb/auto';
import { flushPromises, mount, type VueWrapper } from '@vue/test-utils';
import { createPinia, setActivePinia } from 'pinia';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import twoSpeakers from '../../fixtures/elevenlabs/two-speakers-short.json';
import { GLOSSARY_FILE, type GlossaryEntry, type GlossaryFile } from '../domain/projectGlossary';
import { PROJECT_FILE } from '../domain/sessionFiles';
import { ProviderError } from '../providers/errors';
import { setTranscriptionProviderForTests } from '../providers/index';
import { ELEVENLABS_LIMITS } from '../providers/transcription/elevenlabs/limits';
import { toNormalized } from '../providers/transcription/elevenlabs/mapper';
import type { NormalizedTranscription, TranscriptionInput } from '../providers/transcription/types';
import { clearCorpusCache } from '../storage/corpusCache';
import { resetKeysForTests } from '../storage/secrets';
import { useChatStore } from '../stores/chat';
import { useGlossaryStore } from '../stores/glossary';
import { useJobStore } from '../stores/job';
import { useNavStore } from '../stores/nav';
import { PROJECT_MESSAGES, useProjectStore } from '../stores/project';
import { useProjectChoiceStore } from '../stores/projectChoice';
import { useRecordingStore } from '../stores/recording';
import { useSettingsStore } from '../stores/settings';
import { useTranscriptStore } from '../stores/transcript';
import {
  folderMocks as mocks,
  handleFor,
  pickNext,
  recentEntry,
  resetFolderMocks,
} from '../testing/folderMocks';
import { memoryFolder, type MemoryFolder } from '../testing/memoryFolder';
import { glossaryFileText, projectFiles } from '../testing/projectSeed';
import { probedRecording } from '../testing/recording';
import { makeDoc } from '../testing/transcriptDoc';
import { resetProjectUi, useProjectUi } from './composables/useProjectUi';
import GlossaryView from './views/GlossaryView.vue';
import SetupView from './views/SetupView.vue';

// The project chosen on Setup, and its glossary on the next step (D97), with the real stores.
vi.mock('../storage/folder', async (importOriginal) =>
  (await import('../testing/folderMocks')).mockFolderModule(await importOriginal()),
);

let wrapper: VueWrapper | null = null;
let first: MemoryFolder;
let second: MemoryFolder;

const folderOf = (id: string, terms: string[]) =>
  memoryFolder(id, {
    ...projectFiles([], { id, name: `Project ${id}` }),
    [GLOSSARY_FILE]: glossaryFileText(terms),
  });

beforeEach(async () => {
  localStorage.clear();
  sessionStorage.clear();
  resetKeysForTests();
  resetFolderMocks();
  resetProjectUi();
  await clearCorpusCache();
  setActivePinia(createPinia());
  first = folderOf('first', ['Oticon']);
  second = folderOf('second', ['Philips']);
  mocks.stored = { handle: handleFor(first), projectName: 'Project first' };
  mocks.permission = 'prompt';
  mocks.recent = [
    recentEntry(first, 'first', 'Project first'),
    recentEntry(second, 'second', 'Project second'),
  ];
  await useProjectStore().init();
  useSettingsStore().elevenLabsKey = 'test-key';
  const file = new File(['x'], 'a.wav', { type: 'audio/wav' });
  useRecordingStore().setRecordings([probedRecording(file)], '');
});

afterEach(() => {
  wrapper?.unmount();
  wrapper = null;
  useProjectStore().$dispose();
  vi.restoreAllMocks();
});

const show = (view: typeof SetupView | typeof GlossaryView) => {
  wrapper?.unmount();
  wrapper = mount(view, { attachTo: document.body });
};
const button = (name: string) => wrapper!.findAll('button').find((b) => b.text() === name)!;
const select = () => wrapper!.get<HTMLSelectElement>('[aria-labelledby="setup-project"] select');
const alerts = () => wrapper!.findAll('[role="alert"]').map((a) => a.text());
const disabled = (name: string) => button(name).attributes('disabled') !== undefined;

describe('Setup', () => {
  beforeEach(() => show(SetupView));

  it('has nothing chosen, offers the recent projects and No project, and Next waits', async () => {
    expect(select().element.value).toBe('');
    expect(
      select()
        .findAll('option')
        .map((o) => o.text()),
    ).toEqual(['Choose a project', 'Project first', 'Project second', 'No project']);
    expect(disabled('Next')).toBe(true);
    expect(wrapper!.text()).toContain('Choose a project, or No project.');
    await select().setValue('none');
    expect(disabled('Next')).toBe(false);
    await button('Next').trigger('click');
    await flushPromises();
    expect(useNavStore().step).toBe('glossary');
    expect(mocks.requests).toBe(0);
  });

  it('opens the chosen project on Next, not before', async () => {
    await select().setValue('second');
    expect(mocks.requests).toBe(0);
    await button('Next').trigger('click');
    await vi.waitFor(() => expect(useNavStore().step).toBe('glossary'));
    expect(mocks.requests).toBe(1);
    expect(useProjectStore().project?.id).toBe('second');
  });

  it('stays, and says why, when the project cannot be opened', async () => {
    mocks.grantOnRequest = false;
    await select().setValue('first');
    await button('Next').trigger('click');
    await flushPromises();
    expect(useNavStore().step).toBe('setup');
    expect(wrapper!.get('[role="alert"]').text()).toContain("didn't let DeScribe use this folder");
  });

  it('chooses a project opened from its folder, and opens the Brief of a new one', async () => {
    pickNext(folderOf('third', []));
    await button('Open project…').trigger('click');
    await vi.waitFor(() => expect(select().element.value).toBe('third'));
    expect(useProjectUi().briefOpen).toBe(false);

    const empty = memoryFolder('New one');
    pickNext(empty);
    await button('New project…').trigger('click');
    await vi.waitFor(() => expect(useProjectUi().briefOpen).toBe(true));
    expect(empty.paths()).toContain(PROJECT_FILE);
    expect(select().element.selectedOptions[0]!.textContent.trim()).toBe('New one');
  });

  it('leaves the choice alone when the folder picker is dismissed', async () => {
    await select().setValue('first');
    pickNext(null);
    await button('Open project…').trigger('click');
    await flushPromises();
    expect(select().element.value).toBe('first');
  });

  it('opens no other project while work in this one is running', async () => {
    await useProjectStore().openRecent('first');
    await select().setValue('second');
    useChatStore().messages = [
      { id: 'm', role: 'assistant', status: 'streaming' },
    ] as unknown as ReturnType<typeof useChatStore>['messages'];
    await flushPromises();
    expect(disabled('Next')).toBe(true);
    expect(disabled('Open project…')).toBe(true);
    expect(wrapper!.text()).toContain('Wait until the work in “Project first” has finished.');
    await select().setValue('first');
    expect(disabled('Next')).toBe(false);
  });

  it("says each time that the open project's folder is gone, and goes on once it is back", async () => {
    useProjectChoiceStore().choose('first');
    await useProjectStore().openRecent('first');
    first.failAll('not_found');
    await useProjectStore().refresh();
    const seen = new Set<Element>();
    for (let click = 1; click <= 3; click++) {
      await button('Next').trigger('click');
      await flushPromises();
      expect(alerts()).toEqual([PROJECT_MESSAGES.projectGone('Project first')]);
      // A new element each time, so that it's announced again.
      expect(seen.add(wrapper!.get('[role="alert"]').element).size).toBe(click);
    }
    expect(useNavStore().step).toBe('setup');

    first.failAll(null);
    await button('Next').trigger('click');
    await vi.waitFor(() => expect(useNavStore().step).toBe('glossary'));
  });
});

describe('Glossary', () => {
  async function opened() {
    useProjectChoiceStore().choose('first');
    await useProjectStore().openRecent('first');
    show(GlossaryView);
    await flushPromises();
  }
  const chips = () => wrapper!.findAll('li .chip-term').map((c) => c.text());

  it("shows the project's terms and whose they are", async () => {
    await opened();
    expect(chips()).toEqual(['Oticon']);
    expect(wrapper!.text()).toContain('Shared with everyone in “Project first”.');
    expect(disabled('Run')).toBe(false);
  });

  it('warns that Clear all is for everyone', async () => {
    await opened();
    await button('Clear all').trigger('click');
    await flushPromises();
    expect(wrapper!.get('dialog').text()).toContain(
      "Remove the 1 term for everyone in the project? This can't be undone.",
    );
  });

  it('offers to open the project when another is open, and Run waits', async () => {
    await opened();
    await useProjectStore().openRecent('second');
    await flushPromises();
    expect(chips()).toEqual([]);
    expect(disabled('Run')).toBe(true);
    await button('Open “Project first”').trigger('click');
    await vi.waitFor(() => expect(chips()).toEqual(['Oticon']));
    expect(disabled('Run')).toBe(false);
  });

  it('says why when the chosen project is gone while another is open', async () => {
    await opened();
    await useProjectStore().openRecent('second');
    first.failAll('not_found');
    await flushPromises();
    button('Open “Project first”').element.focus();
    await button('Open “Project first”').trigger('click');
    await flushPromises();
    expect(alerts()).toEqual([PROJECT_MESSAGES.projectGone('Project first')]);
    expect(wrapper!.text()).toContain('Choose a project, or No project.');
    expect(document.activeElement?.id).toBe('glossary-title');
  });

  it("says each time that the open project's folder is gone, and opens it once it is back", async () => {
    await opened();
    first.failAll('not_found');
    await useProjectStore().refresh();
    await flushPromises();
    const seen = new Set<Element>();
    for (let click = 1; click <= 3; click++) {
      await button('Open “Project first”').trigger('click');
      await flushPromises();
      expect(alerts()).toEqual([PROJECT_MESSAGES.projectGone('Project first')]);
      expect(seen.add(wrapper!.get('[role="alert"]').element).size).toBe(click);
    }

    first.failAll(null);
    await button('Open “Project first”').trigger('click');
    await vi.waitFor(() => expect(chips()).toEqual(['Oticon']));
    expect(alerts()).toEqual([]);
  });

  it("doesn't show a message from another page", async () => {
    await opened();
    useProjectStore().notice = PROJECT_MESSAGES.notAProject;
    show(GlossaryView);
    await flushPromises();
    expect(alerts()).toEqual([]);
  });

  describe('with a last transcript, so Run asks first', () => {
    const sent: TranscriptionInput[] = [];
    /** Never, unless a spec says what comes back. */
    let reply: (input: TranscriptionInput) => Promise<NormalizedTranscription>;

    beforeEach(async () => {
      sent.length = 0;
      reply = () => new Promise(() => {});
      setTranscriptionProviderForTests({
        id: 'elevenlabs',
        model: 'scribe_v2',
        supports: { keyterms: true, zeroRetention: true, numSpeakers: true, autoDetect: true },
        limits: ELEVENLABS_LIMITS,
        languages: ['en'],
        transcribe: (input) => {
          sent.push(input);
          return reply(input);
        },
      });
      await useTranscriptStore().setDoc(makeDoc());
      useNavStore().goTo('glossary');
      await opened();
    });

    afterEach(() => {
      useJobStore().$dispose();
      useTranscriptStore().$dispose();
      setTranscriptionProviderForTests(null);
    });

    /** Clicks Run in the question. The view's dialog comes after the editor's own. */
    async function confirm() {
      const question = wrapper!.findAll('dialog').at(-1)!;
      expect(question.attributes('open')).toBeDefined();
      await question
        .findAll('button')
        .find((b) => b.text() === 'Run')!
        .trigger('click');
      await flushPromises();
    }

    it.each([
      ['access to the folder ends', 'permission'],
      ['the folder disappears', 'not_found'],
    ] as const)('sends nothing, and stays, when %s while it asks', async (_what, kind) => {
      await button('Run').trigger('click');
      first.failAll(kind);
      await useProjectStore().refresh();
      await flushPromises();
      await confirm();
      expect(sent).toEqual([]);
      expect(useNavStore().step).toBe('glossary');
      expect(disabled('Run')).toBe(true);
      expect(wrapper!.text()).toContain('Open “Project first” to use its glossary.');
      expect(document.activeElement?.id).toBe('glossary-title');

      first.failAll(null);
      await button('Open “Project first”').trigger('click');
      await vi.waitFor(() => expect(disabled('Run')).toBe(false));
      await button('Run').trigger('click');
      await confirm();
      expect(sent.map(({ keyterms }) => keyterms)).toEqual([['Oticon']]);
      expect(useNavStore().step).toBe('output');
    });

    it("stays when a colleague's term would have a finished file sent again, and says so", async () => {
      const names = () => sent.map(({ file }) => file.name);
      const files = ['a.wav', 'b.wav'].map((name) => new File(['x'], name, { type: 'audio/wav' }));
      useRecordingStore().setRecordings(
        files.map((file) => probedRecording(file)),
        'Interview',
      );
      reply = (input) =>
        input.file === files[0]
          ? Promise.resolve(toNormalized(twoSpeakers))
          : Promise.reject(new ProviderError('network', 'offline'));
      await useJobStore().start();
      expect(names()).toEqual(['a.wav', 'b.wav']);
      const note = () => wrapper!.get('[data-testid="step-footer"] [role="status"]').text();

      await button('Run').trigger('click');
      expect(note()).toBe('');
      first.put(GLOSSARY_FILE, glossaryFileText(['Oticon', 'Demant']));
      await useProjectStore().refresh();
      await flushPromises();
      await confirm();
      expect(names()).toEqual(['a.wav', 'b.wav']);
      expect(useNavStore().step).toBe('glossary');
      expect(note()).toContain('1 finished recording will be transcribed again, and billed');
      expect(document.activeElement?.id).toBe('glossary-title');

      await button('Run').trigger('click');
      await confirm();
      expect(names()).toEqual(['a.wav', 'b.wav', 'a.wav', 'b.wav']);
      expect(useNavStore().step).toBe('output');
    });
  });

  it('says when the glossary cannot be read, and reads it again', async () => {
    first.put(GLOSSARY_FILE, 'x');
    await opened();
    expect(wrapper!.get('[role="alert"]').text()).toContain("can't read describe-glossary.json");
    expect(wrapper!.get('.missing').text()).toContain('choose No project on Setup');
    expect(disabled('Run')).toBe(true);
    first.put(GLOSSARY_FILE, glossaryFileText(['Demant']));
    await button('Try again').trigger('click');
    await vi.waitFor(() => expect(chips()).toEqual(['Demant']));
  });

  it('says when a change was not saved, and saves it on Try again', async () => {
    await opened();
    first.failOn(GLOSSARY_FILE, 'io');
    useGlossaryStore().addFromText('Demant');
    await useProjectStore().saveGlossary();
    await flushPromises();
    expect(wrapper!.get('.save-error').text()).toContain('Try again');
    first.failOn(GLOSSARY_FILE, null);
    await button('Try again').trigger('click');
    await vi.waitFor(() => expect(wrapper!.find('.save-error').exists()).toBe(false));
    expect(first.text(GLOSSARY_FILE)).toContain('Demant');
  });

  describe('while a term is being edited', () => {
    const mine: GlossaryEntry = { id: 'mine', text: 'Oticon', at: '2026-10-01T09:00:00.000Z' };
    const later = '2026-10-02T09:00:00.000Z';
    const editInput = () => wrapper!.find<HTMLInputElement>('input.edit-input');

    /** Puts a colleague's version of the file in the folder, and reads it. */
    async function arrives(...entries: GlossaryEntry[]) {
      first.put(GLOSSARY_FILE, glossaryFileText(entries));
      await useProjectStore().retryGlossary();
      await flushPromises();
    }

    beforeEach(async () => {
      first.put(GLOSSARY_FILE, glossaryFileText([mine]));
      await opened();
      await wrapper!.get('li .chip-term').trigger('click');
      await flushPromises();
    });

    it("goes on with a colleague's own version of it, and saves over both", async () => {
      const input = editInput().element;
      await editInput().setValue('Oticon A/S');
      await arrives(mine, { id: 'theirs', text: 'Oticon', at: later });

      // The same element: a new one would lose the focus, and the browser's blur would save half-typed text.
      expect(editInput().element).toBe(input);
      expect(document.activeElement).toBe(input);
      expect(input.value).toBe('Oticon A/S');
      expect(wrapper!.text()).not.toContain('A colleague deleted');

      await editInput().trigger('keydown', { key: 'Enter' });
      await flushPromises();
      expect(chips()).toEqual(['Oticon A/S']);
      expect(document.activeElement).toBe(wrapper!.get('li .chip-term').element);
      await useProjectStore().saveGlossary();
      const { terms } = JSON.parse(first.text(GLOSSARY_FILE)!) as GlossaryFile;
      expect(terms).toEqual([
        expect.objectContaining({ id: 'mine', text: '', removed: true }),
        expect.objectContaining({ id: 'theirs', text: 'Oticon A/S' }),
      ]);
    });

    it("keeps a colleague's spelling when nothing was typed", async () => {
      await arrives(mine, { id: 'theirs', text: 'OTICON', at: later });
      expect(editInput().element.value).toBe('OTICON');
      await editInput().trigger('blur');
      expect(chips()).toEqual(['OTICON']);
    });

    it('says so when a colleague deleted it', async () => {
      await editInput().setValue('Oticon A/S');
      await arrives({ ...mine, text: '', at: later, removed: true });
      expect(editInput().exists()).toBe(false);
      expect(wrapper!.text()).toContain('A colleague deleted Oticon.');
    });
  });

  it('says that terms for no project are not saved, once there are any', async () => {
    useProjectChoiceStore().choose('none');
    show(GlossaryView);
    const note = "These terms aren't saved.";
    expect(wrapper!.text()).not.toContain(note);
    useGlossaryStore().addFromText('x');
    await flushPromises();
    expect(wrapper!.text()).toContain(note);
  });
});
