import { flushPromises, mount, type VueWrapper } from '@vue/test-utils';
import { createPinia, setActivePinia } from 'pinia';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { FoundryCheckResults, verifyFoundry } from '../../providers';
import { resetKeysForTests } from '../../storage/secrets';
import { useSettingsStore } from '../../stores/settings';
import { setUpFoundry, TEST_DEPLOYMENT } from '../../testing/foundry';
import { DEFAULT_FOUNDRY, STRONG_FOUNDRY } from '../../testing/modelRoles';
import FoundrySection from './FoundrySection.vue';

const mocks = vi.hoisted(() => ({ verifyFoundry: vi.fn<typeof verifyFoundry>() }));
vi.mock('../../providers', async (original) => ({
  ...(await original<typeof import('../../providers')>()),
  verifyFoundry: mocks.verifyFoundry,
}));

const WORKS = { ok: true, message: 'It works.' };
const SONNET_NAME = `${DEFAULT_FOUNDRY.label} deployment name`;
const OPUS_NAME = `${STRONG_FOUNDRY.label} deployment name`;
const REFUSED = "Paste the endpoint from your resource's Keys and Endpoint page.";

describe('FoundrySection (Phase 42)', () => {
  let wrapper: VueWrapper | null = null;

  beforeEach(() => {
    localStorage.clear();
    sessionStorage.clear();
    resetKeysForTests();
    mocks.verifyFoundry.mockReset();
    setActivePinia(createPinia());
  });

  afterEach(() => {
    wrapper?.unmount();
    wrapper = null;
  });

  function mountSection() {
    wrapper = mount(FoundrySection, { attachTo: document.body });
    return useSettingsStore();
  }

  const field = (label: string) => {
    const found = wrapper!.findAll('label').find((l) => l.text() === label)!;
    return wrapper!.get<HTMLInputElement>(`#${found.attributes('for')}`);
  };
  const labels = () => wrapper!.findAll('label').map((l) => l.text());
  const tickBox = (label: string) =>
    wrapper!
      .findAll('label')
      .find((l) => l.text() === label)!
      .get<HTMLInputElement>('input');
  const verify = () => wrapper!.findAll('button').find((b) => b.text() === 'Verify')!;
  const checks = () => wrapper!.findAll('[data-testid="foundry-check"]').map((c) => c.text());

  /** Types in the endpoint's box and stays in it: `setValue` would fire `change` as well. */
  async function typeEndpoint(text: string) {
    field('Endpoint').element.value = text;
    await field('Endpoint').trigger('input');
  }
  async function enterEndpoint(text: string) {
    await typeEndpoint(text);
    await field('Endpoint').trigger('change');
  }

  it('has a labelled control for each part, and presumes no deployment', () => {
    mountSection();
    expect(wrapper!.get('h2').text()).toBe('Microsoft Foundry');
    expect(labels()).toEqual(['Endpoint', 'API key', DEFAULT_FOUNDRY.label, STRONG_FOUNDRY.label]);
    const group = wrapper!.get('[role="group"]');
    expect(wrapper!.get(`#${group.attributes('aria-labelledby')}`).text()).toBe(
      'Claude deployments',
    );
    expect(tickBox(DEFAULT_FOUNDRY.label).element.checked).toBe(false);
    expect(tickBox(STRONG_FOUNDRY.label).element.checked).toBe(false);
  });

  it('keeps the resource’s name from a pasted address, and shows it', async () => {
    const settings = mountSection();
    await enterEndpoint('https://Contoso.cognitiveservices.azure.com/');
    expect(settings.foundryResource).toBe('contoso');
    expect(field('Endpoint').element.value).toBe('contoso');
    // The same resource again, by another of its addresses: nothing to save, and still the name.
    await enterEndpoint('https://contoso.openai.azure.com/');
    expect(field('Endpoint').element.value).toBe('contoso');
  });

  it('refuses anything else with what to paste, and keeps the name saved before', async () => {
    const settings = mountSection();
    await enterEndpoint('contoso');
    await enterEndpoint('https://example.com/');
    expect(settings.foundryResource).toBe('contoso');
    const box = field('Endpoint');
    expect(box.element.value).toBe('https://example.com/');
    expect(box.attributes('aria-invalid')).toBe('true');
    const error = wrapper!.get(`#${box.attributes('aria-describedby')}`);
    expect(error.text()).toBe(REFUSED);
    expect(error.attributes('role')).toBe('alert');

    await typeEndpoint('https://example.co');
    expect(wrapper!.text()).not.toContain(REFUSED);
    expect(box.attributes('aria-invalid')).toBe('false');
  });

  it('never saves a key typed as the endpoint, whole or in part', async () => {
    const settings = mountSection();
    const key = '0123456789abcdef0123456789abcdef';
    for (let n = 1; n <= key.length; n++) await typeEndpoint(key.slice(0, n));
    await field('Endpoint').trigger('change');
    expect(settings.foundryResource).toBe('');
    expect(localStorage.getItem('describe.v1.prefs') ?? '').not.toContain('0123');
    expect(wrapper!.text()).toContain(REFUSED);
  });

  it('sets up a deployment for each model ticked, with the model’s id as its usual name', async () => {
    const settings = mountSection();
    await enterEndpoint('contoso');
    await field('API key').setValue('test-key');
    expect(labels()).not.toContain(OPUS_NAME);
    await tickBox(STRONG_FOUNDRY.label).setValue(true);
    expect(field(OPUS_NAME).attributes('placeholder')).toBe(STRONG_FOUNDRY.id);
    expect(settings.foundry?.deployments).toEqual({ [STRONG_FOUNDRY.id]: STRONG_FOUNDRY.id });

    await tickBox(DEFAULT_FOUNDRY.label).setValue(true);
    await field(SONNET_NAME).setValue('team-sonnet');
    expect(settings.foundry?.deployments).toEqual({
      [DEFAULT_FOUNDRY.id]: 'team-sonnet',
      [STRONG_FOUNDRY.id]: STRONG_FOUNDRY.id,
    });

    await tickBox(DEFAULT_FOUNDRY.label).setValue(false);
    expect(settings.foundry?.deployments).toEqual({ [STRONG_FOUNDRY.id]: STRONG_FOUNDRY.id });
  });

  it('never saves a key pasted as the deployment’s name, and Verify goes to it', async () => {
    const settings = useSettingsStore();
    setUpFoundry(settings);
    mountSection();
    const box = field(SONNET_NAME);
    await box.setValue('0123456789abcdef0123456789abcdef');
    expect(settings.foundryDeployments[DEFAULT_FOUNDRY.id]).toBe(TEST_DEPLOYMENT);
    expect(localStorage.getItem('describe.v1.prefs')).not.toContain('0123');
    expect(box.attributes('aria-invalid')).toBe('true');
    expect(wrapper!.get(`#${box.attributes('aria-describedby')}`).text()).toBe(
      `${DEFAULT_FOUNDRY.label}: this looks like an API key. Enter the deployment's name.`,
    );
    await verify().trigger('click');
    expect(mocks.verifyFoundry).not.toHaveBeenCalled();
    expect(document.activeElement).toBe(box.element);

    // Once unticked, the refused text is gone with its box.
    await tickBox(DEFAULT_FOUNDRY.label).setValue(false);
    await tickBox(DEFAULT_FOUNDRY.label).setValue(true);
    expect(field(SONNET_NAME).element.value).toBe('');
    expect(field(SONNET_NAME).attributes('aria-invalid')).toBe('false');
  });

  it('shows what is saved, and empties with Clear saved data', async () => {
    const settings = useSettingsStore();
    setUpFoundry(settings);
    mountSection();
    expect(field('Endpoint').element.value).toBe('contoso');
    expect(field(SONNET_NAME).element.value).toBe(TEST_DEPLOYMENT);
    expect(tickBox(DEFAULT_FOUNDRY.label).element.checked).toBe(true);
    settings.resetPrefs();
    await flushPromises();
    expect(field('Endpoint').element.value).toBe('');
    expect(labels()).not.toContain(SONNET_NAME);
    expect(tickBox(DEFAULT_FOUNDRY.label).element.checked).toBe(false);
  });

  it('offers Verify once there is an endpoint, a key and a deployment, also before the endpoint is saved', async () => {
    const settings = mountSection();
    const disabled = () => verify().attributes('disabled') !== undefined;
    expect(disabled()).toBe(true);
    await field('API key').setValue('test-key');
    await tickBox(DEFAULT_FOUNDRY.label).setValue(true);
    expect(disabled()).toBe(true);
    await typeEndpoint('https://contoso.services.ai.azure.com/api/projects/x');
    expect(settings.foundryResource).toBe('');
    expect(disabled()).toBe(false);

    mocks.verifyFoundry.mockResolvedValueOnce({
      speech: WORKS,
      claude: [{ model: DEFAULT_FOUNDRY.id, result: WORKS }],
    });
    await verify().trigger('click');
    await flushPromises();
    expect(settings.foundryResource).toBe('contoso');
    expect(mocks.verifyFoundry.mock.calls[0]![0].resource).toBe('contoso');
  });

  it('checks transcription with only a deployment of a model it doesn’t know, and doesn’t show that one', async () => {
    const deployments = { 'claude-from-a-newer-version': 'their-deployment' };
    localStorage.setItem(
      'describe.v1.prefs',
      JSON.stringify({ foundry: { resource: 'contoso', deployments } }),
    );
    const settings = mountSection();
    expect(verify().attributes('disabled')).toBeDefined();
    settings.foundryKey = 'test-key';
    await flushPromises();
    expect(wrapper!.findAll('input:checked')).toEqual([]);
    expect(verify().attributes('disabled')).toBeUndefined();

    mocks.verifyFoundry.mockResolvedValueOnce({ speech: WORKS, claude: [] });
    await verify().trigger('click');
    await flushPromises();
    expect(mocks.verifyFoundry.mock.calls[0]![0].deployments).toEqual({});
    expect(checks()).toEqual(['✓ Transcription: It works.']);
    expect(wrapper!.html()).not.toMatch(/claude-from-a-newer-version|their-deployment/);
  });

  it('checks nothing with a refused endpoint, and goes to it', async () => {
    setUpFoundry(useSettingsStore());
    mountSection();
    await typeEndpoint('https://example.com/');
    await verify().trigger('click');
    expect(mocks.verifyFoundry).not.toHaveBeenCalled();
    expect(wrapper!.text()).toContain(REFUSED);
    expect(document.activeElement).toBe(field('Endpoint').element);
  });

  it('shows a result for transcription and each deployment, until something changes', async () => {
    const settings = useSettingsStore();
    setUpFoundry(settings);
    settings.setFoundryDeployed(STRONG_FOUNDRY.id, true);
    mountSection();
    let answer!: (r: FoundryCheckResults) => void;
    mocks.verifyFoundry.mockReturnValueOnce(new Promise((resolve) => (answer = resolve)));
    await verify().trigger('click');
    expect(wrapper!.get('[role="status"]').text()).toBe('Checking…');
    // Not `disabled`, which would drop the keyboard's focus; another click does nothing.
    expect(verify().attributes('disabled')).toBeUndefined();
    expect(verify().attributes('aria-disabled')).toBe('true');
    await verify().trigger('click');
    expect(mocks.verifyFoundry).toHaveBeenCalledTimes(1);
    answer({
      speech: WORKS,
      claude: [
        { model: DEFAULT_FOUNDRY.id, result: WORKS },
        { model: STRONG_FOUNDRY.id, result: { ok: false, message: 'No such deployment.' } },
      ],
    });
    await flushPromises();
    expect(checks()).toEqual([
      '✓ Transcription: It works.',
      `✓ ${DEFAULT_FOUNDRY.label}: It works.`,
      `✗ ${STRONG_FOUNDRY.label}: No such deployment.`,
    ]);

    mocks.verifyFoundry.mockResolvedValueOnce({
      speech: { ok: false, message: 'No such resource.' },
      claude: [{ model: DEFAULT_FOUNDRY.id, result: WORKS }],
    });
    await verify().trigger('click');
    await flushPromises();
    expect(checks()).toEqual([
      '✗ Transcription: No such resource.',
      `✓ ${DEFAULT_FOUNDRY.label}: It works.`,
    ]);
    expect(wrapper!.text()).not.toContain('test-key-foundry');

    await typeEndpoint('fabrika');
    expect(checks()).toEqual([]);
  });
});
