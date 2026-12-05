import { flushPromises, mount, type VueWrapper } from '@vue/test-utils';
import { createPinia, setActivePinia } from 'pinia';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { setLocalLlmBridgeForTests } from '../../providers';
import { LOCAL_MODEL } from '../../providers/llm/models';
import { useLocalModelStore } from '../../stores/localModel';
import { useSettingsStore } from '../../stores/settings';
import { fakeLlmBridge, TEST_LLM_PACK, type FakeLlmBridge } from '../../testing/localLlmBridge';
import ProjectModelSelect from './ProjectModelSelect.vue';

// The desktop app's list (Phase 40, decision 11): `PROJECT_MODELS` is made when its module loads, so the whole file is
// the desktop build. ProjectHeader.spec and AddToProjectDialog.spec check the web build's list.
vi.hoisted(() => vi.stubGlobal('__DESKTOP__', true));

describe('ProjectModelSelect in the desktop app', () => {
  let wrapper: VueWrapper | null = null;
  let bridge: FakeLlmBridge;

  beforeEach(() => {
    localStorage.clear();
    setActivePinia(createPinia());
    bridge = fakeLlmBridge();
    bridge.next = { state: 'missing', pack: TEST_LLM_PACK };
    setLocalLlmBridgeForTests(bridge);
  });

  afterEach(() => {
    wrapper?.unmount();
    wrapper = null;
    setLocalLlmBridgeForTests(null);
  });

  async function mountSelect(chatSettings = false) {
    await useLocalModelStore().refresh();
    wrapper = mount(ProjectModelSelect, { props: { chatSettings }, attachTo: document.body });
    await flushPromises();
    return wrapper;
  }

  const options = () =>
    wrapper!.findAll('option').map((o) => ({
      text: o.text(),
      disabled: (o.element as HTMLOptionElement).disabled,
    }));

  it('offers Gemma last, disabled with where to get it, until it is downloaded', async () => {
    await mountSelect();
    expect(options()).toEqual([
      { text: 'Sonnet 5.5', disabled: false },
      { text: 'Opus 5.5', disabled: false },
      { text: 'Gemini 4 Hydrogen', disabled: false },
      { text: 'Gemini 4 Carbon', disabled: false },
      { text: 'Gemma 4 (download in Settings)', disabled: true },
    ]);
    bridge.next = { state: 'ready', pack: TEST_LLM_PACK };
    await useLocalModelStore().refresh();
    await flushPromises();
    expect(options().at(-1)).toEqual({ text: 'Gemma 4 (this computer)', disabled: false });
  });

  it('keeps a saved Gemma chosen while it isn’t downloaded, never a cloud model', async () => {
    localStorage.setItem('describe.v1.prefs', JSON.stringify({ projectModel: LOCAL_MODEL.id }));
    await mountSelect();
    const settings = useSettingsStore();
    expect(settings.projectModel).toBe(LOCAL_MODEL.id);
    expect(settings.projectProvider).toBe('local');
    expect(wrapper!.get<HTMLSelectElement>('select').element.value).toBe(LOCAL_MODEL.id);
  });

  it('shows Gemma’s reading in hours of its own, and no cost', async () => {
    useSettingsStore().projectModel = LOCAL_MODEL.id;
    await mountSelect(true);
    const reading = wrapper!.findAll('fieldset').find((f) => f.get('legend').text() === 'Reading')!;
    expect(reading.findAll('.level-face').map((l) => l.text())).toEqual([
      '0.7 h of transcript',
      '1.5 h of transcript',
      '2.2 h of transcript',
    ]);
    expect(wrapper!.get('.hint').text()).toBe('Per question. Higher takes longer.');
    await wrapper!.get('select').setValue('claude-sonnet-5-5');
    expect(reading.findAll('.level-face').map((l) => l.text())[0]).toBe('10 h of transcript');
    expect(wrapper!.get('.hint').text()).toBe('Per question. Higher costs more.');
  });
});
