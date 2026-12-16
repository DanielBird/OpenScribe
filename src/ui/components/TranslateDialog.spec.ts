import { flushPromises, mount, type VueWrapper } from '@vue/test-utils';
import { createPinia, setActivePinia } from 'pinia';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { setLocalLlmBridgeForTests } from '../../providers';
import { ProviderError } from '../../providers/errors';
import { resetKeysForTests } from '../../storage/secrets';
import { useLocalModelStore } from '../../stores/localModel';
import { useNavStore } from '../../stores/nav';
import { useSettingsStore } from '../../stores/settings';
import { setUpFoundry } from '../../testing/foundry';
import { fakeLlmBridge, TEST_LLM_PACK, type FakeLlmBridge } from '../../testing/localLlmBridge';
import { useTranslationStore } from '../../stores/translation';
import ApiKeyField from './ApiKeyField.vue';
import TranslateDialog from './TranslateDialog.vue';

vi.mock('../../storage/idb', () => ({
  saveLastTranscript: vi.fn(() => Promise.resolve(true)),
  loadLastTranscript: vi.fn(() => Promise.resolve(null)),
}));

// The model list is made when its module loads, and only the desktop build's names Foundry's models. Everything else asks
// for the build when the dialog is mounted: the HTML file's, unless a test says otherwise.
vi.hoisted(() => vi.stubGlobal('__DESKTOP__', true));
beforeAll(() => {
  vi.unstubAllGlobals();
});

