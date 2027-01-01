import 'fake-indexeddb/auto';
import { flushPromises, mount, type VueWrapper } from '@vue/test-utils';
import { createPinia, setActivePinia } from 'pinia';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  setLocalLlmBridgeForTests,
  setLocalSttBridgeForTests,
  type verifyFoundry,
} from '../../providers';
import * as idb from '../../storage/idb';
import { openKeys, resetKeysForTests } from '../../storage/secrets';
import { useGlossaryStore } from '../../stores/glossary';
import { useProjectStore } from '../../stores/project';
import { useNavStore } from '../../stores/nav';
import { useSavedDataStore } from '../../stores/savedData';
import { useSettingsStore } from '../../stores/settings';
import { useTranscriptStore } from '../../stores/transcript';
import { fakeKeyBridge } from '../../testing/keyBridge';
import { fakeLocalBridge } from '../../testing/localBridge';
import { fakeLlmBridge, TEST_LLM_PACK } from '../../testing/localLlmBridge';
import { makeDoc } from '../../testing/transcriptDoc';
import { DEFAULT_FOUNDRY, STRONG_FOUNDRY } from '../../testing/modelRoles';
import SettingsView from './SettingsView.vue';

const mocks = vi.hoisted(() => ({ verifyFoundry: vi.fn<typeof verifyFoundry>() }));
vi.mock('../../providers', async (original) => ({
  ...(await original<typeof import('../../providers')>()),
  verifyFoundry: mocks.verifyFoundry,
}));

