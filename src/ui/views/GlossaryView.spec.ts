import { flushPromises, mount, type VueWrapper } from '@vue/test-utils';
import { createPinia, setActivePinia } from 'pinia';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ref } from 'vue';
import { resetKeysForTests } from '../../storage/secrets';
import { useJobStore } from '../../stores/job';
import { useNavStore } from '../../stores/nav';
import { useRecordingStore } from '../../stores/recording';
import { useSettingsStore } from '../../stores/settings';
import { useSpeechPackStore } from '../../stores/speechPack';
import { useTranscriptStore } from '../../stores/transcript';
import { TEST_PACK } from '../../testing/localBridge';
import { probedRecording } from '../../testing/recording';
import { makeDoc } from '../../testing/transcriptDoc';
import GlossaryEditor from '../components/GlossaryEditor.vue';
import GlossaryView from './GlossaryView.vue';

vi.mock('../../storage/idb', () => ({
  saveLastTranscript: vi.fn(() => Promise.resolve(true)),
  loadLastTranscript: vi.fn(() => Promise.resolve(null)),
}));

/** Makes Setup complete (key and file), so Glossary can be entered and Run is allowed. */
function makeReady() {
  const settings = useSettingsStore();
  settings.elevenLabsKey = 'test-key';
  const file = new File(['x'], 'a.wav', { type: 'audio/wav' });
  useRecordingStore().setRecordings([probedRecording(file)], '');
  return settings;
}

