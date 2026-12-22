import { mount, type VueWrapper } from '@vue/test-utils';
import { createPinia, setActivePinia } from 'pinia';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { setBlockText } from '../../domain/summaryEdit';
import { useNavStore } from '../../stores/nav';
import { useProjectStore } from '../../stores/project';
import { useSummaryEditStore } from '../../stores/summaryEdit';
import { makeProjectFile, makeSummaryFile } from '../../testing/projectSeed';
import { makeProjectSession, openForTest } from '../../testing/projectSessions';
import { toSessionText } from '../../domain/corpus/sessionText';
import { makeDoc, withTranslation } from '../../testing/transcriptDoc';
import { resetProjectUi, useProjectUi } from '../composables/useProjectUi';
import UnsavedSummaryNotice from './UnsavedSummaryNotice.vue';

const doc = withTranslation(makeDoc());

describe('UnsavedSummaryNotice', () => {
  let wrapper: VueWrapper | null = null;

  beforeEach(() => {
    setActivePinia(createPinia());
    resetProjectUi();
  });
  afterEach(() => {
    wrapper?.unmount();
    wrapper = null;
    useSummaryEditStore().$dispose();
  });

  /** A draft titled "Mine" that met a conflict when it was left. */
  async function left() {
    const project = useProjectStore();
    openForTest(project, makeProjectFile());
    project.sessions = [makeProjectSession(toSessionText(doc), [], { file: makeSummaryFile(doc) })];
    project.status = 'ready';
    const edit = useSummaryEditStore();
    await edit.start(doc.id);
    edit.change(setBlockText(edit.draft!, { kind: 'title' }, 'Mine', () => false));
    edit.conflict = true;
    await edit.stop();
    wrapper = mount(UnsavedSummaryNotice);
    return { project, edit };
  }
  const button = (name: string) => wrapper!.findAll('button').find((b) => b.text() === name);

  it('names the summary; Open summary shows it, where its own notice takes over', async () => {
    await left();
    expect(wrapper!.get('[role="alert"]').text()).toContain("“Mine” aren't saved.");
    await button('Open summary')!.trigger('click');
    expect(useNavStore().mode).toBe('project');
    expect(useProjectUi().selected).toBe(doc.id);
    expect(wrapper!.find('[role="alert"]').exists()).toBe(false);
  });

  it('Discard changes drops them', async () => {
    const { edit } = await left();
    await button('Discard changes')!.trigger('click');
    expect(edit.sessionId).toBeNull();
    expect(wrapper!.find('[role="alert"]').exists()).toBe(false);
  });

  it('with another project open, says which one to open', async () => {
    const { project } = await left();
    openForTest(project, makeProjectFile({ id: 'other', name: 'Other' }));
    await wrapper!.vm.$nextTick();
    expect(wrapper!.text()).toContain('Open “Hearing at home 2026” in Analyse mode');
    expect(button('Open summary')).toBeUndefined();
  });
});
