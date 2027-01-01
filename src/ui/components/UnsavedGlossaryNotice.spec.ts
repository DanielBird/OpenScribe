import 'fake-indexeddb/auto';
import { mount, type VueWrapper } from '@vue/test-utils';
import { createPinia, setActivePinia } from 'pinia';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { addTerms, GLOSSARY_FILE } from '../../domain/projectGlossary';
import { useProjectStore } from '../../stores/project';
import { pickNext, resetFolderMocks } from '../../testing/folderMocks';
import { memoryFolder } from '../../testing/memoryFolder';
import { glossaryFileText, glossaryTexts, projectFiles } from '../../testing/projectSeed';
import { docAt } from '../../testing/transcriptDoc';
import UnsavedGlossaryNotice from './UnsavedGlossaryNotice.vue';

vi.mock('../../storage/folder', async (importOriginal) =>
  (await import('../../testing/folderMocks')).mockFolderModule(await importOriginal()),
);

const folderOf = (id: string) =>
  memoryFolder(id, {
    ...projectFiles([docAt(1)], { id, name: id }),
    [GLOSSARY_FILE]: glossaryFileText(['Oticon']),
  });

describe('UnsavedGlossaryNotice', () => {
  let wrapper: VueWrapper;

  beforeEach(() => {
    resetFolderMocks();
    setActivePinia(createPinia());
    wrapper = mount(UnsavedGlossaryNotice);
  });
  afterEach(() => {
    wrapper.unmount();
    useProjectStore().$dispose();
  });

  const alerts = () => wrapper.findAll('[role="alert"]');
  const click = (name: string) =>
    wrapper
      .findAll('button')
      .find((b) => b.text() === name)!
      .trigger('click');

  /** "First" was closed with a change that can't be saved. */
  async function left() {
    const project = useProjectStore();
    const first = folderOf('First');
    pickNext(first);
    await project.openProject();
    first.failOn(GLOSSARY_FILE, 'io');
    project.changeGlossary((e) => addTerms(e, ['mine'], Date.now()).entries);
    pickNext(folderOf('Second'));
    await project.openProject();
    await vi.waitFor(() => expect(alerts()).toHaveLength(1));
    return { first };
  }

  it('names the project, and goes once Try again has saved the changes', async () => {
    expect(alerts()).toHaveLength(0);
    const { first } = await left();
    expect(alerts()[0]!.get('p').text()).toBe(
      "Your changes to the glossary of “First” aren't saved.",
    );
    first.failOn(GLOSSARY_FILE, null);
    await click('Try again');
    await vi.waitFor(() =>
      expect(glossaryTexts(first.text(GLOSSARY_FILE))).toEqual(['Oticon', 'mine']),
    );
    await vi.waitFor(() => expect(alerts()).toHaveLength(0));
  });

  it('shows again when Try again fails', async () => {
    const { first } = await left();
    first.failOn(GLOSSARY_FILE, null);
    first.put(GLOSSARY_FILE, 'x');
    await click('Try again');
    await vi.waitFor(() =>
      expect(alerts()[0]?.get('p').text()).toBe(
        "Your changes to the glossary of “First” aren't saved. DeScribe can't read describe-glossary.json. " +
          "It's damaged. Restore an earlier version of it in OneDrive.",
      ),
    );
  });

  it('Discard changes drops them', async () => {
    await left();
    await click('Discard changes');
    expect(alerts()).toHaveLength(0);
  });
});
