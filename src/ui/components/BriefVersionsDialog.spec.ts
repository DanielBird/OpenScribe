import { flushPromises, mount, type VueWrapper } from '@vue/test-utils';
import { createPinia, setActivePinia } from 'pinia';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { PROJECT_FILE } from '../../domain/sessionFiles';
import { PROJECT_MESSAGES, useProjectStore } from '../../stores/project';
import { folderMocks, handleFor, resetFolderMocks } from '../../testing/folderMocks';
import { memoryFolder } from '../../testing/memoryFolder';
import { projectFiles, projectFileText, TEST_BRIEF } from '../../testing/projectSeed';
import BriefVersionsDialog from './BriefVersionsDialog.vue';

vi.mock('../../storage/folder', async (importOriginal) =>
  (await import('../../testing/folderMocks')).mockFolderModule(await importOriginal()),
);

describe('BriefVersionsDialog', () => {
  let wrapper: VueWrapper | null = null;

  beforeEach(() => {
    localStorage.clear();
    resetFolderMocks();
    setActivePinia(createPinia());
  });

  afterEach(() => {
    wrapper?.unmount();
    wrapper = null;
  });

  async function openWith(copyName = 'describe-project-LAPTOP.json') {
    const folder = memoryFolder('P', {
      ...projectFiles([], { brief: TEST_BRIEF }),
      [copyName]: projectFileText({ brief: { ...TEST_BRIEF, context: '' } }),
    });
    folderMocks.stored = { handle: handleFor(folder), projectName: 'P' };
    folderMocks.permission = 'granted';
    const project = useProjectStore();
    await project.init();
    wrapper = mount(BriefVersionsDialog, { props: { open: true }, attachTo: document.body });
    await flushPromises();
    return { folder, project };
  }

  const button = (name: string) => wrapper!.findAll('button').find((b) => b.text() === name)!;
  const click = async (name: string) => {
    await button(name).trigger('click');
    await flushPromises();
  };

  it('shows only the parts that differ, and says when one is empty', async () => {
    await openWith();
    expect(wrapper!.findAll('h3').map((h) => h.text())).toEqual(['In use now', 'From LAPTOP']);
    expect(wrapper!.findAll('dt').map((d) => d.text())).toEqual(['Context', 'Context']);
    expect(wrapper!.findAll('dd').map((d) => d.text())).toEqual([TEST_BRIEF.context, 'Empty']);
  });

  it("names a copy without a computer's name plainly", async () => {
    await openWith('describe-project - Copy.json');
    expect(wrapper!.findAll('h3')[1]!.text()).toBe('Other version');
  });

  it('keeps the one in use, and closes', async () => {
    const { project } = await openWith();
    await click('Keep the one in use');
    expect(project.project?.brief).toEqual(TEST_BRIEF);
    expect(project.briefCopies).toEqual([]);
    expect(wrapper!.emitted('close')).toHaveLength(1);
  });

  it('when the brief has changed since, asks to reload, and then compares with that', async () => {
    const { folder, project } = await openWith();
    folder.put(PROJECT_FILE, projectFileText({ brief: { ...TEST_BRIEF, context: 'Newest' } }));
    await click('Use the other one');
    expect(wrapper!.get('[role="alert"]').text()).toBe(PROJECT_MESSAGES.briefChanged);
    expect(button('Use the other one').attributes('disabled')).toBeDefined();
    await click('Reload');
    expect(wrapper!.findAll('dd')[0]!.text()).toBe('Newest');
    await click('Use the other one');
    expect(project.project?.brief.context).toBe('');
    expect(wrapper!.emitted('close')).toHaveLength(1);
  });
});