describe('GlossaryView', () => {
  let wrapper: VueWrapper | null = null;

  beforeEach(() => {
    // The settings and glossary stores read storage on creation.
    localStorage.clear();
    sessionStorage.clear();
    resetKeysForTests();
    setActivePinia(createPinia());
  });

  afterEach(() => {
    wrapper?.unmount();
    wrapper = null;
    vi.restoreAllMocks();
  });

  const button = (name: string) =>
    wrapper!.findAll('[data-testid="step-footer"] button').find((b) => b.text().includes(name))!;

  it('says the terms are not used when transcribing on this computer (Phase 36)', () => {
    const note = "Used when you translate. Transcribing on this computer doesn't use terms.";
    wrapper = mount(GlossaryView);
    expect(wrapper.text()).not.toContain(note);
    expect(wrapper.text()).toContain('it can help the transcription');
    wrapper.unmount();
    vi.stubGlobal('__DESKTOP__', true);
    setActivePinia(createPinia());
    useSpeechPackStore().status = { state: 'ready', pack: TEST_PACK };
    useSettingsStore().setTranscriptionEngine('local');
    wrapper = mount(GlossaryView);
    expect(wrapper.text()).toContain(note);
    expect(wrapper.text()).not.toContain('it can help the transcription');
    vi.unstubAllGlobals();
  });

  it('keeps the hidden h1 that takes focus on step change, and shows the editor', () => {
    wrapper = mount(GlossaryView);
    const h1 = wrapper.get('h1');
    expect(h1.text()).toBe('Glossary');
    expect(h1.classes()).toContain('visually-hidden');
    expect(h1.attributes('tabindex')).toBe('-1');
    expect(wrapper.get('section').attributes('aria-labelledby')).toBe(h1.attributes('id'));
    expect(wrapper.findComponent(GlossaryEditor).exists()).toBe(true);
  });

  it('Back returns to Setup', async () => {
    makeReady();
    const nav = useNavStore();
    nav.goTo('glossary');
    wrapper = mount(GlossaryView);
    await button('Back').trigger('click');
    expect(nav.step).toBe('setup');
  });

  it('disables Run and lists the reasons while Setup is incomplete', () => {
    wrapper = mount(GlossaryView);
    const run = button('Run');
    expect(run.attributes('disabled')).toBeDefined();
    const missing = wrapper.get(`#${run.attributes('aria-describedby')}`);
    expect(missing.findAll('li').map((li) => li.text())).toEqual([
      'Choose a recording.',
      'Add your ElevenLabs API key in Settings.',
    ]);
  });

  it('Run starts the job first, then moves to Output', async () => {
    makeReady();
    const nav = useNavStore();
    nav.goTo('glossary');
    const job = useJobStore();
    // Like the real start(), this leaves `idle` before its first await.
    const start = vi.spyOn(job, 'start').mockImplementation(() => {
      job.status = 'uploading';
      return Promise.resolve();
    });
    const goTo = vi.spyOn(nav, 'goTo');

    wrapper = mount(GlossaryView);
    const run = button('Run');
    expect(run.attributes('disabled')).toBeUndefined();
    expect(run.attributes('aria-describedby')).toBeUndefined();
    await run.trigger('click');

    expect(start).toHaveBeenCalledOnce();
    expect(goTo).toHaveBeenCalledWith('output');
    expect(start.mock.invocationCallOrder[0]).toBeLessThan(goTo.mock.invocationCallOrder[0]!);
    expect(nav.step).toBe('output');
  });

  describe('with a last transcript', () => {
    /**
     * Run asks first; the stub starts like the real start() would. `unsaved`: the transcript is in a project whose
     * file doesn't have its latest change.
     */
    async function clickRun({ unsaved = false } = {}) {
      makeReady();
      const transcript = useTranscriptStore();
      const doc = makeDoc();
      await transcript.setDoc(doc);
      if (unsaved) {
        transcript.projectLink = {
          docId: doc.id,
          projectId: 'project-1',
          projectName: 'Hearing at home 2026',
          fileName: 'interview.describe.json',
          stat: { size: 1, lastModified: 1 },
        };
        transcript.folderUnsaved = true;
      }
      useNavStore().goTo('glossary');
      const job = useJobStore();
      const start = vi.spyOn(job, 'start').mockImplementation(() => {
        job.status = 'uploading';
        return Promise.resolve();
      });
      wrapper = mount(GlossaryView, { attachTo: document.body });
      await button('Run').trigger('click');
      await flushPromises();
      // The editor has its own dialog (Clear all); the view's comes last.
      const dialog = wrapper.findAll('dialog').at(-1)!;
      return { start, dialog };
    }

    afterEach(() => {
      useTranscriptStore().$dispose();
    });

    it('asks before replacing it, and Cancel keeps it', async () => {
      const { start, dialog } = await clickRun();
      expect(dialog.attributes('open')).toBeDefined();
      expect(dialog.get('h2').text()).toBe('Start a new transcription?');
      expect(dialog.get('p').text()).toBe('This replaces your last transcript ("interview.mp3").');
      expect(
        dialog
          .findAll('button')
          .find((b) => b.text() === 'Run')!
          .classes(),
      ).toContain('button-primary');

      await dialog
        .findAll('button')
        .find((b) => b.text() === 'Cancel')!
        .trigger('click');
      await flushPromises();
      expect(start).not.toHaveBeenCalled();
      expect(useNavStore().step).toBe('glossary');
    });

    it('starts the run, then moves to Output, once confirmed', async () => {
      const { start, dialog } = await clickRun();
      const goTo = vi.spyOn(useNavStore(), 'goTo');
      await dialog
        .findAll('button')
        .find((b) => b.text() === 'Run')!
        .trigger('click');
      await flushPromises();
      expect(start).toHaveBeenCalledOnce();
      expect(start.mock.invocationCallOrder[0]).toBeLessThan(goTo.mock.invocationCallOrder[0]!);
      expect(useNavStore().step).toBe('output');
    });

    it('stays, with the reason beside Run, when the key goes while it asks', async () => {
      const { start, dialog } = await clickRun();
      useSettingsStore().elevenLabsKey = '';
      await flushPromises();
      await dialog
        .findAll('button')
        .find((b) => b.text() === 'Run')!
        .trigger('click');
      await flushPromises();
      expect(start).not.toHaveBeenCalled();
      expect(useNavStore().step).toBe('glossary');
      expect(button('Run').attributes('disabled')).toBeDefined();
      expect(wrapper!.get('[data-testid="step-footer"]').text()).toContain(
        'Add your ElevenLabs API key in Settings.',
      );
    });

    it("warns, in red, when its latest changes aren't saved in its project", async () => {
      const { start, dialog } = await clickRun({ unsaved: true });
      expect(dialog.get('p').text()).toBe(
        'This replaces your last transcript ("interview.mp3"). ' +
          "Its latest changes aren't saved in its project.",
      );
      expect(
        dialog
          .findAll('button')
          .find((b) => b.text() === 'Run')!
          .classes(),
      ).toContain('button-danger');
      expect(document.activeElement?.textContent?.trim()).toBe('Cancel');

      await dialog
        .findAll('button')
        .find((b) => b.text() === 'Cancel')!
        .trigger('click');
      await flushPromises();
      expect(start).not.toHaveBeenCalled();
      expect(useTranscriptStore().projectLink).not.toBeNull();
    });
  });

  it('says beside Run that finished recordings will be transcribed again, and billed', async () => {
    const settings = makeReady();
    const count = ref(0);
    vi.spyOn(useJobStore(), 'resendCount', 'get').mockImplementation(() => count.value);
    wrapper = mount(GlossaryView);
    const note = () => wrapper!.get('[data-testid="step-footer"] [role="status"]').text();
    expect(note()).toBe('');
    count.value = 1;
    await flushPromises();
    expect(note()).toBe(
      '1 finished recording will be transcribed again, and billed: the glossary or an option has changed.',
    );
    count.value = 2;
    await flushPromises();
    expect(note()).toContain('2 finished recordings will be');
    settings.elevenLabsKey = '';
    await flushPromises();
    expect(note()).toBe('');
  });

  it('names neither the cost nor the glossary for finished recordings on this computer', () => {
    vi.stubGlobal('__DESKTOP__', true);
    setActivePinia(createPinia());
    useSpeechPackStore().status = { state: 'ready', pack: TEST_PACK };
    makeReady().setTranscriptionEngine('local');
    useSettingsStore().languageHint = 'de';
    vi.spyOn(useJobStore(), 'resendCount', 'get').mockReturnValue(2);
    wrapper = mount(GlossaryView);
    expect(wrapper.get('[data-testid="step-footer"] [role="status"]').text()).toBe(
      '2 finished recordings will be transcribed again: an option has changed.',
    );
    vi.unstubAllGlobals();
  });

  it('disables Run while a transcription is running, and says why', () => {
    makeReady();
    useJobStore().status = 'processing';
    wrapper = mount(GlossaryView);
    const run = button('Run');
    expect(run.attributes('disabled')).toBeDefined();
    const missing = wrapper.get(`#${run.attributes('aria-describedby')}`);
    expect(missing.text()).toBe('A transcription is already running.');
  });
});