describe('SettingsView', () => {
  let wrapper: VueWrapper | null = null;

  beforeEach(async () => {
    localStorage.clear();
    sessionStorage.clear();
    resetKeysForTests();
    await idb.clearLastTranscript();
    setActivePinia(createPinia());
  });

  afterEach(() => {
    wrapper?.unmount();
    wrapper = null;
    delete document.documentElement.dataset.theme;
  });

  function mountView() {
    wrapper = mount(SettingsView, { attachTo: document.body });
    return wrapper;
  }

  const buttonNamed = (name: string) => wrapper!.findAll('button').find((b) => b.text() === name);
  const byLabel = (text: string) => {
    const label = wrapper!.findAll('label').find((l) => l.text() === text);
    return wrapper!.get<HTMLInputElement>(`#${label?.attributes('for')}`);
  };

  it('shows the sections in order: appearance, key storage, saved data, API keys, Foundry, chats, about', () => {
    mountView();
    expect(wrapper!.findAll('.band > h2').map((h) => h.text())).toEqual([
      'Appearance',
      'Key storage',
      'Saved data',
      'API keys',
      'Microsoft Foundry',
      'Chats',
      'About',
    ]);
    expect(wrapper!.findAll('label').map((l) => l.text())).toEqual([
      'System',
      'Light',
      'Dark',
      'Remember keys on this computer',
      'ElevenLabs API key',
      'Claude (Anthropic) API key',
      'Gemini (Google) API key',
      'Endpoint',
      'API key',
      DEFAULT_FOUNDRY.label,
      STRONG_FOUNDRY.label,
      'Your name',
    ]);
  });

  it('keeps Appearance, Key storage and Saved data open, and starts with the rest closed', async () => {
    mountView();
    const toggles = wrapper!.findAll('.band > h2 button');
    expect(toggles.map((t) => [t.text(), t.attributes('aria-expanded')])).toEqual([
      ['API keys', 'false'],
      ['Microsoft Foundry', 'false'],
      ['Chats', 'false'],
      ['About', 'false'],
    ]);
    const panel = (i: number) =>
      wrapper!.get<HTMLElement>(`#${toggles[i]!.attributes('aria-controls')}`).element;
    expect(panel(0).style.display).toBe('none');
    expect(panel(1).style.display).toBe('none');

    // Opening one leaves the others as they are.
    await toggles[0]!.trigger('click');
    await toggles[1]!.trigger('click');
    expect(panel(0).style.display).toBe('');
    expect(panel(1).style.display).toBe('');
    await toggles[0]!.trigger('click');
    expect(toggles[0]!.attributes('aria-expanded')).toBe('false');
    expect(panel(0).style.display).toBe('none');
  });

  it('saves Your name, with the name made up for this browser shown until then', async () => {
    mountView();
    const settings = useSettingsStore();
    const input = byLabel('Your name');
    expect(input.element.value).toBe('');
    expect(input.attributes('placeholder')).toBe(settings.generatedName);
    expect(wrapper!.get(`#${input.attributes('aria-describedby')}`).text()).toBe(
      'Colleagues see it on the chats you save in a project.',
    );
    await input.setValue('Dana');
    expect(settings.chatAuthor.name).toBe('Dana');
  });

  it('gives every input a label', () => {
    mountView();
    for (const input of wrapper!.findAll('input')) {
      const { labels } = input.element as HTMLInputElement;
      expect(labels?.[0]?.textContent?.trim(), input.html()).toBeTruthy();
    }
  });

  describe('Appearance', () => {
    const group = () => wrapper!.get('fieldset[aria-labelledby="settings-appearance"]');
    const radio = (name: string) =>
      group()
        .findAll('label')
        .find((l) => l.text() === name)!
        .get<HTMLInputElement>('input[type="radio"]');
    const checked = () =>
      group()
        .findAll('label')
        .filter((l) => l.get('input').element.checked)
        .map((l) => l.text());

    it('offers the three themes, Light at first, and applies a choice at once', async () => {
      mountView();
      expect(wrapper!.get('#settings-appearance').text()).toBe('Appearance');
      expect(
        group()
          .findAll('label')
          .map((l) => l.text()),
      ).toEqual(['System', 'Light', 'Dark']);
      expect(
        new Set(
          group()
            .findAll('input')
            .map((i) => i.attributes('name')),
        ).size,
      ).toBe(1);
      expect(checked()).toEqual(['Light']);

      await radio('Dark').setValue();
      expect(useSettingsStore().theme).toBe('dark');
      expect(document.documentElement.dataset.theme).toBe('dark');
      expect(checked()).toEqual(['Dark']);
    });

    it('shows the saved choice, and Light after Clear saved data', async () => {
      localStorage.setItem('describe.v1.prefs', JSON.stringify({ theme: 'system' }));
      mountView();
      expect(checked()).toEqual(['System']);
      await useSavedDataStore().clearSavedData();
      await flushPromises();
      expect(checked()).toEqual(['Light']);
    });
  });

  describe('Remember keys on this computer', () => {
    const rememberBox = () => byLabel('Remember keys on this computer');

    it('is one checkbox for all keys, with the shared-computer warning', () => {
      mountView();
      expect(wrapper!.findAll('.remember input[type="checkbox"]')).toHaveLength(1);
      const help = wrapper!.get(`#${rememberBox().attributes('aria-describedby')}`);
      expect(help.text()).toContain('Leave unticked on shared computers.');
      expect(help.text()).toContain('can read or replace them');
    });

    it('moves every key to localStorage when ticked, and back when unticked', async () => {
      mountView();
      const settings = useSettingsStore();
      settings.setKey('elevenlabs', 'test-key');
      settings.setKey('claude', 'test-key-c');
      await rememberBox().setValue(true);
      expect(settings.rememberKeys).toBe(true);
      expect(localStorage.getItem('describe.v1.key.elevenlabs')).toBe('"test-key"');
      expect(localStorage.getItem('describe.v1.key.claude')).toBe('"test-key-c"');

      await rememberBox().setValue(false);
      expect(localStorage.getItem('describe.v1.key.elevenlabs')).toBeNull();
      expect(sessionStorage.getItem('describe.v1.key.claude')).toBe('"test-key-c"');
    });

    it('is ticked on mount when a key is remembered', () => {
      localStorage.setItem('describe.v1.key.gemini', '"saved-key"');
      mountView();
      expect(rememberBox().element.checked).toBe(true);
    });
  });

  describe('Forget all keys', () => {
    it('is shown only while a key is saved', async () => {
      mountView();
      expect(buttonNamed('Forget all keys')).toBeUndefined();
      useSettingsStore().setKey('gemini', 'test-key');
      await flushPromises();
      expect(buttonNamed('Forget all keys')).toBeDefined();
    });

    it('clears every key, moves focus to the first key field and announces it', async () => {
      const settings = useSettingsStore();
      settings.setKey('elevenlabs', 'test-key');
      settings.setRememberKeys(true);
      settings.setKey('claude', 'test-key');
      mountView();
      await buttonNamed('API keys')!.trigger('click');
      await buttonNamed('Forget all keys')!.trigger('click');
      await flushPromises();
      expect(settings.elevenLabsKey).toBe('');
      expect(settings.claudeKey).toBe('');
      expect(localStorage.getItem('describe.v1.key.claude')).toBeNull();
      expect(document.activeElement).toBe(byLabel('ElevenLabs API key').element);
      expect(wrapper!.get('[aria-live="polite"]').text()).toBe('Keys forgotten.');
      expect(buttonNamed('Forget all keys')).toBeUndefined();
    });
  });

  it('moves focus to the checkbox after Forget all keys while API keys is closed', async () => {
    useSettingsStore().setKey('claude', 'test-key');
    mountView();
    buttonNamed('Forget all keys')!.element.focus();
    await buttonNamed('Forget all keys')!.trigger('click');
    await flushPromises();
    expect(document.activeElement).toBe(byLabel('Remember keys on this computer').element);
  });

  describe('Clear saved data', () => {
    async function withSavedData() {
      useGlossaryStore().addFromText('Oticon');
      await useTranscriptStore().setDoc(makeDoc());
      useSettingsStore().setKey('elevenlabs', 'test-key');
    }

    const confirmDialog = () => wrapper!.get<HTMLDialogElement>('dialog');

    it('asks first, with focus on Cancel, and keeps everything on Cancel', async () => {
      await withSavedData();
      mountView();
      const trigger = buttonNamed('Clear saved data…')!;
      trigger.element.focus();
      await trigger.trigger('click');
      await flushPromises();
      expect(confirmDialog().element.open).toBe(true);
      expect(confirmDialog().text()).toContain('Clear saved data?');
      expect(confirmDialog().text()).toContain(
        "Your API keys stay, and so do the project's files.",
      );
      expect(confirmDialog().text()).not.toContain("aren't saved in its project");
      expect(document.activeElement?.textContent?.trim()).toBe('Cancel');

      await confirmDialog()
        .findAll('button')
        .find((b) => b.text() === 'Cancel')!
        .trigger('click');
      await flushPromises();
      expect(useGlossaryStore().texts).toEqual(['Oticon']);
      expect(useTranscriptStore().doc).not.toBeNull();
      expect(document.activeElement).toBe(trigger.element);
    });

    it('clears the data on confirm and announces it, keeping the keys', async () => {
      await withSavedData();
      mountView();
      await buttonNamed('Clear saved data…')!.trigger('click');
      await flushPromises();
      await confirmDialog()
        .findAll('button')
        .find((b) => b.text() === 'Clear')!
        .trigger('click');
      // Deleting the saved transcript takes a few IndexedDB ticks.
      await vi.waitFor(() =>
        expect(wrapper!.get('[aria-live="polite"]').text()).toBe('Saved data cleared.'),
      );
      expect(useGlossaryStore().terms).toEqual([]);
      expect(useTranscriptStore().doc).toBeNull();
      expect(useSettingsStore().elevenLabsKey).toBe('test-key');
    });

    it("warns when the last transcript's latest changes aren't saved in its project", async () => {
      await withSavedData();
      const transcript = useTranscriptStore();
      transcript.projectLink = {
        docId: transcript.doc!.id,
        projectId: 'project-1',
        projectName: 'Hearing at home 2026',
        fileName: 'interview.describe.json',
        stat: { size: 1, lastModified: 1 },
      };
      transcript.folderUnsaved = true;
      mountView();
      await buttonNamed('Clear saved data…')!.trigger('click');
      await flushPromises();
      expect(confirmDialog().text()).toContain(
        "Your API keys stay, and so do the project's files. " +
          "Your last transcript's latest changes aren't saved in its project.",
      );
    });

    it("warns when changes to a project's glossary aren't saved in it", async () => {
      await withSavedData();
      vi.spyOn(useProjectStore(), 'glossaryUnsaved', 'get').mockReturnValue(true);
      mountView();
      await buttonNamed('Clear saved data…')!.trigger('click');
      await flushPromises();
      expect(confirmDialog().text()).toContain(
        "Your changes to a project's glossary aren't saved in it.",
      );
    });
  });

  describe('About', () => {
    it('states where data goes, for Transcribe and Analyse, and what stays in this browser', () => {
      mountView();
      const text = wrapper!.text();
      expect(text).toContain(
        'DeScribe primarily runs in your browser but makes calls to public APIs',
      );
      expect(text.replace(/\s+/g, ' ')).toContain(
        'make use of LLMs. DeScribe is open source and was developed by dtype.',
      );
      expect(wrapper!.find('a[href="https://dtype.app"]').text()).toBe('dtype');
      expect(wrapper!.find('a[href="https://github.com/DanielBird/OpenScribe"]').text()).toBe(
        'open source',
      );
      expect(wrapper!.findAll('.band h3').map((h) => h.text())).toEqual([
        'Services and API keys',
        'What is sent',
        'What is saved',
      ]);
      expect(text).toContain(
        'Your recording and glossary are sent to the service you choose on Setup: ElevenLabs or Microsoft (your own Foundry resource).',
      );
      expect(text).toContain('The transcript text and glossary (not the audio) are sent');
      expect(text).toContain('its text and the project brief are sent');
      expect(text).toContain('your question, the brief, the summaries and the transcript passages');
      expect(text).toContain(
        'The transcripts you add to a project, and its brief, glossary, summaries and chats. Everyone who can open the folder can read them.',
      );
      expect(text.replace(/\s+/g, ' ')).toContain(
        "Your API keys (when remember keys is selected), settings and last transcript, links to your recent project folders, and a copy of the projects' transcript text are saved on this computer in your browser's storage. Any web page you open from a file on this computer can read it. For sensitive interviews, use the desktop app.",
      );
    });

    it('says where to create each key, and links to each provider’s privacy and terms pages', () => {
      mountView();
      const text = wrapper!.text();
      expect(text).toContain('The key needs Speech-to-Text access.');
      expect(text).toContain('Anthropic (Claude)Translation and analysis.');
      // The bands down to the keys have no help of their own: it's in About.
      for (const band of wrapper!.findAll('.band').slice(0, 4)) {
        expect(band.findAll('a')).toHaveLength(0);
      }

      const links = wrapper!.findAll('a');
      expect(links.map((a) => a.attributes('href'))).toEqual([
        'https://github.com/DanielBird/OpenScribe',
        'https://dtype.app',
        'https://elevenlabs.io/app/settings/api-keys',
        'https://elevenlabs.io/privacy-policy',
        'https://elevenlabs.io/terms-of-use',
        'https://console.anthropic.com',
        'https://www.anthropic.com/legal/privacy',
        'https://www.anthropic.com/legal/commercial-terms',
        'https://aistudio.google.com',
        'https://policies.google.com/privacy',
        'https://ai.google.dev/gemini-api/terms',
        'https://portal.azure.com',
        'https://privacy.microsoft.com/privacystatement',
        'https://azure.microsoft.com/support/legal/',
      ]);
      for (const a of links) {
        expect(a.attributes('target')).toBe('_blank');
        expect(a.attributes('rel')).toBe('noopener noreferrer');
      }
    });

    it('shows the version and build date', () => {
      mountView();
      expect(wrapper!.text()).toMatch(/v\d+\.\d+\.\d+ · built \d{4}-\d{2}-\d{2}/);
    });

    it('shows DeScribe’s licence and the npm packages’ notices under Licences, only once opened', async () => {
      mountView();
      expect(wrapper!.get('.licences summary').text()).toBe('Licences');
      expect(wrapper!.find('.licences pre').exists()).toBe(false);

      const text = await openLicences();
      expect(text).toMatch(/^MIT License\n\nCopyright \(c\) \d{4} /);
      expect(text).toContain('DeScribe includes the open-source software below.');
      expect(text).toContain('@anthropic-ai/sdk');
      expect(text).not.toContain('The DeScribe Windows app also includes');
    });
  });

  async function openLicences(): Promise<string> {
    const details = wrapper!.get<HTMLDetailsElement>('.licences');
    details.element.open = true;
    await details.trigger('toggle');
    return wrapper!.get('.licences pre').element.textContent ?? '';
  }

  it('Back returns to the mode Settings was opened from', async () => {
    const nav = useNavStore();
    nav.enter('project');
    nav.openSettings();
    mountView();
    await buttonNamed('Back')!.trigger('click');
    expect(nav.mode).toBe('project');
  });

  it('says nothing of the speech models or Hugging Face in the web build', () => {
    mountView();
    const text = wrapper!.text().replace(/\s+/g, ' ');
    expect(text).toContain(
      'Your recording and glossary are sent to the service you choose on Setup: ElevenLabs or Microsoft (your own Foundry resource).',
    );
    expect(text).not.toContain('temporary copy');
    expect(text).not.toMatch(/speech models|Models on this computer/i);
    expect(text).not.toContain('Hugging Face');
    // Nor of Gemma (Phase 40): no band, no credit, nothing in About's data flow.
    expect(text).not.toContain('Gemma');
  });

  it('lists Microsoft’s service in the web build too, and not Hugging Face (Phase 44)', () => {
    mountView();
    const services = wrapper!
      .findAll('.part')
      .find((part) => part.find('h3').text() === 'Services and API keys')!;
    expect(services.findAll('dt').map((dt) => dt.text())).toEqual([
      'ElevenLabs',
      'Anthropic (Claude)',
      'Google (Gemini)',
      'Microsoft (Foundry)',
    ]);
    expect(services.text()).toContain(
      "Copy the endpoint and a key from the resource's Keys and Endpoint page.",
    );
  });

  it('names Microsoft for text and recordings in the web build', () => {
    mountView();
    const text = wrapper!.text().replace(/\s+/g, ' ');
    expect(text).toContain(
      'are sent to the provider you pick: Anthropic (Claude), Google (Gemini) or Microsoft (Claude in Foundry).',
    );
    expect(text).toContain(
      'to the provider chosen for the project: Anthropic (Claude), Google (Gemini) or Microsoft (Claude in Foundry). When you ask',
    );
    expect(text).toContain('are sent to the same provider.');
    expect(text).toContain(
      'Your recording and glossary are sent to the service you choose on Setup: ElevenLabs or Microsoft (your own Foundry resource).',
    );
    expect(text).not.toContain('temporary copy');
  });

  it('says nothing of Windows Credential Manager in the web build (Phase 43)', () => {
    mountView();
    expect(wrapper!.find('.remember [role="status"]').exists()).toBe(false);
    expect(wrapper!.text()).not.toMatch(/Credential Manager|Windows/);
  });

  // Vitest exposes Vite's defines as globals, so the desktop build's texts can be checked here (D35).
  describe('in the desktop app', () => {
    beforeEach(() => {
      vi.stubGlobal('__DESKTOP__', true);
      setLocalSttBridgeForTests(fakeLocalBridge());
      const llm = fakeLlmBridge();
      llm.next = { state: 'missing', pack: TEST_LLM_PACK };
      setLocalLlmBridgeForTests(llm);
    });
    afterEach(() => {
      vi.unstubAllGlobals();
      setLocalSttBridgeForTests(null);
      setLocalLlmBridgeForTests(null);
    });

    it('adds Microsoft Foundry, the speech models and Gemma after the keys', () => {
      mountView();
      expect(wrapper!.findAll('.band > h2').map((h) => h.text())).toEqual([
        'Appearance',
        'Key storage',
        'Saved data',
        'API keys',
        'Microsoft Foundry',
        'Transcribe on this computer',
        'Analyse on this computer',
        'Chats',
        'About',
      ]);
    });

    it('says the app runs on this computer and keeps its data in its own storage', () => {
      mountView();
      const text = wrapper!.text();
      expect(text).toContain('DeScribe runs on this computer and calls APIs to use LLMs.');
      expect(text.replace(/\s+/g, ' ')).toContain(
        'to use LLMs. DeScribe is open source and was developed by dtype.',
      );
      expect(wrapper!.find('a[href="https://dtype.app"]').text()).toBe('dtype');
      expect(wrapper!.find('a[href="https://github.com/DanielBird/OpenScribe"]').text()).toBe(
        'open source',
      );
      expect(text).toContain('On this computer');
      expect(text.replace(/\s+/g, ' ')).toContain(
        "Your settings and last transcript, links to your recent project folders, and a copy of the projects' transcript text are saved in DeScribe's own storage. Remembered API keys are in Windows Credential Manager, or unencrypted in that storage if your organisation blocks it.",
      );
      expect(text).not.toContain('browser');
    });

    describe('what it says about the saved keys (Phase 43)', () => {
      const FORGET = 'Forget all keys';
      const notice = () => wrapper!.get('.remember [role="status"]');
      // The view's own: the desktop bands have such regions too.
      const announced = () => wrapper!.get('.view > [aria-live="polite"]').text();
      const describedBy = () =>
        byLabel('Remember keys on this computer').attributes('aria-describedby')!.split(' ');
      const settle = async () => {
        await new Promise((resolve) => setTimeout(resolve, 0));
        await flushPromises();
      };

      beforeEach(() => {
        vi.spyOn(console, 'warn').mockImplementation(() => {});
      });
      afterEach(() => {
        resetKeysForTests();
        vi.restoreAllMocks();
      });

      /** Settings in an app that starts on `bridge`. */
      async function opened(bridge = fakeKeyBridge()) {
        resetKeysForTests(bridge);
        await openKeys();
        mountView();
        await settle();
      }

      it('nothing when all is well, in a status that is there from the start', async () => {
        await opened(fakeKeyBridge({ claude: 'test-key' }));
        expect(notice().text()).toBe('');
        expect(describedBy()).toHaveLength(1);
      });

      it('a key couldn’t be saved', async () => {
        const bridge = fakeKeyBridge();
        bridge.fails('write', 'claude');
        await opened(bridge);
        await byLabel('Remember keys on this computer').setValue(true);
        await byLabel('Claude (Anthropic) API key').setValue('test-key');
        await settle();
        expect(notice().text()).toBe(
          "Windows couldn't save your keys. DeScribe keeps them until you close it.",
        );
        expect(notice().classes()).toContain('failed');
      });

      it('a key couldn’t be deleted', async () => {
        const bridge = fakeKeyBridge({ claude: 'test-key' });
        bridge.fails('delete', 'claude');
        await opened(bridge);
        await byLabel('Claude (Anthropic) API key').setValue('');
        await settle();
        expect(notice().text()).toBe(
          "Windows couldn't delete a saved key (Claude), so it may come back. Delete it in Credential Manager.",
        );

        // The user deletes it there and comes back.
        bridge.works();
        bridge.entries.delete('claude');
        window.dispatchEvent(new Event('focus'));
        await settle();
        expect(notice().text()).toBe('');
        expect(buttonNamed(FORGET)).toBeUndefined();

        wrapper!.unmount();
        wrapper = null;
        const calls = bridge.calls.length;
        window.dispatchEvent(new Event('focus'));
        expect(bridge.calls).toHaveLength(calls);
      });

      it('keys from before a block: still there, or to be entered again', async () => {
        const bridge = fakeKeyBridge({ claude: 'test-key' });
        bridge.blocked = 'load';
        await opened(bridge);
        expect(notice().text()).toContain('so keys you enter now are remembered unencrypted');
        wrapper!.unmount();
        setActivePinia(createPinia());
        bridge.fails('read', 'claude', 1312);
        await opened(bridge);
        expect(notice().text()).toContain(
          "Windows can't open keys you saved before: enter them again.",
        );
        expect(notice().classes()).not.toContain('failed');
      });

      it('an old key couldn’t be moved', async () => {
        localStorage.setItem('describe.v1.key.claude', '"test-key"');
        const bridge = fakeKeyBridge();
        bridge.fails('write', 'claude');
        await opened(bridge);
        expect(notice().text()).toBe(
          "Windows couldn't protect your saved keys. DeScribe will try again when it next starts.",
        );
        expect(byLabel('Claude (Anthropic) API key').element.value).toBe('test-key');
      });

      it('Credential Manager is blocked: it describes the checkbox, ticked or not', async () => {
        const bridge = fakeKeyBridge();
        bridge.blocked = 'load';
        await opened(bridge);
        for (const ticked of [false, true]) {
          await byLabel('Remember keys on this computer').setValue(ticked);
          await settle();
          expect(notice().text()).toBe(
            "Your organisation blocks Windows Credential Manager, so remembered keys are stored unencrypted in DeScribe's local storage on this computer.",
          );
          expect(notice().classes()).not.toContain('failed');
          expect(describedBy()).toContain(notice().attributes('id'));
        }
      });

      it('a key couldn’t be read, and Forget all keys deletes it', async () => {
        const bridge = fakeKeyBridge({ foundry: 'test-key' });
        bridge.fails('read', 'foundry');
        await opened(bridge);
        expect(notice().text()).toBe(
          "Windows couldn't open your saved keys. Restart DeScribe, or enter them again.",
        );
        // It was there when Settings opened, so it may not have been announced.
        expect(describedBy()).toContain(notice().attributes('id'));

        await buttonNamed('API keys')!.trigger('click');
        const release = bridge.hold();
        buttonNamed(FORGET)!.element.focus();
        await buttonNamed(FORGET)!.trigger('click');
        await settle();
        // Windows hasn't answered, so the key isn't gone yet.
        expect(announced()).toBe('');
        expect(document.activeElement).toBe(buttonNamed(FORGET)!.element);

        release();
        await settle();
        expect(bridge.entries.size).toBe(0);
        expect(announced()).toBe('Keys forgotten.');
        expect(notice().text()).toBe('');
        expect(buttonNamed(FORGET)).toBeUndefined();
        expect(document.activeElement).toBe(byLabel('ElevenLabs API key').element);
      });

      it('doesn’t say that keys are forgotten while one can’t be deleted', async () => {
        const bridge = fakeKeyBridge({ foundry: 'test-key' });
        bridge.fails('read', 'foundry');
        bridge.fails('delete', 'foundry');
        await opened(bridge);
        for (let tries = 0; tries < 2; tries++) {
          await buttonNamed(FORGET)!.trigger('click');
          await settle();
          expect(notice().text()).toContain("couldn't delete a saved key (Microsoft Foundry)");
          // The second time the line doesn't change, so it doesn't announce itself.
          expect(announced()).toBe(tries === 0 ? '' : notice().text());
        }
        // Nor when the user has entered a new key since, and clears it.
        bridge.works();
        await byLabel('Claude (Anthropic) API key').setValue('test-key');
        await settle();
        await byLabel('Claude (Anthropic) API key').setValue('');
        await settle();
        expect(announced()).not.toBe('Keys forgotten.');
        await buttonNamed(FORGET)!.trigger('click');
        await settle();
        expect(announced()).toBe('Keys forgotten.');
        expect(buttonNamed(FORGET)).toBeUndefined();
      });
    });

    // The whole way, as a user goes it: nothing here sets the store, or ticks a box without saying so.
    describe('a Foundry set up in Settings, after the app closes and starts again (Phase 43)', () => {
      const WORKS = { ok: true, message: 'It works.' };
      const REMEMBER = 'Remember keys on this computer';
      const deployment = (name: string) =>
        wrapper!
          .findAll('label')
          .find((l) => l.text() === name)!
          .get<HTMLInputElement>('input');
      const settle = async () => {
        await new Promise((resolve) => setTimeout(resolve, 0));
        await flushPromises();
      };

      beforeEach(() => {
        mocks.verifyFoundry.mockReset().mockResolvedValue({
          speech: WORKS,
          claude: [
            { model: DEFAULT_FOUNDRY.id, result: WORKS },
            { model: STRONG_FOUNDRY.id, result: WORKS },
          ],
        });
      });
      afterEach(() => resetKeysForTests());

      /** The app starts on `bridge`, and the user opens Settings. */
      async function started(bridge: ReturnType<typeof fakeKeyBridge>) {
        resetKeysForTests(bridge);
        await openKeys();
        setActivePinia(createPinia());
        mountView();
        await settle();
      }

      /** Rust's memory and the page go. Credential Manager and localStorage stay. */
      async function restarted(bridge: ReturnType<typeof fakeKeyBridge>) {
        wrapper!.unmount();
        bridge.restart();
        sessionStorage.clear();
        await started(bridge);
      }

      async function setUpAndVerify() {
        await byLabel('Endpoint').setValue('https://contoso.cognitiveservices.azure.com/');
        await byLabel('API key').setValue('test-key-f');
        await deployment(DEFAULT_FOUNDRY.label).setValue(true);
        await deployment(STRONG_FOUNDRY.label).setValue(true);
        await buttonNamed('Verify')!.trigger('click');
        await settle();
        const checks = wrapper!.findAll('[data-testid="foundry-check"]').map((c) => c.text());
        expect(checks).toEqual([
          '✓ Transcription: It works.',
          `✓ ${DEFAULT_FOUNDRY.label}: It works.`,
          `✓ ${STRONG_FOUNDRY.label}: It works.`,
        ]);
        expect(useSettingsStore().foundry).not.toBeNull();
      }

      /** What is left of it on the page. */
      const left = () => ({
        endpoint: byLabel('Endpoint').element.value,
        deployments: [
          deployment(DEFAULT_FOUNDRY.label).element.checked,
          deployment(STRONG_FOUNDRY.label).element.checked,
        ],
        key: byLabel('API key').element.value,
        ready: useSettingsStore().foundry !== null,
      });

      it('keeps all of it, without the user ticking Remember keys', async () => {
        const bridge = fakeKeyBridge();
        await started(bridge);
        expect(byLabel(REMEMBER).element.checked).toBe(true);
        await setUpAndVerify();
        expect(bridge.calls).toEqual(['load', 'save foundry test-key-f ticked']);
        expect(Object.fromEntries(bridge.entries)).toEqual({ foundry: 'test-key-f' });

        await restarted(bridge);
        expect(left()).toEqual({
          endpoint: 'contoso',
          deployments: [true, true],
          key: 'test-key-f',
          ready: true,
        });
      });

      it('loses only the key if the user unticked the box', async () => {
        const bridge = fakeKeyBridge();
        await started(bridge);
        await byLabel(REMEMBER).setValue(false);
        await setUpAndVerify();
        expect(bridge.calls).toEqual(['load', 'save foundry test-key-f unticked']);
        expect(bridge.entries.size).toBe(0);

        await restarted(bridge);
        expect(byLabel(REMEMBER).element.checked).toBe(false);
        expect(left()).toEqual({
          endpoint: 'contoso',
          deployments: [true, true],
          key: '',
          ready: false,
        });
      });

      it('keeps the key if the box is ticked only after Verify', async () => {
        const bridge = fakeKeyBridge();
        await started(bridge);
        await byLabel(REMEMBER).setValue(false);
        await setUpAndVerify();
        await byLabel(REMEMBER).setValue(true);
        await settle();
        expect(Object.fromEntries(bridge.entries)).toEqual({ foundry: 'test-key-f' });

        await restarted(bridge);
        expect(left()).toMatchObject({ key: 'test-key-f', ready: true });
      });
    });

    it('says where the recording goes with each engine, and credits the speech models (Phase 36)', () => {
      mountView();
      const text = wrapper!.text().replace(/\s+/g, ' ');
      expect(text).toContain(
        'Your recording and glossary are sent to the service you choose on Setup: ElevenLabs or Microsoft (your own Foundry resource). ' +
          'For Microsoft, DeScribe makes a temporary copy of the audio on this computer and deletes it when the transcription ends.',
      );
      expect(text).toContain(
        "With This computer, the recording is transcribed on this device and isn't sent anywhere.",
      );
      expect(text).toContain('NVIDIA Parakeet TDT 0.6B v3 (CC BY 4.0), © NVIDIA Corporation');
      expect(text).toContain('NVIDIA Nemotron 3 Diarization (OpenMDW 1.1), © NVIDIA Corporation');
      expect(text).toContain('DeScribe is not affiliated with or endorsed by NVIDIA or Google.');
      const href = (name: string) =>
        wrapper!
          .findAll('a')
          .find((a) => a.text() === name)
          ?.attributes('href');
      expect(href('NVIDIA Parakeet TDT 0.6B v3')).toBe(
        'https://huggingface.co/nvidia/parakeet-tdt-0.6b-v3',
      );
      expect(href('OpenMDW 1.1')).toBe('https://openmdw.ai/license/1-1/');
      expect(text).toContain(
        'Hugging FaceThe speech models and Gemma, downloaded only when you click Download. DeScribe sends nothing about you or your recordings.Privacy · Terms',
      );
    });

    it('says that Claude in Foundry sends text to Microsoft, and who runs it (Phase 42)', () => {
      mountView();
      const text = wrapper!.text().replace(/\s+/g, ' ');
      expect(text).toContain(
        'to the provider chosen for the project: Anthropic (Claude), Google (Gemini) or Microsoft (Claude in Foundry). When you ask',
      );
      expect(text).toContain('through your own Microsoft Foundry resource.');
      expect(text).toContain(
        'Claude in Foundry is a service that Anthropic operates under its own data terms.',
      );
    });

    it('says where the Foundry key is, that the audio is copied for it, and links to Microsoft’s pages (Phase 42)', () => {
      mountView();
      const text = wrapper!.text().replace(/\s+/g, ' ');
      expect(text).toContain(
        "Copy the endpoint and a key from the resource's Keys and Endpoint page.",
      );
      expect(text).toContain(
        'For Microsoft, DeScribe makes a temporary copy of the audio on this computer and deletes it when the transcription ends.',
      );
      expect(text).toContain('Azure portal · Privacy · Terms');

      const links = wrapper!.findAll('a');
      const hrefs = links.map((a) => a.attributes('href'));
      expect(hrefs).toContain('https://portal.azure.com');
      expect(hrefs).toContain('https://privacy.microsoft.com/privacystatement');
      expect(hrefs).toContain('https://azure.microsoft.com/support/legal/');
      for (const a of links) {
        expect(a.attributes('target')).toBe('_blank');
        expect(a.attributes('rel')).toBe('noopener noreferrer');
      }
    });

    it('says the text stays here with Gemma, and credits it (Phase 40)', () => {
      mountView();
      const text = wrapper!.text().replace(/\s+/g, ' ');
      expect(text).toContain(
        "With This computer, Gemma translates the text on this device and it isn't sent anywhere.",
      );
      expect(text).toContain(
        "With Gemma (this computer) as the project's model, nothing is sent: it all happens here.",
      );
      expect(text).toContain(
        'Google Gemma 4 26B A4B (instruction-tuned, QAT Q4_0) (Apache 2.0), © Google LLC',
      );
    });

    it('drops the warning about web pages opened from files, which only applies to the HTML file', () => {
      mountView();
      const help = wrapper!.get(
        `#${byLabel('Remember keys on this computer').attributes('aria-describedby')}`,
      );
      expect(help.text()).toBe('Untick on shared computers.'); // it comes ticked (D67)
    });

    it('asks to clear the saved data from this app', async () => {
      mountView();
      await buttonNamed('Clear saved data…')!.trigger('click');
      await flushPromises();
      expect(wrapper!.get('dialog[open]').text()).toContain(
        'the link to your project from this app.',
      );
    });

    it('adds the Rust crates’ notices to the licences', async () => {
      mountView();
      const text = await openLicences();
      expect(text).toContain('DeScribe includes the open-source software below.');
      expect(text).toContain('The DeScribe Windows app also includes');
      expect(text).toContain('Microsoft Edge WebView2 SDK loader');
      expect(text).toContain('Speech models');
      expect(text).toContain('OpenMDW License Agreement, version 1.1');
      expect(text).toContain(
        'DeScribe is not affiliated with, sponsored by or endorsed by NVIDIA.',
      );
    });
  });
});
