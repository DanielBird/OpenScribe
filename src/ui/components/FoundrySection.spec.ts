import { flushPromises, mount, type VueWrapper } from '@vue/test-utils';
import { createPinia, setActivePinia } from 'pinia';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { verifyFoundry } from '../../providers';
import { useSettingsStore } from '../../stores/settings';
import { setUpFoundry, TEST_DEPLOYMENT } from '../../testing/foundry';
import FoundrySection from './FoundrySection.vue';

const mocks = vi.hoisted(() => ({ verifyFoundry: vi.fn<typeof verifyFoundry>() }));
vi.mock('../../providers', async (original) => ({
  ...(await original<typeof import('../../providers')>()),
  verifyFoundry: mocks.verifyFoundry,
}));

const WORKS = { ok: true, message: 'It works.' };
const REFUSED = "Paste the endpoint from your resource's Keys and Endpoint page.";

describe('FoundrySection (Phase 42)', () => {
  let wrapper: VueWrapper | null = null;

  beforeEach(() => {
    localStorage.clear();
    sessionStorage.clear();
    mocks.verifyFoundry.mockReset();
    vi.stubGlobal('__DESKTOP__', true);
    setActivePinia(createPinia());
  });

  afterEach(() => {
    wrapper?.unmount();
    wrapper = null;
    vi.unstubAllGlobals();
  });

  function mountSection() {
    wrapper = mount(FoundrySection, { attachTo: document.body });
    return useSettingsStore();
  }

  const field = (label: string) => {
    const found = wrapper!.findAll('label').find((l) => l.text() === label)!;
    return wrapper!.get<HTMLInputElement>(`#${found.attributes('for')}`);
  };
  const radio = (label: string) =>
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

  it('has a labelled control for each part, and presumes no model', () => {
    mountSection();
    expect(wrapper!.get('h2').text()).toBe('Microsoft Foundry');
    expect(wrapper!.findAll('label').map((l) => l.text())).toEqual([
      'Endpoint',
      'API key',
      'Sonnet 5.5',
      'Opus 5.5',
      'Deployment name',
    ]);
    expect(wrapper!.get('legend').text()).toBe('Claude model');
    expect(radio('Sonnet 5.5').element.checked).toBe(false);
    expect(radio('Opus 5.5').element.checked).toBe(false);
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

  it('sets Foundry up, with the model’s id as the deployment’s usual name', async () => {
    const settings = mountSection();
    await enterEndpoint('contoso');
    await field('API key').setValue('test-key');
    expect(field('Deployment name').attributes('placeholder')).toBeUndefined();
    await radio('Opus 5.5').setValue(true);
    expect(field('Deployment name').attributes('placeholder')).toBe('claude-opus-5-5');
    expect(settings.foundry?.deployment).toEqual({
      name: 'claude-opus-5-5',
      model: 'claude-opus-5-5',
    });
    await field('Deployment name').setValue('team-claude');
    expect(settings.foundry?.deployment.name).toBe('team-claude');
  });

  it('forgets the deployment’s name when the model changes, not when it is first chosen', async () => {
    const settings = mountSection();
    await enterEndpoint('contoso');
    await field('API key').setValue('test-key');
    await field('Deployment name').setValue('my-sonnet');
    await radio('Sonnet 5.5').setValue(true);
    expect(settings.foundry?.deployment).toEqual({ name: 'my-sonnet', model: 'claude-sonnet-5-5' });

    await radio('Opus 5.5').setValue(true);
    expect(field('Deployment name').element.value).toBe('');
    expect(settings.foundry?.deployment).toEqual({
      name: 'claude-opus-5-5',
      model: 'claude-opus-5-5',
    });
  });

  it('never saves a key pasted as the deployment’s name, and Verify goes to it', async () => {
    const settings = useSettingsStore();
    setUpFoundry(settings);
    mountSection();
    const box = field('Deployment name');
    await box.setValue('0123456789abcdef0123456789abcdef');
    expect(settings.foundryDeployment).toBe(TEST_DEPLOYMENT);
    expect(localStorage.getItem('describe.v1.prefs')).not.toContain('0123');
    expect(box.attributes('aria-invalid')).toBe('true');
    expect(wrapper!.get(`#${box.attributes('aria-describedby')}`).text()).toBe(
      "This looks like an API key. Enter the deployment's name.",
    );
    await verify().trigger('click');
    expect(mocks.verifyFoundry).not.toHaveBeenCalled();
    expect(document.activeElement).toBe(box.element);
  });

  it('shows what is saved, and empties with Clear saved data', async () => {
    const settings = useSettingsStore();
    setUpFoundry(settings);
    mountSection();
    expect(field('Endpoint').element.value).toBe('contoso');
    expect(field('Deployment name').element.value).toBe(TEST_DEPLOYMENT);
    expect(radio('Sonnet 5.5').element.checked).toBe(true);
    settings.resetPrefs();
    await flushPromises();
    expect(field('Endpoint').element.value).toBe('');
    expect(field('Deployment name').element.value).toBe('');
    expect(radio('Sonnet 5.5').element.checked).toBe(false);
  });

  it('offers Verify once there is an endpoint, a key and a model, also before the endpoint is saved', async () => {
    const settings = mountSection();
    const disabled = () => verify().attributes('disabled') !== undefined;
    expect(disabled()).toBe(true);
    await field('API key').setValue('test-key');
    await radio('Sonnet 5.5').setValue(true);
    expect(disabled()).toBe(true);
    await typeEndpoint('https://contoso.services.ai.azure.com/api/projects/x');
    expect(settings.foundryResource).toBe('');
    expect(disabled()).toBe(false);

    mocks.verifyFoundry.mockResolvedValueOnce({ speech: WORKS, claude: WORKS });
    await verify().trigger('click');
    await flushPromises();
    expect(settings.foundryResource).toBe('contoso');
    expect(mocks.verifyFoundry.mock.calls[0]![0].resource).toBe('contoso');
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

  it('shows a result for each half, until something changes', async () => {
    setUpFoundry(useSettingsStore());
    mountSection();
    let answer!: (r: Awaited<ReturnType<typeof verifyFoundry>>) => void;
    mocks.verifyFoundry.mockReturnValueOnce(new Promise((resolve) => (answer = resolve)));
    await verify().trigger('click');
    expect(wrapper!.get('[role="status"]').text()).toBe('Checking…');
    // Not `disabled`, which would drop the keyboard's focus; another click does nothing.
    expect(verify().attributes('disabled')).toBeUndefined();
    expect(verify().attributes('aria-disabled')).toBe('true');
    await verify().trigger('click');
    expect(mocks.verifyFoundry).toHaveBeenCalledTimes(1);
    answer({ speech: WORKS, claude: { ok: false, message: 'No such deployment.' } });
    await flushPromises();
    expect(checks()).toEqual(['✓ Transcription: It works.', '✗ Claude: No such deployment.']);

    mocks.verifyFoundry.mockResolvedValueOnce({
      speech: { ok: false, message: 'No such resource.' },
      claude: WORKS,
    });
    await verify().trigger('click');
    await flushPromises();
    expect(checks()).toEqual(['✗ Transcription: No such resource.', '✓ Claude: It works.']);
    expect(wrapper!.text()).not.toContain('test-key-foundry');

    await typeEndpoint('fabrika');
    expect(checks()).toEqual([]);
  });
});
