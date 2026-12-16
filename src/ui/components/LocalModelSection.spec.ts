import 'fake-indexeddb/auto';
import { flushPromises, mount, type VueWrapper } from '@vue/test-utils';
import { createPinia, setActivePinia } from 'pinia';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { setLocalLlmBridgeForTests, setLocalSttBridgeForTests } from '../../providers';
import type { LocalLlmStatus } from '../../providers/llm/local/bridge';
import { SpeechPackError } from '../../providers/transcription/local/bridge';
import { useSettingsStore } from '../../stores/settings';
import { fakeLocalBridge, type FakeBridge } from '../../testing/localBridge';
import {
  fakeLlmBridge,
  TEST_LLM_PACK,
  TEST_TIMINGS,
  type FakeLlmBridge,
} from '../../testing/localLlmBridge';
import LocalModelSection from './LocalModelSection.vue';

const RTX = { name: 'NVIDIA GeForce RTX 2070 SUPER', kind: 'gpu', memoryBytes: 8e9 } as const;
const UHD = { name: 'Intel(R) UHD Graphics 770', kind: 'integrated-gpu', memoryBytes: 0 } as const;
const missing: LocalLlmStatus = { state: 'missing', pack: TEST_LLM_PACK };
const ready: LocalLlmStatus = { state: 'ready', pack: TEST_LLM_PACK };

