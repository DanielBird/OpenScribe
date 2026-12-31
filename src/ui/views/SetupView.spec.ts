import { flushPromises, mount } from '@vue/test-utils';
import { createPinia, setActivePinia } from 'pinia';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { setLocalSttBridgeForTests, setTranscriptionProviderForTests } from '../../providers/index';
import { createFoundryProvider } from '../../providers/transcription/foundry/provider';
import { wholeFileRoute } from '../../providers/transcription/foundry/wholeFileRoute';
import { resetKeysForTests } from '../../storage/secrets';
import { useNavStore } from '../../stores/nav';
import { newRecording, useRecordingStore } from '../../stores/recording';
import { useSettingsStore } from '../../stores/settings';
import { setUpFoundry } from '../../testing/foundry';
import { fakeLocalBridge, TEST_PACK } from '../../testing/localBridge';
import { probedRecording } from '../../testing/recording';
import SetupView from './SetupView.vue';
import { SAVED_MODEL } from '../../testing/projectSeed';

const probeDuration = vi.hoisted(() => vi.fn<() => Promise<number | null>>());
vi.mock('../../media/probeDuration', () => ({ probeDuration }));

describe('SetupView', () => {
  let wrapper: ReturnType<typeof mount> | null = null;

  beforeEach(() => {
    localStorage.clear();
    sessionStorage.clear();
    resetKeysForTests();
    probeDuration.mockReset();
    setActivePinia(createPinia());
  });

  afterEach(() => {
    wrapper?.unmount();
    wrapper = null;
  });

  const nextButton = () => wrapper!.findAll('button').find((b) => b.text().startsWith('Next'))!;
  const speakersInput = () => wrapper!.get<HTMLInputElement>('input[type="number"]');
  const byLabel = (text: string) => {
    const label = wrapper!.findAll('label').find((l) => l.text() === text);
    return wrapper!.get(`#${label?.attributes('for')}`);
  };

  it('shows the recording, the engines, the key band while the key is missing, and the options', () => {
    wrapper = mount(SetupView);
    expect(wrapper.findAll('h2').map((h) => h.text())).toEqual([
      'Recording',
      'Transcribe with',
      'API key',
      'Options',
    ]);
    expect(wrapper.findAll('label').map((l) => l.text())).toEqual([
      'ElevenLabs',
      'Microsoft Foundry',
      'Language',
      'Number of speakers',
      'Zero retention',
    ]);
  });

  describe('API key', () => {
    const openSettings = () => wrapper!.findAll('button').find((b) => b.text() === 'Open Settings');

    it('opens Settings from Setup while the ElevenLabs key is missing', async () => {
      wrapper = mount(SetupView);
      const nav = useNavStore();
      nav.enter('transcribe');
      await openSettings()!.trigger('click');
      expect(nav.mode).toBe('settings');
      nav.leaveSettings();
      expect([nav.mode, nav.step]).toEqual(['transcribe', 'setup']);
    });

    it('is gone once the key is entered', async () => {
      wrapper = mount(SetupView);
      useSettingsStore().setKey('elevenlabs', 'test-key');
      await flushPromises();
      expect(openSettings()).toBeUndefined();
      expect(wrapper.findAll('h2').map((h) => h.text())).toEqual([
        'Recording',
        'Transcribe with',
        'Options',
      ]);
    });
  });

  it('starts with Options closed and toggles it', async () => {
    wrapper = mount(SetupView);
    const button = wrapper.findAll('h2 button').find((b) => b.text() === 'Options')!;
    const panel = wrapper.get<HTMLElement>(`#${button.attributes('aria-controls')}`);
    expect(button.attributes('aria-expanded')).toBe('false');
    expect(panel.element.style.display).toBe('none');
    await button.trigger('click');
    expect(button.attributes('aria-expanded')).toBe('true');
    expect(panel.element.style.display).toBe('');
    await button.trigger('click');
    expect(button.attributes('aria-expanded')).toBe('false');
  });

  it('gives every input and select a label', () => {
    wrapper = mount(SetupView);
    const controls = wrapper.findAll('input:not([type="file"]), select');
    expect(controls.length).toBeGreaterThan(0);
    for (const control of controls) {
      const id = control.attributes('id');
      const label = id
        ? wrapper.find(`label[for="${id}"]`).element
        : control.element.closest('label'); // a radio is inside its label
      expect(label?.textContent?.trim(), control.html()).toBeTruthy();
    }
  });

  it('keeps Next disabled and lists what is missing until the form is ready', async () => {
    wrapper = mount(SetupView);
    const settings = useSettingsStore();
    expect(nextButton().attributes('disabled')).toBeDefined();
    const missingId = nextButton().attributes('aria-describedby');
    expect(
      wrapper
        .get(`#${missingId}`)
        .findAll('li')
        .map((li) => li.text()),
    ).toEqual(['Choose a recording.', 'Add your ElevenLabs API key in Settings.']);

    settings.elevenLabsKey = 'test-key';
    probeDuration.mockResolvedValueOnce(5);
    useRecordingStore().setRecordings(
      [newRecording(new File(['RIFF'], 'a.wav', { type: 'audio/wav' }))],
      '',
    );
    await flushPromises();
    expect(nextButton().attributes('disabled')).toBeUndefined();
    expect(nextButton().attributes('aria-describedby')).toBeUndefined();

    await nextButton().trigger('click');
    expect(useNavStore().step).toBe('glossary');
  });

  it('parses the number of speakers: empty is Auto, digits are a number', async () => {
    wrapper = mount(SetupView);
    await speakersInput().setValue('2');
    expect(useRecordingStore().numSpeakers).toBe(2);
    await speakersInput().setValue('');
    expect(useRecordingStore().numSpeakers).toBeNull();
    await speakersInput().setValue('40');
    expect(useRecordingStore().numSpeakers).toBe(40);
    expect(wrapper.text()).toContain('Number of speakers must be a whole number from 1 to 32.');
  });

  it('hides the number of speakers with several recordings, and keeps what was typed', async () => {
    const recording = useRecordingStore();
    const settings = useSettingsStore();
    settings.elevenLabsKey = 'test-key';
    const part = (name: string) => probedRecording(new File(['x'], name), 5);
    recording.setRecordings([part('a.wav')], '');
    wrapper = mount(SetupView, { attachTo: document.body });
    await speakersInput().setValue('40');
    expect(wrapper.get('.band-summary').text()).toContain('Speakers: 40');
    expect(nextButton().attributes('disabled')).toBeDefined();

    recording.setRecordings([part('a.wav'), part('b.wav')], '');
    await flushPromises();
    expect(speakersInput().element.closest<HTMLElement>('.field')?.style.display).toBe('none');
    expect(wrapper.get('.band-summary').text()).not.toContain('Speakers');
    expect(nextButton().attributes('disabled')).toBeUndefined();

    recording.setRecordings([part('a.wav')], '');
    await flushPromises();
    expect(speakersInput().element.closest<HTMLElement>('.field')?.style.display).toBe('');
    expect(speakersInput().element.value).toBe('40');
    expect(nextButton().attributes('disabled')).toBeDefined();
  });

  it('offers Auto-detect, then the languages A–Z, and names the choice in the closed Options', async () => {
    wrapper = mount(SetupView);
    const options = byLabel('Language').findAll('option');
    expect(options).toHaveLength(37);
    expect(options.slice(0, 4).map((o) => [o.attributes('value'), o.text()])).toEqual([
      ['auto', 'Auto-detect'],
      ['be', 'Belarusian'],
      ['bs', 'Bosnian'],
      ['bg', 'Bulgarian'],
    ]);
    const labels = options.slice(1).map((o) => o.text());
    expect(labels).toEqual([...labels].sort((a, b) => a.localeCompare(b, 'en')));

    expect(wrapper.text()).toContain('Language: Auto-detect');
    await byLabel('Language').setValue('es');
    expect(wrapper.text()).toContain('Language: Spanish');
  });

  it('binds language and zero retention to the saved prefs', async () => {
    wrapper = mount(SetupView);
    await byLabel('Language').setValue('fr');
    const toggle = byLabel('Zero retention');
    expect(toggle.attributes('aria-checked')).toBe('false');
    await toggle.trigger('click');
    expect(toggle.attributes('aria-checked')).toBe('true');
    expect(JSON.parse(localStorage.getItem('describe.v1.prefs') ?? '{}')).toEqual({
      languageHint: 'fr',
      zeroRetention: true,
    });
  });

  const radio = (label: string) =>
    wrapper!
      .findAll('label')
      .find((l) => l.text() === label)!
      .get<HTMLInputElement>('input[type="radio"]');
  const engines = () =>
    wrapper!.findAll<HTMLInputElement>('input[type="radio"]').map((r) => r.element.value);

  describe('in the desktop app (Phase 36)', () => {
    async function mountDesktop(state: 'ready' | 'missing' = 'ready') {
      vi.stubGlobal('__DESKTOP__', true);
      setLocalSttBridgeForTests(fakeLocalBridge({ state, pack: TEST_PACK }));
      wrapper = mount(SetupView);
      await flushPromises();
    }

    afterEach(() => {
      setLocalSttBridgeForTests(null);
      vi.unstubAllGlobals();
    });

    it('doesn’t offer This computer until the speech models are ready', async () => {
      await mountDesktop('missing');
      expect(engines()).toEqual(['elevenlabs', 'foundry']);
      expect(radio('ElevenLabs').element.checked).toBe(true);
    });

    it('offers ElevenLabs, Foundry and This computer, with ElevenLabs chosen the first time', async () => {
      await mountDesktop();
      expect(wrapper!.findAll('h2').map((h) => h.text())).toEqual([
        'Recording',
        'Transcribe with',
        'API key',
        'Options',
      ]);
      const group = wrapper!.get('fieldset');
      expect(group.attributes('aria-labelledby')).toBe('setup-engine');
      expect(radio('ElevenLabs').element.checked).toBe(true);
      expect(radio('This computer').element.checked).toBe(false);
      expect(engines()).toEqual(['elevenlabs', 'foundry', 'local']);
      expect(wrapper!.text()).not.toContain('Slower.');
    });

    it('with This computer, asks for no key and hides what doesn’t apply', async () => {
      await mountDesktop();
      await radio('This computer').setValue(true);
      const settings = useSettingsStore();
      expect(settings.transcriptionEngine).toBe('local');
      expect(wrapper!.findAll('h2').map((h) => h.text())).toEqual([
        'Recording',
        'Transcribe with',
        'Options',
      ]);
      expect(wrapper!.findAll('label').map((l) => l.text())).toEqual([
        'ElevenLabs',
        'Microsoft Foundry',
        'This computer',
        'Language',
      ]);
      expect(wrapper!.get('.band-summary').text()).toBe('Language: English');
    });

    it('opens with This computer’s layout while Rust checks the models (audit BUG-6)', async () => {
      localStorage.setItem('describe.v1.prefs', JSON.stringify({ transcriptionEngine: 'local' }));
      vi.stubGlobal('__DESKTOP__', true);
      const bridge = fakeLocalBridge({ state: 'ready', pack: TEST_PACK });
      bridge.hold();
      setLocalSttBridgeForTests(bridge);
      wrapper = mount(SetupView);
      await flushPromises();
      const layout = () => ({
        bands: wrapper!.findAll('h2').map((h) => h.text()),
        labels: wrapper!.findAll('label').map((l) => l.text()),
        summary: wrapper!.get('.band-summary').text(),
      });
      const local = {
        bands: ['Recording', 'Transcribe with', 'Options'],
        labels: ['ElevenLabs', 'Microsoft Foundry', 'This computer', 'Language'],
        summary: 'Language: English',
      };
      expect(layout()).toEqual(local);
      expect(radio('This computer').element.checked).toBe(true);
      expect(wrapper.text()).toContain('Wait while the speech models are checked.');
      expect(wrapper.text()).not.toContain('ElevenLabs API key');
      bridge.release();
      await flushPromises();
      expect(layout()).toEqual(local);
      expect(wrapper.text()).not.toContain('Wait while the speech models are checked.');
    });

    it('shows the key band when the models turn out to be gone', async () => {
      localStorage.setItem('describe.v1.prefs', JSON.stringify({ transcriptionEngine: 'local' }));
      vi.stubGlobal('__DESKTOP__', true);
      const bridge = fakeLocalBridge({ state: 'missing', pack: TEST_PACK });
      bridge.hold();
      setLocalSttBridgeForTests(bridge);
      wrapper = mount(SetupView);
      await flushPromises();
      expect(wrapper.findAll('h2').map((h) => h.text())).not.toContain('API key');
      bridge.release();
      await flushPromises();
      expect(wrapper.findAll('h2').map((h) => h.text())).toEqual([
        'Recording',
        'Transcribe with',
        'API key',
        'Options',
      ]);
      expect(radio('ElevenLabs').element.checked).toBe(true);
    });

    it('lists the pack’s languages with This computer', async () => {
      await mountDesktop();
      await radio('This computer').setValue(true);
      const options = byLabel('Language')
        .findAll('option')
        .map((o) => o.attributes('value'));
      expect(options).toHaveLength(25);
      expect(options).toContain('uk');
      expect(options).not.toContain('ja');
      expect(options).not.toContain('auto');
      expect((byLabel('Language').element as HTMLSelectElement).value).toBe('en');
      await radio('ElevenLabs').setValue(true);
      expect(
        byLabel('Language')
          .findAll('option')
          .map((o) => o.attributes('value')),
      ).toContain('ja');
    });
  });

  describe.each([
    ['in the web build', false],
    ['in the desktop app', true],
  ])('Microsoft Foundry %s (D66, D70)', (_, desktop) => {
    beforeEach(() => vi.stubGlobal('__DESKTOP__', desktop));
    afterEach(() => vi.unstubAllGlobals());

    const tooltip = () => wrapper!.find('[role="tooltip"]');

    it('is disabled until it is set up, with a tooltip that names Settings', () => {
      wrapper = mount(SetupView);
      const { element } = radio('Microsoft Foundry');
      expect([element.disabled, element.checked]).toEqual([true, false]);
      expect(tooltip().text()).toBe('Set up in Settings');
      expect(radio('Microsoft Foundry').attributes('aria-describedby')).toBe(
        tooltip().attributes('id'),
      );
      // The disabled radio takes no focus: its option does.
      expect(wrapper.findAll('[tabindex="0"]').map((o) => o.attributes('aria-label'))).toEqual([
        'Microsoft Foundry',
      ]);
    });

    it('can be chosen once it is set up, with the options it takes', async () => {
      wrapper = mount(SetupView);
      const settings = useSettingsStore();
      setUpFoundry(settings);
      await flushPromises();
      expect(tooltip().exists()).toBe(false);
      expect(wrapper.find('[tabindex="0"]').exists()).toBe(false);
      await radio('Microsoft Foundry').setValue(true);
      expect(settings.transcriptionEngine).toBe('foundry');
      expect(wrapper!.findAll('h2').map((h) => h.text())).toEqual([
        'Recording',
        'Transcribe with',
        'Options',
      ]);
      expect(wrapper!.text()).not.toContain('Number of speakers');
      expect(wrapper!.text()).not.toContain('Zero retention');
      const languages = byLabel('Language')
        .findAll('option')
        .map((o) => o.attributes('value'));
      expect(languages).toHaveLength(66);
      expect(languages[0]).toBe('auto');
      expect(wrapper!.text()).not.toContain('ElevenLabs API key');
    });

    it('can be chosen with only a deployment of a model DeScribe doesn’t know (Phase 50)', () => {
      const deployments = { 'claude-from-a-newer-version': '' };
      localStorage.setItem(
        'describe.v1.prefs',
        JSON.stringify({
          transcriptionEngine: 'foundry',
          foundry: { resource: 'contoso', deployments },
        }),
      );
      useSettingsStore().foundryKey = 'test-key';
      wrapper = mount(SetupView);
      const { element } = radio('Microsoft Foundry');
      expect([element.disabled, element.checked]).toEqual([false, true]);
      expect(tooltip().exists()).toBe(false);
      expect(wrapper.get('[data-testid="step-footer"]').text()).not.toContain('Set up Microsoft');
    });

    it('stays chosen without its key, and Next waits for it', async () => {
      localStorage.setItem(
        'describe.v1.prefs',
        JSON.stringify({
          transcriptionEngine: 'foundry',
          foundry: { resource: 'contoso', deployment: '', model: SAVED_MODEL.id },
        }),
      );
      wrapper = mount(SetupView);
      const { element } = radio('Microsoft Foundry');
      expect([element.disabled, element.checked]).toEqual([true, true]);
      expect(wrapper!.findAll('h2').map((h) => h.text())).not.toContain('API key');
      expect(wrapper!.get('[data-testid="step-footer"]').text()).toContain(
        'Set up Microsoft Foundry in Settings.',
      );
      await radio('ElevenLabs').setValue(true);
      expect(useSettingsStore().transcriptionEngine).toBe('elevenlabs');
      expect(radio('Microsoft Foundry').element.checked).toBe(false);
    });
  });

  describe('Microsoft Foundry’s resource (D70)', () => {
    const PREFS = { transcriptionEngine: 'foundry', foundry: { resource: 'contoso' } };
    const save = (prefs: object) =>
      localStorage.setItem('describe.v1.prefs', JSON.stringify(prefs));
    const resource = () => wrapper!.find<HTMLElement>('.resource');
    /** What a screen reader adds to the radio. */
    const description = () =>
      (radio('Microsoft Foundry').attributes('aria-describedby') ?? '')
        .split(' ')
        .filter(Boolean)
        .map((id) => wrapper!.get(`[id="${id}"]`).text());

    afterEach(() => vi.unstubAllGlobals());

    it('is named while Foundry is chosen, and always describes its choice', async () => {
      const settings = useSettingsStore();
      setUpFoundry(settings);
      wrapper = mount(SetupView);
      expect(resource().element.style.visibility).toBe('hidden');
      expect(description()).toEqual(['Resource: contoso']);
      await radio('Microsoft Foundry').setValue(true);
      expect(resource().element.style.visibility).toBe('visible');
      expect(resource().text()).toBe('Resource: contoso');
      expect(wrapper.html()).not.toContain('test-key');
    });

    it('is named without the key too, after the tooltip', () => {
      save(PREFS);
      wrapper = mount(SetupView);
      expect(resource().element.style.visibility).toBe('visible');
      expect(description()).toEqual(['Set up in Settings', 'Resource: contoso']);
    });

    it('isn’t mentioned when none is saved', () => {
      save({ transcriptionEngine: 'foundry' });
      wrapper = mount(SetupView);
      expect(resource().exists()).toBe(false);
      expect(description()).toEqual(['Set up in Settings']);
    });

    it('isn’t shown in the desktop app, which has a storage of its own', () => {
      vi.stubGlobal('__DESKTOP__', true);
      save(PREFS);
      wrapper = mount(SetupView);
      expect(radio('Microsoft Foundry').element.checked).toBe(true);
      expect(resource().exists()).toBe(false);
      expect(description()).toEqual(['Set up in Settings']);
    });
  });

  describe('in the web build', () => {
    beforeEach(() =>
      setTranscriptionProviderForTests(createFoundryProvider(wholeFileRoute()), 'foundry'),
    );
    afterEach(() => setTranscriptionProviderForTests(null, 'foundry'));

    it('never offers This computer, also when it is the saved choice', () => {
      localStorage.setItem('describe.v1.prefs', JSON.stringify({ transcriptionEngine: 'local' }));
      wrapper = mount(SetupView);
      expect(engines()).toEqual(['elevenlabs', 'foundry']);
      expect(radio('ElevenLabs').element.checked).toBe(true);
    });

    it('refuses an M4A while Foundry is chosen', async () => {
      const settings = useSettingsStore();
      settings.elevenLabsKey = 'test-key';
      setUpFoundry(settings);
      wrapper = mount(SetupView);
      probeDuration.mockResolvedValueOnce(5);
      useRecordingStore().setRecordings(
        [newRecording(new File(['x'], 'a.m4a', { type: 'audio/mp4' }))],
        '',
      );
      await flushPromises();
      await radio('Microsoft Foundry').setValue(true);
      expect(wrapper.get('.issues').text()).toBe(
        "Error: Microsoft Foundry can't take this format here. Convert the file to MP3, or choose ElevenLabs.",
      );
      expect(nextButton().attributes('disabled')).toBeDefined();
      await radio('ElevenLabs').setValue(true);
      expect(wrapper.get('.issues').text()).toBe('');
      expect(nextButton().attributes('disabled')).toBeUndefined();
    });
  });
});
