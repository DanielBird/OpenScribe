import { flushPromises, mount, type VueWrapper } from '@vue/test-utils';
import { createPinia, setActivePinia } from 'pinia';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ref } from 'vue';
import { toSessionText } from '../../domain/corpus/sessionText';
import { ProviderError } from '../../providers/errors';
import { useJobStore } from '../../stores/job';
import { useNavStore } from '../../stores/nav';
import { usePipelineStore, type PipelineJob } from '../../stores/pipeline';
import { usePlaybackStore } from '../../stores/playback';
import { useProjectStore } from '../../stores/project';
import { useSettingsStore } from '../../stores/settings';
import { useTranscriptStore } from '../../stores/transcript';
import { useTranslationStore } from '../../stores/translation';
import { makeProjectFile, makeSummaryFile } from '../../testing/projectSeed';
import { makeProjectSession, openForTest } from '../../testing/projectSessions';
import {
  makeDoc,
  makeJoinedDoc,
  TEST_TRANSLATION_TEXTS,
  withEditedTurn,
  withTranslation,
} from '../../testing/transcriptDoc';
import { resetProjectUi, useProjectUi } from '../composables/useProjectUi';
import AddToProjectButton from '../components/AddToProjectButton.vue';
import AudioBar from '../components/AudioBar.vue';
import ExportButton from '../components/ExportButton.vue';
import JobStatus from '../components/JobStatus.vue';
import MatchSpeakersDialog from '../components/MatchSpeakersDialog.vue';
import ReplaceDialog from '../components/ReplaceDialog.vue';
import SpeakerPanel from '../components/SpeakerPanel.vue';
import SummariseDialog from '../components/SummariseDialog.vue';
import TranslateButton from '../components/TranslateButton.vue';
import TurnList from '../components/TurnList.vue';
import VersionToggle from '../components/VersionToggle.vue';
import OutputView from './OutputView.vue';

vi.mock('../../storage/idb', () => ({
  saveLastTranscript: vi.fn(() => Promise.resolve(true)),
  loadLastTranscript: vi.fn(() => Promise.resolve(null)),
  saveTranscriptLink: vi.fn(() => Promise.resolve(true)),
}));