describe('LocalModelSection (Phase 40)', () => {
  let wrapper: VueWrapper | null = null;
  let llm: FakeLlmBridge;
  let stt: FakeBridge;

  beforeEach(() => {
    localStorage.clear();
    vi.stubGlobal('__DESKTOP__', true);
    setActivePinia(createPinia());
    llm = fakeLlmBridge();
    stt = fakeLocalBridge();
    stt.nextDevices = [RTX];
    setLocalLlmBridgeForTests(llm);
    setLocalSttBridgeForTests(stt);
  });

  afterEach(() => {
    wrapper?.unmount();
    wrapper = null;
    setLocalLlmBridgeForTests(null);
    setLocalSttBridgeForTests(null);
    vi.unstubAllGlobals();
  });

  async function mountWith(status: LocalLlmStatus) {
    llm.next = status;
    wrapper = mount(LocalModelSection, { attachTo: document.body });
    await flushPromises();
    return wrapper;
  }

  const button = (name: string) =>
    wrapper!.findAll('.band-content button').find((b) => b.text() === name);
  const live = () => wrapper!.get('[aria-live="polite"]').text();
  const radios = () =>
    wrapper!.findAll('input[type="radio"]').map((r) => ({
      label: r.element.parentElement!.textContent!.trim(),
      checked: (r.element as HTMLInputElement).checked,
    }));

  it('offers the download with its size when a card is found, and asks for the cards when Settings opens', async () => {
    await mountWith(missing);
    expect(stt.calls).toContain('devices');
    expect(wrapper!.get('h2').text()).toBe('Analyse on this computer');
    expect(wrapper!.text()).toContain(
      "Translates, summarises and answers questions without sending anything, using Google's Gemma 4.",
    );
    const download = button('Download Gemma')!;
    expect(wrapper!.get(`#${download.attributes('aria-describedby')}`).text()).toBe(
      '14.4 GB from huggingface.co',
    );
  });

  it('says it needs a card, in place of Download, when none is found', async () => {
    stt.nextDevices = [];
    await mountWith(missing);
    expect(button('Download Gemma')).toBeUndefined();
    expect(wrapper!.text()).toContain("Gemma needs a graphics card, and DeScribe didn't find one.");
  });

  it('says what is wrong in each other state', async () => {
    const cases: [LocalLlmStatus, string, string | null][] = [
      [ready, 'Gemma is installed.', 'Remove Gemma'],
      [
        { state: 'unusable', pack: TEST_LLM_PACK, reason: 'outdated' },
        'This version of DeScribe needs a newer Gemma.',
        'Download Gemma',
      ],
      [
        { state: 'unusable', pack: TEST_LLM_PACK, reason: 'damaged' },
        "Gemma's file is damaged.",
        'Download again',
      ],
      [
        { state: 'unusable', pack: TEST_LLM_PACK, reason: 'cpu' },
        "This computer can't run Gemma.",
        null,
      ],
    ];
    for (const [status, text, action] of cases) {
      await mountWith(status);
      expect(wrapper!.text()).toContain(text);
      expect(wrapper!.findAll('.band-content button').map((b) => b.text())).toEqual(
        action ? [action] : [],
      );
      wrapper!.unmount();
      wrapper = null;
    }
  });

  it('shows the progress with Cancel, then the installed state', async () => {
    await mountWith(missing);
    await button('Download Gemma')!.trigger('click');
    await flushPromises();
    expect(live()).toBe('Downloading Gemma.');
    expect(document.activeElement?.textContent?.trim()).toBe('Cancel');
    llm.progress(3_100_000_000);
    await flushPromises();
    const bar = wrapper!.get('progress');
    expect(wrapper!.get(`#${bar.attributes('aria-labelledby')}`).text()).toBe('3.1 GB of 14.4 GB');
    llm.next = ready;
    llm.finish();
    await flushPromises();
    expect(wrapper!.text()).toContain('Gemma is installed.');
    expect(live()).toBe('Gemma installed.');
    expect(document.activeElement?.textContent?.trim()).toBe('Remove Gemma');
  });

  it('says the file is being checked once it is in, with the check on the bar and Cancel', async () => {
    await mountWith(missing);
    await button('Download Gemma')!.trigger('click');
    await flushPromises();
    const total = TEST_LLM_PACK.downloadBytes;
    llm.progress(total, total, 0);
    await flushPromises();
    const bar = wrapper!.get('progress');
    expect(wrapper!.get(`#${bar.attributes('aria-labelledby')}`).text()).toBe(
      'Checking the download…',
    );
    expect(live()).toBe('Checking the download.');
    llm.progress(total, total, total / 2);
    await flushPromises();
    expect((bar.element as HTMLProgressElement).value).toBe(total / 2);
    await button('Cancel')!.trigger('click');
    await flushPromises();
    expect(live()).toBe('Download cancelled.');
  });

  it('starts closed, also during a download, and opens when one fails', async () => {
    const toggle = () => wrapper!.get('h2 button');
    await mountWith(missing);
    expect(toggle().attributes('aria-expanded')).toBe('false');
    await toggle().trigger('click');
    await button('Download Gemma')!.trigger('click');
    await flushPromises();

    // Settings left and opened again meanwhile.
    wrapper!.unmount();
    await mountWith(missing);
    expect(toggle().attributes('aria-expanded')).toBe('false');
    llm.finish(new SpeechPackError('write', 'access denied'));
    await flushPromises();
    expect(toggle().attributes('aria-expanded')).toBe('true');
    expect(wrapper!.find('[role="alert"]').exists()).toBe(true);
  });

  it('goes back to the download after Cancel, and shows a failure with Technical details', async () => {
    await mountWith(missing);
    await button('Download Gemma')!.trigger('click');
    await flushPromises();
    await button('Cancel')!.trigger('click');
    await flushPromises();
    expect(live()).toBe('Download cancelled.');
    expect(wrapper!.find('[role="alert"]').exists()).toBe(false);

    await button('Download Gemma')!.trigger('click');
    await flushPromises();
    llm.finish(new SpeechPackError('write', 'access denied'));
    await flushPromises();
    expect(wrapper!.get('[role="alert"]').text()).toContain("DeScribe couldn't save Gemma.");
    expect(wrapper!.get('details pre').text()).toContain('write: access denied');
  });

  it('asks before Remove Gemma', async () => {
    await mountWith(ready);
    await button('Remove Gemma')!.trigger('click');
    await flushPromises();
    const dialog = wrapper!.get('dialog');
    expect(dialog.text()).toContain('Remove Gemma?');
    expect(dialog.text()).toContain('14.4 GB');
    llm.next = missing;
    await dialog
      .findAll('button')
      .find((b) => b.text() === 'Remove')!
      .trigger('click');
    await flushPromises();
    expect(llm.calls).toContain('remove');
    expect(live()).toBe('Gemma removed.');
    expect(button('Download Gemma')).toBeDefined();
  });

  describe('Run on', () => {
    it('is not offered with one card', async () => {
      await mountWith(ready);
      expect(wrapper!.find('fieldset').exists()).toBe(false);
    });

    it('offers the cards, with no processor, the dedicated card checked first', async () => {
      stt.nextDevices = [UHD, RTX];
      await mountWith(ready);
      expect(wrapper!.get('legend').text()).toBe('Run on');
      expect(radios()).toEqual([
        { label: UHD.name, checked: false },
        { label: RTX.name, checked: true },
      ]);
    });

    it('saves the card chosen, and checks the default while it is gone', async () => {
      stt.nextDevices = [UHD, RTX];
      await mountWith(ready);
      await wrapper!.findAll('input[type="radio"]')[0]!.setValue(true);
      expect(useSettingsStore().llmDevice).toEqual({ name: UHD.name, nth: 0 });
      wrapper!.unmount();
      setActivePinia(createPinia());
      stt.nextDevices = [RTX, { ...RTX, name: 'NVIDIA RTX A2000' }];
      await mountWith(ready);
      expect(radios().map((r) => r.checked)).toEqual([true, false]);
      expect(useSettingsStore().llmDevice).toEqual({ name: UHD.name, nth: 0 });
    });
  });

  it('shows the last request’s Timings behind a closed disclosure', async () => {
    llm.setLastRun({
      usage: { promptTokens: 3_202, cachedTokens: 3_174, outputTokens: 40 },
      timings: { ...TEST_TIMINGS, loadedNow: true, loadSec: 21.4 },
    });
    await mountWith(ready);
    const details = wrapper!.get('details');
    expect(details.get('summary').text()).toBe('Timings');
    expect(details.attributes('open')).toBeUndefined();
    const rows = details
      .findAll('dt')
      .map((dt, i) => [dt.text(), details.findAll('dd')[i]!.text()]);
    expect(rows).toEqual([
      ['Ran on', TEST_TIMINGS.card.name],
      ['Placement', 'Experts on the processor'],
      ['Loading', '21.4 s'],
      ['Read', '3,202 tokens (3,174 reused), 175.0 tokens/s'],
      ['Written', '40 tokens, 24.0 tokens/s'],
    ]);
  });

  it('names the layers whose experts went on the card, and the tokens the format refused', async () => {
    llm.setLastRun({
      usage: { promptTokens: 9_179, cachedTokens: 0, outputTokens: 2_269 },
      timings: { ...TEST_TIMINGS, cardExpertLayers: 8, grammarRefusals: 132 },
    });
    await mountWith(ready);
    const details = wrapper!.get('details');
    const rows = details
      .findAll('dt')
      .map((dt, i) => [dt.text(), details.findAll('dd')[i]!.text()]);
    expect(rows).toContainEqual([
      'Placement',
      "Experts on the processor, except the last 8 layers'",
    ]);
    expect(rows.at(-1)).toEqual(['Redrawn', '132 tokens the format refused']);
  });

  it('shows no Timings before a request', async () => {
    await mountWith(ready);
    expect(wrapper!.find('details').exists()).toBe(false);
  });
});
