import 'fake-indexeddb/auto';
import { flushPromises, mount, type VueWrapper } from '@vue/test-utils';
import { createPinia, setActivePinia } from 'pinia';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { GLOSSARY_FILE } from '../domain/projectGlossary';
import { PROJECT_FILE } from '../domain/sessionFiles';
import { clearCorpusCache } from '../storage/corpusCache';
import { resetKeysForTests } from '../storage/secrets';
import { useChatStore } from '../stores/chat';
import { useGlossaryStore } from '../stores/glossary';
import { useNavStore } from '../stores/nav';
import { useProjectStore } from '../stores/project';
import { useProjectChoiceStore } from '../stores/projectChoice';
import { useRecordingStore } from '../stores/recording';
import { useSettingsStore } from '../stores/settings';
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

  it('says when the glossary cannot be read, and reads it again', async () => {
    first.put(GLOSSARY_FILE, 'x');
    await opened();
    expect(wrapper!.get('[role="alert"]').text()).toContain("isn't one DeScribe can read");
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