describe('OutputView', () => {
  let wrapper: VueWrapper | null = null;

  beforeEach(() => {
    localStorage.clear();
    sessionStorage.clear();
    setActivePinia(createPinia());
  });

  afterEach(() => {
    wrapper?.unmount();
    wrapper = null;
    usePlaybackStore().$dispose();
    useTranscriptStore().$dispose();
    vi.restoreAllMocks();
  });

  const footer = () => wrapper!.find('[data-testid="step-footer"]');
  const showsTranscript = () => wrapper!.findComponent(TurnList).exists();

  it('keeps the hidden h1 that takes focus on step change', () => {
    wrapper = mount(OutputView);
    const h1 = wrapper.get('h1');
    expect(h1.text()).toBe('Output');
    expect(h1.classes()).toContain('visually-hidden');
    expect(h1.attributes('tabindex')).toBe('-1');
    expect(wrapper.get('section').attributes('aria-labelledby')).toBe(h1.attributes('id'));
  });

  it('shows the empty state without a doc or a run', () => {
    wrapper = mount(OutputView);
    expect(wrapper.text()).toContain('No transcript yet. Start on the Setup tab.');
    expect(footer().exists()).toBe(false);
  });

  it('shows the transcript: header, speakers and turns', async () => {
    await useTranscriptStore().setDoc(makeDoc());
    useJobStore().status = 'done';
    wrapper = mount(OutputView);
    expect(wrapper.get('h2').text()).toBe('interview.mp3');
    expect(wrapper.findComponent(SpeakerPanel).exists()).toBe(true);
    expect(wrapper.findAll('li.turn')).toHaveLength(5);
    expect(wrapper.findComponent(JobStatus).exists()).toBe(false);
    expect(footer().exists()).toBe(false);
  });

  it('offers the download, the translation and the version switch in the actions row', async () => {
    await useTranscriptStore().setDoc(makeDoc());
    wrapper = mount(OutputView);
    const actions = wrapper.get('.actions');
    expect(actions.findComponent(ExportButton).exists()).toBe(true);
    expect(actions.findComponent(TranslateButton).exists()).toBe(true);
    expect(actions.findComponent(VersionToggle).exists()).toBe(true);
  });

  describe('Open summary', () => {
    /** The transcript on Output, in the open project, with or without its summary. */
    async function inProject(withSummary: boolean) {
      const doc = makeDoc();
      const transcript = useTranscriptStore();
      await transcript.setDoc(doc);
      const project = useProjectStore();
      project.status = 'ready';
      openForTest(project, makeProjectFile());
      const session = makeProjectSession(
        toSessionText(doc),
        [],
        withSummary ? { file: makeSummaryFile(doc) } : null,
      );
      project.sessions = [session];
      transcript.linkToProject(session.transcriptFile.name, session.transcriptFile.stat);
      return doc;
    }

    const openSummary = () =>
      wrapper!.findAll('.actions button').find((b) => b.text() === 'Open summary');

    afterEach(() => resetProjectUi());

    it("shows the session's summary in Analyse mode, in place of the chat", async () => {
      const doc = await inProject(true);
      wrapper = mount(OutputView);
      expect(wrapper.findAll('.actions button').map((b) => b.text())).not.toContain(
        'Add to project…',
      );
      await openSummary()!.trigger('click');
      expect(useNavStore().mode).toBe('project');
      expect(useProjectUi().selected).toBe(doc.id);
    });

    it('is not offered before the summary is made, nor for a transcript in no project', async () => {
      await inProject(false);
      wrapper = mount(OutputView);
      expect(openSummary()).toBeUndefined();
      wrapper.unmount();

      await useTranscriptStore().setDoc(makeDoc({ id: 'other' }));
      wrapper = mount(OutputView);
      expect(openSummary()).toBeUndefined();
    });

    describe('Summarise, for a transcript added without a summary (D62)', () => {
      // Not the confirm button of the closed key dialog.
      const summarise = () =>
        wrapper!
          .findAll('.actions button')
          .find((b) => b.text() === 'Summarise' && !b.element.closest('dialog'));

      it('takes the place of Open summary, and summarises this session', async () => {
        useSettingsStore().claudeKey = 'test-key';
        const doc = await inProject(false);
        const run = vi.spyOn(usePipelineStore(), 'summarise').mockResolvedValue(undefined);
        wrapper = mount(OutputView);
        expect(openSummary()).toBeUndefined();
        await summarise()!.trigger('click');
        expect(run).toHaveBeenCalledWith([doc.id]);
        expect(wrapper.findComponent(SummariseDialog).props('open')).toBe(false);
      });

      it('asks for the key first when it is missing', async () => {
        const doc = await inProject(false);
        const run = vi.spyOn(usePipelineStore(), 'summarise').mockResolvedValue(undefined);
        wrapper = mount(OutputView);
        await summarise()!.trigger('click');
        const dialog = wrapper.findComponent(SummariseDialog);
        expect(dialog.props()).toMatchObject({ open: true, title: 'Summarise', translates: true });
        expect(run).not.toHaveBeenCalled();

        useSettingsStore().claudeKey = 'test-key';
        dialog.vm.$emit('confirm');
        await flushPromises();
        expect(run).toHaveBeenCalledWith([doc.id]);
        expect(dialog.props('open')).toBe(false);
      });

      it('is not offered once there is a summary, nor for a transcript in no project', async () => {
        await inProject(true);
        wrapper = mount(OutputView);
        expect(summarise()).toBeUndefined();
        wrapper.unmount();

        await useTranscriptStore().setDoc(makeDoc({ id: 'other' }));
        wrapper = mount(OutputView);
        expect(summarise()).toBeUndefined();
      });
    });
  });

  it('orders Edit text, Download .docx, then Add to project, which is the primary button', async () => {
    await useTranscriptStore().setDoc(makeDoc());
    useProjectStore().status = 'none';
    wrapper = mount(OutputView);
    // The row's own buttons, not those of its (closed) dialogs.
    const buttons = wrapper
      .get('.actions')
      .findAll('button')
      .filter((b) => !b.element.closest('dialog'));
    const names = buttons.map((b) => b.text());
    const at = (name: string) => names.indexOf(name);
    expect(at('Edit text')).toBe(0);
    expect(at('Download .docx')).toBeGreaterThan(at('Edit text'));
    expect(at('Add to project…')).toBe(at('Download .docx') + 1);
    expect(buttons.filter((b) => b.classes('button-primary')).map((b) => b.text())).toEqual([
      'Add to project…',
    ]);
  });

  it('shows the English texts when the view is English, and the original otherwise', async () => {
    const transcript = useTranscriptStore();
    await transcript.setDoc(withTranslation(makeDoc()));
    wrapper = mount(OutputView);
    const list = () => wrapper!.getComponent(TurnList);
    expect(list().props('texts')).toBeUndefined();
    expect(list().props('lang')).toBe('de');

    transcript.view = 'en';
    await flushPromises();
    expect(list().props('texts')).toEqual(TEST_TRANSLATION_TEXTS);
    expect(list().props('lang')).toBe('en');
    expect(wrapper.findAll('li.turn .text')[0]?.text()).toBe(TEST_TRANSLATION_TEXTS.t1);
  });

  describe('Edit text', () => {
    const editButton = () =>
      wrapper!.findAll('.actions button').find((b) => ['Edit text', 'Done'].includes(b.text()));
    // The last live region in the row; Translate has its own.
    const announcement = () => wrapper!.findAll('.actions [role="status"]').at(-1)?.text();

    it('comes first in the actions row and turns the turns into boxes, showing the Original', async () => {
      const transcript = useTranscriptStore();
      await transcript.setDoc(withTranslation(makeDoc()));
      transcript.view = 'en';
      wrapper = mount(OutputView);
      expect(wrapper.get('.actions button').text()).toBe('Edit text');
      expect(wrapper.findAll('li.turn textarea')).toHaveLength(0);

      await editButton()!.trigger('click');
      expect(transcript.view).toBe('original');
      expect(editButton()!.text()).toBe('Done');
      expect(wrapper.getComponent(TurnList).props('editable')).toBe(true);
      expect(wrapper.findAll('li.turn textarea')).toHaveLength(5);
      expect(announcement()).toBe('Editing');

      await editButton()!.trigger('click');
      expect(editButton()!.text()).toBe('Edit text');
      expect(wrapper.findAll('li.turn textarea')).toHaveLength(0);
      expect(announcement()).toBe('Editing finished');
    });

    it('hides the version switch and Translate while editing, and keeps the download', async () => {
      await useTranscriptStore().setDoc(withTranslation(makeDoc()));
      wrapper = mount(OutputView);
      const actions = () => wrapper!.get('.actions');

      await editButton()!.trigger('click');
      expect(actions().findComponent(VersionToggle).exists()).toBe(false);
      expect(actions().findComponent(TranslateButton).exists()).toBe(false);
      expect(actions().findComponent(ExportButton).exists()).toBe(true);
      expect(wrapper.findComponent(SpeakerPanel).exists()).toBe(true);

      await editButton()!.trigger('click');
      expect(actions().findComponent(VersionToggle).exists()).toBe(true);
      expect(actions().findComponent(TranslateButton).exists()).toBe(true);
    });

    it('is not offered while a translation runs', async () => {
      await useTranscriptStore().setDoc(makeDoc());
      const translation = useTranslationStore();
      translation.status = 'running';
      wrapper = mount(OutputView);
      expect(editButton()).toBeUndefined();

      translation.status = 'idle';
      await flushPromises();
      expect(editButton()?.text()).toBe('Edit text');
    });

    it('saves what is typed to the transcript', async () => {
      const transcript = useTranscriptStore();
      await transcript.setDoc(makeDoc());
      wrapper = mount(OutputView);
      await editButton()!.trigger('click');
      await wrapper.findAll('li.turn textarea')[1]!.setValue('Danke schön.');
      expect(transcript.doc?.turns[1]?.text).toBe('Danke schön.');
    });

    it('is off when the view opens again', async () => {
      await useTranscriptStore().setDoc(makeDoc());
      wrapper = mount(OutputView);
      await editButton()!.trigger('click');
      wrapper.unmount();

      wrapper = mount(OutputView);
      expect(editButton()?.text()).toBe('Edit text');
      expect(wrapper.findAll('li.turn textarea')).toHaveLength(0);
    });
  });

  describe('Find and replace', () => {
    const replaceButton = () =>
      wrapper!
        .findAll('.actions button')
        .find((b) => b.attributes('aria-label') === 'Find and replace…');
    const editButton = () =>
      wrapper!.findAll('.actions button').find((b) => ['Edit text', 'Done'].includes(b.text()));
    const dialog = () => wrapper!.getComponent(ReplaceDialog);

    it('comes right after Edit text, and opens the dialog for the version on screen', async () => {
      const transcript = useTranscriptStore();
      await transcript.setDoc(withTranslation(makeDoc()));
      transcript.view = 'en';
      wrapper = mount(OutputView, { attachTo: document.body });
      const names = wrapper.findAll('.actions > button').map((b) => b.attributes('aria-label'));
      expect(names.indexOf('Find and replace…')).toBe(names.indexOf('Edit text') + 1);
      expect(dialog().props('open')).toBe(false);

      await replaceButton()!.trigger('click');
      expect(dialog().props('open')).toBe(true);
      expect(dialog().text()).toContain('In the English translation');
      expect(dialog().props('initialFind')).toBe('');

      dialog().vm.$emit('close');
      await flushPromises();
      expect(dialog().props('open')).toBe(false);
    });

    it('is hidden while editing', async () => {
      await useTranscriptStore().setDoc(makeDoc());
      wrapper = mount(OutputView);
      expect(replaceButton()).toBeDefined();
      await editButton()!.trigger('click');
      expect(replaceButton()).toBeUndefined();
      await editButton()!.trigger('click');
      expect(replaceButton()).toBeDefined();
    });

    it('is hidden while a translation runs', async () => {
      await useTranscriptStore().setDoc(makeDoc());
      const translation = useTranslationStore();
      translation.status = 'running';
      wrapper = mount(OutputView);
      expect(replaceButton()).toBeUndefined();
      translation.status = 'idle';
      await flushPromises();
      expect(replaceButton()).toBeDefined();
    });

    it('is hidden while the pipeline works on this transcript', async () => {
      await useTranscriptStore().setDoc(makeDoc());
      vi.spyOn(usePipelineStore(), 'jobFor').mockReturnValue({} as PipelineJob);
      wrapper = mount(OutputView);
      expect(replaceButton()).toBeUndefined();
      expect(editButton()).toBeUndefined();
    });

    it('is not offered without turns', async () => {
      await useTranscriptStore().setDoc(makeDoc({ speakers: [], turns: [] }));
      wrapper = mount(OutputView);
      expect(replaceButton()).toBeUndefined();
      expect(wrapper.findComponent(ReplaceDialog).exists()).toBe(false);
    });

    /** Selects from `startNode` at `start` to `endNode` at `end`. */
    function select(startNode: Node, start: number, endNode: Node, end: number): void {
      const range = document.createRange();
      range.setStart(startNode, start);
      range.setEnd(endNode, end);
      const selection = window.getSelection()!;
      selection.removeAllRanges();
      selection.addRange(range);
    }
    const turnText = (index: number) =>
      wrapper!.findAll('li.turn .text')[index]!.element.firstChild!;

    it('fills Find with the text selected in a turn', async () => {
      await useTranscriptStore().setDoc(makeDoc());
      wrapper = mount(OutputView, { attachTo: document.body });
      // t1: "Guten Tag und willkommen zu unserem Gespräch."
      select(turnText(0), 6, turnText(0), 9);
      await replaceButton()!.trigger('click');
      expect(dialog().props('initialFind')).toBe('Tag');
    });

    it('ignores a selection across two turns, or one too long to be a name', async () => {
      await useTranscriptStore().setDoc(
        withEditedTurn(makeDoc(), 't2', `Danke ${'sehr '.repeat(30)}.`),
      );
      wrapper = mount(OutputView, { attachTo: document.body });
      select(turnText(0), 6, turnText(1), 3);
      await replaceButton()!.trigger('click');
      expect(dialog().props('initialFind')).toBe('');

      dialog().vm.$emit('close');
      await flushPromises();
      select(turnText(1), 0, turnText(1), 120);
      await replaceButton()!.trigger('click');
      expect(dialog().props('initialFind')).toBe('');
      window.getSelection()!.removeAllRanges();
    });
  });

  describe('Delete turns (D77)', () => {
    const button = (name: string | RegExp) =>
      wrapper!.findAll<HTMLButtonElement>('.title-block > .actions > button').find((b) => {
        const label = b.attributes('aria-label') ?? b.text();
        return typeof name === 'string' ? label === name : name.test(label);
      });
    const binButton = () => button('Delete turns…');
    const boxes = () => wrapper!.findAll<HTMLInputElement>('li.turn input[type="checkbox"]');
    const hint = () => wrapper!.get('.actions .hint').text();
    const announcement = () => wrapper!.findAll('.actions > [role="status"]').at(-1)?.text();
    const dialog = () => wrapper!.get('dialog.confirm-dialog[open]');
    const dialogButton = (name: string) =>
      dialog()
        .findAll('button')
        .find((b) => b.text() === name)!;

    /** Output with `doc`, selecting, and the turns at `ticks` ticked. */
    async function selecting(ticks: number[], doc = makeDoc()) {
      const transcript = useTranscriptStore();
      await transcript.setDoc(doc);
      wrapper = mount(OutputView, { attachTo: document.body });
      await binButton()!.trigger('click');
      await flushPromises();
      for (const i of ticks) await boxes()[i]!.trigger('click');
      return transcript;
    }

    it('comes after Find and replace, and turns on checkboxes with only its own actions', async () => {
      await useTranscriptStore().setDoc(withTranslation(makeDoc()));
      wrapper = mount(OutputView, { attachTo: document.body });
      const names = wrapper
        .findAll('.title-block > .actions > button')
        .map((b) => b.attributes('aria-label'));
      expect(names.indexOf('Delete turns…')).toBe(names.indexOf('Find and replace…') + 1);
      expect(boxes()).toHaveLength(0);

      await binButton()!.trigger('click');
      await flushPromises();
      expect(boxes()).toHaveLength(5);
      expect(document.activeElement).toBe(button('Cancel')!.element);
      expect(announcement()).toBe('Selecting turns to delete');
      expect(binButton()).toBeUndefined();
      expect(button('Edit text')).toBeUndefined();
      expect(button('Find and replace…')).toBeUndefined();
      for (const other of [TranslateButton, ExportButton, AddToProjectButton]) {
        expect(wrapper.findComponent(other).exists()).toBe(false);
      }
      expect(wrapper.findComponent(VersionToggle).exists()).toBe(true);
    });

    it('counts the ticks, and offers Delete with some but not all of the turns', async () => {
      await selecting([]);
      expect(button('Delete turns')!.element.disabled).toBe(true);
      expect(hint()).toBe('Shift+click for a range');
      await boxes()[1]!.trigger('click');
      expect(button('Delete 1 turn')!.element.disabled).toBe(false);

      await boxes()[0]!.trigger('click');
      boxes()[4]!.element.dispatchEvent(new MouseEvent('click', { bubbles: true, shiftKey: true }));
      await flushPromises();
      expect(button('Delete 5 turns')!.element.disabled).toBe(true);
      expect(hint()).toBe('Keep at least one turn');
    });

    it('deletes once confirmed, and is done', async () => {
      const transcript = await selecting([1, 2]);
      await button('Delete 2 turns')!.trigger('click');
      expect(dialog().get('h2').text()).toBe('Delete 2 turns?');
      expect(dialog().get('.message').text()).toBe("This can't be undone.");
      expect(transcript.doc!.turns).toHaveLength(5);

      await dialogButton('Delete').trigger('click');
      await flushPromises();
      expect(transcript.doc!.turns.map((t) => t.id)).toEqual(['t1', 't4', 't5']);
      expect(wrapper!.findAll('li.turn')).toHaveLength(3);
      expect(boxes()).toHaveLength(0);
      expect(announcement()).toBe('2 turns deleted');
      expect(document.activeElement).toBe(binButton()!.element);
    });

    it('deletes nothing on Cancel: in the dialog, with the ticks kept, and in the row', async () => {
      const transcript = await selecting([1]);
      const doc = transcript.doc;
      await button('Delete 1 turn')!.trigger('click');
      await dialogButton('Cancel').trigger('click');
      await flushPromises();
      expect(wrapper!.find('dialog.confirm-dialog[open]').exists()).toBe(false);
      expect(boxes()[1]!.element.checked).toBe(true);

      await button('Cancel')!.trigger('click');
      await flushPromises();
      expect(transcript.doc).toBe(doc);
      expect(boxes()).toHaveLength(0);
      expect(document.activeElement).toBe(binButton()!.element);

      await binButton()!.trigger('click');
      expect(boxes().some((b) => b.element.checked)).toBe(false);
    });

    it('says that the English and the project change too, and works in the English view', async () => {
      const transcript = await selecting([], withTranslation(makeDoc()));
      transcript.view = 'en';
      transcript.projectLink = {
        docId: transcript.doc!.id,
        projectId: 'p1',
        projectName: 'Hearing at home',
        fileName: 'a.transcript.json',
        stat: { size: 1, lastModified: 1 },
      };
      await flushPromises();
      await boxes()[0]!.trigger('click');
      await button('Delete 1 turn')!.trigger('click');
      expect(dialog().get('.message').text()).toBe(
        "This can't be undone. The English is deleted too. The transcript in the project Hearing at home changes too.",
      );
      await dialogButton('Delete').trigger('click');
      await flushPromises();
      expect(transcript.view).toBe('en');
      expect(transcript.doc!.translations.en!.texts).not.toHaveProperty('t1');
      expect(wrapper!.get('li.turn .text').text()).toBe(TEST_TRANSLATION_TEXTS.t2);
    });

    describe('Select Fillers', () => {
      /** The five turns, saying these instead. */
      const saying = (...said: string[]) => {
        const doc = makeDoc();
        return { ...doc, turns: doc.turns.map((t, i) => ({ ...t, text: said[i] ?? t.text })) };
      };
      const ticks = () => boxes().map((b) => b.element.checked);

      it('comes before Cancel, and ticks the filler turns beside those already ticked', async () => {
        const transcript = await selecting([2], saying('Yes.', 'Mm-hmm.'));
        const names = wrapper!.findAll('.title-block > .actions > button').map((b) => b.text());
        expect(names).toEqual(['Select Fillers', 'Cancel', 'Delete 1 turn']);
        await button('Select Fillers')!.trigger('click');
        expect(ticks()).toEqual([true, true, true, false, false]);
        expect(announcement()).toBe('2 turns selected');
        expect(transcript.doc!.turns).toHaveLength(5);

        await boxes()[0]!.trigger('click');
        await button('Delete 2 turns')!.trigger('click');
        await dialogButton('Delete').trigger('click');
        await flushPromises();
        expect(transcript.doc!.turns.map((t) => t.id)).toEqual(['t1', 't4', 't5']);
      });

      it('says when it finds nothing, until the next tick', async () => {
        await selecting([]);
        await button('Select Fillers')!.trigger('click');
        expect(ticks()).not.toContain(true);
        expect(hint()).toBe('No fillers found');
        await boxes()[0]!.trigger('click');
        expect(hint()).toBe('Shift+click for a range');

        await button('Select Fillers')!.trigger('click');
        expect(hint()).toBe('No fillers found');
        await button('Cancel')!.trigger('click');
        await flushPromises();
        await binButton()!.trigger('click');
        expect(hint()).toBe('Shift+click for a range');
      });

      it('reads the version on screen', async () => {
        const doc = withTranslation(makeDoc(), { ...TEST_TRANSLATION_TEXTS, t4: 'Right.' });
        const transcript = await selecting([], doc);
        await button('Select Fillers')!.trigger('click');
        expect(hint()).toBe('No fillers found');
        transcript.view = 'en';
        await flushPromises();
        expect(hint()).toBe('Shift+click for a range');
        await button('Select Fillers')!.trigger('click');
        expect(ticks()).toEqual([false, false, false, true, false]);
      });
    });

    it('is not offered while editing, while a translation runs, or without turns', async () => {
      const transcript = useTranscriptStore();
      await transcript.setDoc(makeDoc());
      wrapper = mount(OutputView);
      await button('Edit text')!.trigger('click');
      expect(binButton()).toBeUndefined();
      await button('Done')!.trigger('click');
      expect(binButton()).toBeDefined();

      useTranslationStore().status = 'running';
      await flushPromises();
      expect(binButton()).toBeUndefined();
      useTranslationStore().status = 'idle';

      await transcript.setDoc(makeDoc({ speakers: [], turns: [] }));
      await flushPromises();
      expect(binButton()).toBeUndefined();
    });

    it('stops when the pipeline starts on this transcript', async () => {
      const working = ref(false);
      vi.spyOn(usePipelineStore(), 'jobFor').mockImplementation(() =>
        working.value ? ({} as PipelineJob) : null,
      );
      await selecting([1]);
      working.value = true;
      await flushPromises();
      expect(boxes()).toHaveLength(0);
      expect(binButton()).toBeUndefined();
    });
  });

  it('gives a turn to the speaker chosen from its name (D69)', async () => {
    const transcript = useTranscriptStore();
    await transcript.setDoc(makeDoc());
    wrapper = mount(OutputView, { attachTo: document.body });
    await wrapper.findAll('li.turn button.speaker')[0]!.trigger('click');
    await wrapper.get('li.turn select').setValue('speaker_1');
    expect(transcript.doc?.turns[0]?.speakerId).toBe('speaker_1');
    expect(wrapper.findAll('li.turn .speaker')[0]!.text()).toBe('Speaker 2');
  });

  describe('playback', () => {
    beforeEach(() => {
      vi.spyOn(URL, 'createObjectURL').mockReturnValue('blob:audio');
      vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => undefined);
    });

    it('shows the player below the turns, with timestamps as text until audio is attached', async () => {
      await useTranscriptStore().setDoc(makeDoc());
      wrapper = mount(OutputView);
      expect(wrapper.findComponent(AudioBar).exists()).toBe(true);
      expect(wrapper.getComponent(TurnList).props('playableFiles')).toEqual(new Set());
      expect(wrapper.find('li.turn button.timestamp').exists()).toBe(false);
    });

    it('plays from the turn that is clicked', async () => {
      await useTranscriptStore().setDoc(makeDoc());
      const playback = usePlaybackStore();
      playback.attachFromRun([new File(['x'], 'interview.mp3')]);
      const seek = vi.spyOn(playback, 'seekTo');
      wrapper = mount(OutputView);
      await flushPromises();
      const list = wrapper.getComponent(TurnList);
      expect(list.props('playableFiles')).toEqual(new Set([0]));
      expect(list.props('follow')).toBe(true);

      await wrapper.findAll('li.turn button.timestamp')[2]?.trigger('click');
      expect(seek).toHaveBeenCalledExactlyOnceWith(makeDoc().turns[2]!.start);
    });

    it('stops following when the user turns it off or scrolls while playing', async () => {
      await useTranscriptStore().setDoc(makeDoc());
      const playback = usePlaybackStore();
      playback.attachFromRun([new File(['x'], 'interview.mp3')]);
      wrapper = mount(OutputView);
      const list = () => wrapper!.getComponent(TurnList);

      playback.followPlayback = false;
      await flushPromises();
      expect(list().props('follow')).toBe(false);

      playback.followPlayback = true;
      playback.followPaused = true;
      await flushPromises();
      expect(list().props('follow')).toBe(false);
    });

    it('plays the turns of the recordings that are attached (D92)', async () => {
      const doc = makeJoinedDoc();
      await useTranscriptStore().setDoc(doc);
      wrapper = mount(OutputView);
      const { fileName, fileSize } = doc.source.files![1]!;
      const playback = usePlaybackStore();
      playback.attachMatching([new File([new Uint8Array(fileSize)], fileName)]);
      await flushPromises();
      const buttons = wrapper.findAll('li.turn button.timestamp');
      expect(buttons).toHaveLength(5);
      await buttons[0]!.trigger('click');
      expect(playback.activeTurnId).toBe('t6');
    });

    it('has no player when no speech was detected', async () => {
      await useTranscriptStore().setDoc(makeDoc({ speakers: [], turns: [] }));
      wrapper = mount(OutputView);
      expect(wrapper.findComponent(AudioBar).exists()).toBe(false);
    });
  });

  it('says so when no speech was detected', async () => {
    await useTranscriptStore().setDoc(makeDoc({ speakers: [], turns: [] }));
    wrapper = mount(OutputView);
    expect(wrapper.text()).toContain('No speech was detected in this recording.');
    expect(wrapper.findComponent(SpeakerPanel).exists()).toBe(false);
    expect(showsTranscript()).toBe(false);
    expect(wrapper.findComponent(ExportButton).exists()).toBe(false);
  });

  it('says so once when none of several recordings has speech (D92)', async () => {
    await useTranscriptStore().setDoc({ ...makeJoinedDoc(), speakers: [], turns: [] });
    wrapper = mount(OutputView);
    expect(wrapper.text()).toContain('No speech was detected in these recordings.');
    expect(showsTranscript()).toBe(false);
  });

  it('shows where each recording of a session starts, in both versions (D92)', async () => {
    const doc = makeJoinedDoc();
    const texts = Object.fromEntries(doc.turns.map(({ id }) => [id, `English ${id}.`]));
    await useTranscriptStore().setDoc(withTranslation(doc, texts));
    wrapper = mount(OutputView);
    const breaks = () => wrapper!.findAll('.file-break').map((li) => li.text());
    expect(breaks()).toEqual(['File 1 of 2 part1.mp3', 'File 2 of 2 part2.mp3']);
    useTranscriptStore().view = 'en';
    await flushPromises();
    expect(wrapper.findAll('li.turn .text')[5]!.text()).toBe('English t6.');
    expect(breaks()).toEqual(['File 1 of 2 part1.mp3', 'File 2 of 2 part2.mp3']);
  });

  it.each(['uploading', 'processing'] as const)(
    'hides an earlier transcript while %s',
    async (status) => {
      await useTranscriptStore().setDoc(makeDoc());
      useJobStore().status = status;
      wrapper = mount(OutputView);
      expect(wrapper.findComponent(JobStatus).exists()).toBe(true);
      expect(showsTranscript()).toBe(false);
      expect(footer().exists()).toBe(false);
    },
  );

  it.each(['error', 'cancelled'] as const)(
    'after a run ends in %s, shows the status and Back to setup instead of the transcript',
    async (status) => {
      await useTranscriptStore().setDoc(makeDoc());
      const job = useJobStore();
      job.status = status;
      if (status === 'error') job.error = new ProviderError('server', 'ElevenLabs had a problem.');
      wrapper = mount(OutputView);
      expect(wrapper.findComponent(JobStatus).exists()).toBe(true);
      expect(showsTranscript()).toBe(false);

      const nav = useNavStore();
      const back = footer().get('button');
      expect(back.text()).toBe('Back to setup');
      await back.trigger('click');
      expect(nav.step).toBe('setup');
    },
  );

  it('shows the transcript again once the failed run is dismissed', async () => {
    await useTranscriptStore().setDoc(makeDoc());
    const job = useJobStore();
    job.status = 'cancelled';
    wrapper = mount(OutputView);
    job.dismiss();
    await flushPromises();
    expect(showsTranscript()).toBe(true);
  });

  it('warns when the transcript could not be saved', async () => {
    const transcript = useTranscriptStore();
    await transcript.setDoc(makeDoc());
    transcript.saveFailed = true;
    wrapper = mount(OutputView);
    expect(wrapper.get('.notice').text()).toContain("This browser isn't saving transcripts");
  });

  it('moves focus to the heading when the focused button disappears', async () => {
    const job = useJobStore();
    job.$patch({ status: 'processing' });
    vi.spyOn(job, 'cancel').mockImplementation(() => {
      job.status = 'cancelled';
    });
    wrapper = mount(OutputView, { attachTo: document.body });
    const cancel = wrapper.get('[data-testid="job-status"] button');
    (cancel.element as HTMLButtonElement).focus();
    await cancel.trigger('click');
    await flushPromises();
    expect(document.activeElement).toBe(wrapper.get('h1').element);
  });

  describe('Who is who (D92)', () => {
    const dialog = () => wrapper!.findComponent(MatchSpeakersDialog);
    const button = (text: string) => wrapper!.findAll('button').find((b) => b.text() === text);
    const mountOutput = async () => {
      wrapper = mount(OutputView, { attachTo: document.body });
      await flushPromises();
    };
    /** A run of two files has ended in this transcript, as the job store leaves it. */
    async function ended() {
      const doc = makeJoinedDoc();
      const saved = useTranscriptStore().setDoc(doc);
      useJobStore().$patch({ askToMatch: doc.id, status: 'done' });
      await saved;
      await flushPromises();
      return doc;
    }
    async function leaveAndReturn() {
      wrapper!.unmount();
      await mountOutput();
    }

    it('opens when the run ends on Output, once', async () => {
      useJobStore().status = 'processing';
      await mountOutput();
      expect(dialog().exists()).toBe(false);
      await ended();
      expect(dialog().exists()).toBe(true);
      expect(document.activeElement).toBe(dialog().get('h2').element);
      expect(useJobStore().askToMatch).toBeNull();
      await button('Skip')!.trigger('click');
      await flushPromises();
      expect(dialog().exists()).toBe(false);
      expect(document.activeElement).toBe(wrapper!.get('h1').element);
      await leaveAndReturn();
      expect(dialog().exists()).toBe(false);
    });

    it('opens when the user comes to Output later, and not again if they leave it open', async () => {
      await ended();
      expect(useJobStore().askToMatch).not.toBeNull();
      await mountOutput();
      expect(dialog().exists()).toBe(true);
      await leaveAndReturn();
      expect(dialog().exists()).toBe(false);
    });

    it('waits while a later run has the view', async () => {
      await ended();
      const job = useJobStore();
      job.status = 'cancelled';
      await mountOutput();
      expect([dialog().exists(), job.askToMatch !== null]).toEqual([false, true]);
      job.dismiss();
      await flushPromises();
      expect(dialog().exists()).toBe(true);
    });

    it('does not open for a transcript that was loaded, and closes with another one', async () => {
      await useTranscriptStore().setDoc(makeJoinedDoc());
      await mountOutput();
      expect(dialog().exists()).toBe(false);
      await button('Match speakers…')!.trigger('click');
      expect(dialog().exists()).toBe(true);
      await useTranscriptStore().setDoc({ ...makeJoinedDoc(), id: 'other' });
      await flushPromises();
      expect(dialog().exists()).toBe(false);
    });

    it('matches, goes to Undo matching, and back to the button after Skip', async () => {
      const doc = makeJoinedDoc();
      await useTranscriptStore().setDoc(doc);
      await mountOutput();
      const open = async () => {
        (button('Match speakers…')!.element as HTMLElement).focus();
        await button('Match speakers…')!.trigger('click');
        await flushPromises();
      };
      await open();
      await button('Skip')!.trigger('click');
      await flushPromises();
      expect(document.activeElement).toBe(button('Match speakers…')!.element);
      expect(useTranscriptStore().doc).toBe(doc);

      await open();
      await dialog().get('select').setValue('f1-speaker_0');
      await dialog().get('form').trigger('submit');
      await flushPromises();
      expect(dialog().exists()).toBe(false);
      expect(useTranscriptStore().doc!.speakers).toHaveLength(3);
      expect(document.activeElement).toBe(button('Undo matching')!.element);
      await button('Undo matching')!.trigger('click');
      expect(useTranscriptStore().doc).toEqual(doc);
    });

    it('keeps what was typed in a turn, and goes on editing', async () => {
      await useTranscriptStore().setDoc(makeJoinedDoc());
      await mountOutput();
      await wrapper!.get('[aria-label="Edit text"]').trigger('click');
      const box = wrapper!.get<HTMLTextAreaElement>('li.turn textarea');
      box.element.focus();
      await box.setValue('Something else.');
      (button('Match speakers…')!.element as HTMLElement).focus();
      await button('Match speakers…')!.trigger('click');
      await dialog().get('select').setValue('f1-speaker_0');
      await dialog().get('form').trigger('submit');
      await flushPromises();
      expect(useTranscriptStore().doc!.turns[0]!.text).toBe('Something else.');
      expect(wrapper!.get<HTMLTextAreaElement>('li.turn textarea').element.value).toBe(
        'Something else.',
      );
    });

    it('shows the version on screen', async () => {
      const doc = makeJoinedDoc();
      await useTranscriptStore().setDoc(withTranslation(doc, { t1: 'Good afternoon.' }));
      useTranscriptStore().view = 'en';
      await mountOutput();
      await button('Match speakers…')!.trigger('click');
      expect(dialog().props('english')).toEqual({ t1: 'Good afternoon.' });
    });
  });
});