describe('TranslateDialog', () => {
  let wrapper: VueWrapper | null = null;

  beforeEach(() => {
    localStorage.clear();
    sessionStorage.clear();
    resetKeysForTests();
    setActivePinia(createPinia());
  });

  afterEach(() => {
    wrapper?.unmount();
    wrapper = null;
  });

  async function open(mode: 'new' | 'update' | 'replace' = 'new', changed = 0) {
    wrapper = mount(TranslateDialog, {
      props: { open: false, mode, changed },
      attachTo: document.body,
    });
    await wrapper.setProps({ open: true });
    await flushPromises();
    return wrapper;
  }

  const dialog = () => wrapper!.get('dialog');
  const radio = (label: string) =>
    wrapper!
      .findAll('label')
      .find((l) => l.text() === label)!
      .get<HTMLInputElement>('input');
  const modelSelect = () => wrapper!.get<HTMLSelectElement>('select');
  const confirm = () =>
    wrapper!
      .findAll('button')
      .find((b) => ['Translate', 'Re-translate', 'Update'].includes(b.text()))!;
  const keyField = () => wrapper!.findComponent(ApiKeyField);

  it('opens with the last provider and model, Claude by default', async () => {
    useSettingsStore().claudeKey = 'test-key';
    await open();
    expect(dialog().element.open).toBe(true);
    expect(dialog().get('h2').text()).toBe('Translate to English');
    expect(radio('Claude').element.checked).toBe(true);
    expect(modelSelect().element.value).toBe('claude-opus-5-5');
    expect(
      modelSelect()
        .findAll('option')
        .map((o) => o.text()),
    ).toEqual(['Claude Opus 5.5 (best quality)', 'Claude Sonnet 5.5 (faster, cheaper)']);
    expect(wrapper!.get(`label[for="${modelSelect().attributes('id')}"]`).text()).toBe('Model');
    expect(confirm().text()).toBe('Translate');
    expect(keyField().exists()).toBe(false); // the key is there
  });

  it('switches the models with the provider and emits the choice', async () => {
    const settings = useSettingsStore();
    settings.claudeKey = 'test-key';
    settings.geminiKey = 'test-key';
    await open();

    await radio('Gemini').setValue(true);
    expect(modelSelect().element.value).toBe('gemini-4-hydrogen');
    expect(
      modelSelect()
        .findAll('option')
        .map((o) => o.text()),
    ).toEqual(['Gemini 4 Hydrogen']);
    await confirm().trigger('click');

    await radio('Claude').setValue(true);
    expect(modelSelect().element.value).toBe('claude-opus-5-5');
    await modelSelect().setValue('claude-sonnet-5-5');
    await confirm().trigger('click');
    expect(wrapper!.emitted('translate')).toEqual([
      ['gemini', 'gemini-4-hydrogen'],
      ['claude', 'claude-sonnet-5-5'],
    ]);
  });

  it('starts with the model last used for that provider', async () => {
    const settings = useSettingsStore();
    settings.claudeKey = 'test-key';
    settings.translationProvider = 'claude';
    settings.translationModel = 'claude-sonnet-5-5';
    await open();
    expect(radio('Claude').element.checked).toBe(true);
    expect(modelSelect().element.value).toBe('claude-sonnet-5-5');
  });

  it('asks for a missing key in place and keeps the field while it is typed', async () => {
    await open();
    expect(keyField().props()).toMatchObject({
      provider: 'claude',
      label: 'Claude (Anthropic) API key',
    });
    expect(confirm().attributes('disabled')).toBeDefined();

    await keyField().get('input.key-input').setValue('t');
    expect(useSettingsStore().claudeKey).toBe('t');
    expect(keyField().exists()).toBe(true);
    expect(confirm().attributes('disabled')).toBeUndefined();

    await radio('Gemini').setValue(true);
    expect(keyField().props('label')).toBe('Gemini (Google) API key');
    expect(confirm().attributes('disabled')).toBeDefined();
  });

  it('shows the key after the key was rejected', async () => {
    useSettingsStore().claudeKey = 'wrong-key';
    const translation = useTranslationStore();
    translation.error = new ProviderError('auth', 'Bad key.');
    translation.target = { docId: 'd', providerId: 'claude', model: 'claude-opus-5-5' };
    await open();
    expect(keyField().exists()).toBe(true);
  });

  it('shows the data notice until "Don\'t show again" is used', async () => {
    useSettingsStore().claudeKey = 'test-key';
    await open();
    expect(dialog().text()).toContain(
      'Only the transcript text goes to Anthropic (Claude), not the audio.',
    );
    await radio('Gemini').setValue(true);
    expect(dialog().text()).toContain('goes to Google (Gemini)');
    await radio('Claude').setValue(true);

    const dontShow = wrapper!
      .findAll('label')
      .find((l) => l.text() === "Don't show again")!
      .get('input');
    await dontShow.setValue(true);
    expect(useSettingsStore().hideTranslationNotice).toBe(false); // only once confirmed
    await confirm().trigger('click');
    expect(useSettingsStore().hideTranslationNotice).toBe(true);
    await flushPromises();
    expect(dialog().text()).not.toContain('Only the transcript text');
  });

  it('says that it replaces an existing translation', async () => {
    useSettingsStore().claudeKey = 'test-key';
    await open('replace');
    expect(dialog().text()).toContain('This replaces the English translation.');
    expect(confirm().text()).toBe('Re-translate');
  });

  it('says how many turns an update translates (D39)', async () => {
    useSettingsStore().claudeKey = 'test-key';
    await open('update', 3);
    expect(dialog().text()).toContain('Translates only the 3 turns that changed.');
    expect(dialog().text()).not.toContain('replaces');
    expect(confirm().text()).toBe('Update');
    await wrapper!.setProps({ changed: 1 });
    expect(dialog().text()).toContain('Translates only the turn that changed.');
  });

  it('offers only Claude and Gemini in the web build', async () => {
    useSettingsStore().claudeKey = 'test-key';
    await open();
    expect(wrapper!.findAll('input[type="radio"]')).toHaveLength(2);
    expect(dialog().text()).not.toContain('This computer');
    expect(dialog().text()).not.toContain('Foundry');
  });

  describe('in the desktop app: This computer (Phase 40)', () => {
    let bridge: FakeLlmBridge;

    beforeEach(() => {
      vi.stubGlobal('__DESKTOP__', true);
      bridge = fakeLlmBridge();
      bridge.next = { state: 'missing', pack: TEST_LLM_PACK };
      setLocalLlmBridgeForTests(bridge);
      useSettingsStore().claudeKey = 'test-key';
    });

    afterEach(() => {
      setLocalLlmBridgeForTests(null);
      vi.unstubAllGlobals();
    });

    async function openWith(state: 'missing' | 'ready') {
      bridge.next = { state, pack: TEST_LLM_PACK };
      await useLocalModelStore().refresh();
      return open();
    }

    it('is the last radio, disabled with a way to Settings until Gemma is downloaded', async () => {
      await openWith('missing');
      const local = radio('This computer');
      expect(wrapper!.findAll('input[type="radio"]').at(-1)!.element).toBe(local.element);
      expect(local.element.disabled).toBe(true);
      const note = wrapper!.get(`#${local.attributes('aria-describedby')}`);
      expect(note.text()).toBe('Download Gemma in Settings');
      expect(note.isVisible()).toBe(true);
      await note.trigger('click');
      expect(useNavStore().mode).toBe('settings');
      expect(wrapper!.emitted('cancel')).toHaveLength(1);
    });

    it('once ready, has Gemma alone, no key field and no data notice', async () => {
      useSettingsStore().claudeKey = '';
      await openWith('ready');
      const local = radio('This computer');
      expect(local.element.disabled).toBe(false);
      expect(local.attributes('aria-describedby')).toBeUndefined();
      expect(dialog().text()).not.toContain('Download Gemma in Settings');
      await local.setValue(true);
      expect(
        modelSelect()
          .findAll('option')
          .map((o) => o.text()),
      ).toEqual(['Gemma 4']);
      expect(keyField().exists()).toBe(false);
      expect(dialog().text()).not.toContain('Only the transcript text');
      expect(confirm().attributes('disabled')).toBeUndefined();
      await confirm().trigger('click');
      expect(wrapper!.emitted('translate')).toEqual([['local', 'gemma-4-26b-a4b']]);
    });

    it('opens on a saved This computer when Gemma is ready', async () => {
      const settings = useSettingsStore();
      settings.translationProvider = 'local';
      settings.translationModel = 'gemma-4-26b-a4b';
      await openWith('ready');
      expect(radio('This computer').element.checked).toBe(true);
      expect(modelSelect().element.value).toBe('gemma-4-26b-a4b');
    });

    it('opens a saved This computer that isn’t ready on Claude, with its notice', async () => {
      const settings = useSettingsStore();
      settings.translationProvider = 'local';
      settings.translationModel = 'gemma-4-26b-a4b';
      await openWith('missing');
      expect(radio('Claude').element.checked).toBe(true);
      expect(modelSelect().element.value).toBe('claude-opus-5-5');
      expect(dialog().text()).toContain('Only the transcript text goes to Anthropic (Claude)');
    });

    it('goes back to a saved This computer when Gemma’s status arrives after it opened', async () => {
      const settings = useSettingsStore();
      settings.translationProvider = 'local';
      await open();
      expect(radio('Claude').element.checked).toBe(true);
      bridge.next = { state: 'ready', pack: TEST_LLM_PACK };
      await useLocalModelStore().refresh();
      await flushPromises();
      expect(radio('This computer').element.checked).toBe(true);
      expect(modelSelect().element.value).toBe('gemma-4-26b-a4b');
      expect(dialog().text()).not.toContain('Only the transcript text');
    });

    it('keeps a provider chosen before Gemma’s status arrives, and Claude if Gemma isn’t ready', async () => {
      const settings = useSettingsStore();
      settings.translationProvider = 'local';
      settings.geminiKey = 'test-key';
      await open();
      await radio('Gemini').setValue(true);
      bridge.next = { state: 'ready', pack: TEST_LLM_PACK };
      await useLocalModelStore().refresh();
      await flushPromises();
      expect(radio('Gemini').element.checked).toBe(true);

      setActivePinia(createPinia());
      useSettingsStore().translationProvider = 'local';
      useSettingsStore().claudeKey = 'test-key';
      wrapper!.unmount();
      await open();
      bridge.next = { state: 'missing', pack: TEST_LLM_PACK };
      await useLocalModelStore().refresh();
      await flushPromises();
      expect(radio('Claude').element.checked).toBe(true);
    });
  });

  describe('in the desktop app: Claude in Foundry (Phase 42)', () => {
    const NAME = 'Claude in Foundry';

    beforeEach(() => {
      vi.stubGlobal('__DESKTOP__', true);
      useSettingsStore().claudeKey = 'test-key';
    });

    afterEach(() => vi.unstubAllGlobals());

    it('is disabled with a way to Settings until it is set up', async () => {
      await open();
      expect(radio(NAME).element.disabled).toBe(true);
      const note = wrapper!.get(`#${radio(NAME).attributes('aria-describedby')}`);
      expect(note.text()).toBe('Set up in Settings');
      await note.trigger('click');
      expect(useNavStore().mode).toBe('settings');
      expect(wrapper!.emitted('cancel')).toHaveLength(1);
      expect(wrapper!.emitted('translate')).toBeUndefined();
    });

    it('once set up, greys out a model without a deployment, has no key field, and names Microsoft', async () => {
      setUpFoundry(useSettingsStore(), 'claude-opus-5-5');
      await open();
      expect(radio('Claude').element.checked).toBe(true);
      expect(radio(NAME).attributes('aria-describedby')).toBeUndefined();
      expect(dialog().text()).not.toContain('Set up in Settings');
      await radio(NAME).setValue(true);
      expect(
        modelSelect()
          .findAll('option')
          .map((o) => [o.text(), o.element.disabled]),
      ).toEqual([
        ['Sonnet 5.5 in Foundry', true],
        ['Opus 5.5 in Foundry', false],
      ]);
      expect(modelSelect().element.value).toBe('claude-opus-5-5');
      expect(keyField().exists()).toBe(false);
      expect(dialog().text()).toContain(
        'Only the transcript text goes to Microsoft (Claude in Foundry), not the audio.',
      );
      await confirm().trigger('click');
      expect(wrapper!.emitted('translate')).toEqual([['foundry', 'claude-opus-5-5']]);
    });

    it('opens on the last model used in Foundry, or the one still deployed', async () => {
      const settings = useSettingsStore();
      setUpFoundry(settings);
      settings.setFoundryDeployed('claude-opus-5-5', true);
      settings.translationProvider = 'foundry';
      settings.translationModel = 'claude-opus-5-5';
      await open();
      expect(radio(NAME).element.checked).toBe(true);
      expect(modelSelect().element.value).toBe('claude-opus-5-5');

      settings.setFoundryDeployed('claude-opus-5-5', false);
      await wrapper!.setProps({ open: false });
      await wrapper!.setProps({ open: true });
      expect(modelSelect().element.value).toBe('claude-sonnet-5-5');
      expect(confirm().attributes('disabled')).toBeUndefined();
    });

    it('keeps a saved Foundry that isn’t set up, and translates only once another is chosen', async () => {
      const settings = useSettingsStore();
      setUpFoundry(settings);
      settings.translationProvider = 'foundry';
      settings.foundryKey = ''; // a restart without Remember keys
      await open();
      expect(radio(NAME).element.checked).toBe(true);
      expect(radio(NAME).element.disabled).toBe(true);
      expect(wrapper!.find('select').exists()).toBe(false);
      expect(keyField().exists()).toBe(false);
      expect(confirm().attributes('disabled')).toBeDefined();

      await radio('Claude').setValue(true);
      expect(modelSelect().element.value).toBe('claude-opus-5-5');
      expect(confirm().attributes('disabled')).toBeUndefined();
    });

    it('asks for no key after Foundry refused: it may be the resource’s network rules', async () => {
      const settings = useSettingsStore();
      setUpFoundry(settings);
      settings.translationProvider = 'foundry';
      const translation = useTranslationStore();
      translation.error = new ProviderError('auth', 'Refused.', { status: 403 });
      translation.target = { docId: 'd', providerId: 'foundry', model: 'claude-sonnet-5-5' };
      await open();
      expect(keyField().exists()).toBe(false);
      expect(confirm().attributes('disabled')).toBeUndefined();
    });
  });

  it('emits cancel', async () => {
    await open();
    await wrapper!
      .findAll('button')
      .find((b) => b.text() === 'Cancel')!
      .trigger('click');
    expect(wrapper!.emitted('cancel')).toHaveLength(1);
    expect(wrapper!.emitted('translate')).toBeUndefined();
  });
});
