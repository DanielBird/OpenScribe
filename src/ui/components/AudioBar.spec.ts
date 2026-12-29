import { flushPromises, mount, type VueWrapper } from '@vue/test-utils';
import { createPinia, setActivePinia } from 'pinia';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { PLAYBACK_MESSAGES, usePlaybackStore } from '../../stores/playback';
import { useSettingsStore } from '../../stores/settings';
import { useTranscriptStore } from '../../stores/transcript';
import { makeDoc, makeJoinedDoc, TEST_SOURCE } from '../../testing/transcriptDoc';
import AudioBar from './AudioBar.vue';
import FileDrop from './FileDrop.vue';

vi.mock('../../storage/idb', () => ({
  saveLastTranscript: vi.fn(() => Promise.resolve(true)),
  loadLastTranscript: vi.fn(() => Promise.resolve(null)),
}));

const SOURCE_FILE = () =>
  new File([new Uint8Array(TEST_SOURCE.fileSize)], TEST_SOURCE.fileName, { type: 'audio/mpeg' });
const OTHER_FILE = () => new File(['x'], 'other.wav', { type: 'audio/wav' });

describe('AudioBar', () => {
  let wrapper: VueWrapper | null = null;

  beforeEach(async () => {
    localStorage.clear();
    setActivePinia(createPinia());
    vi.spyOn(URL, 'createObjectURL').mockReturnValue('blob:audio');
    vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => undefined);
    vi.spyOn(HTMLMediaElement.prototype, 'play').mockResolvedValue(undefined);
    await useTranscriptStore().setDoc(makeDoc());
  });

  afterEach(() => {
    wrapper?.unmount();
    wrapper = null;
    usePlaybackStore().$dispose();
    useTranscriptStore().$dispose();
    vi.restoreAllMocks();
    document.body.innerHTML = '';
  });

  const mountBar = () => {
    wrapper = mount(AudioBar, { attachTo: document.body });
    return wrapper;
  };
  const button = (name: string) => wrapper!.findAll('button').find((b) => b.text() === name);
  const pick = async (file: File, index = 0) => {
    wrapper!.findAllComponents(FileDrop)[index]!.vm.$emit('select', [file]);
    await flushPromises();
  };
  const dialog = () => wrapper!.get('dialog');

  /** The bar with the run's recording attached. */
  async function withAudio() {
    usePlaybackStore().attachFromRun([SOURCE_FILE()]);
    mountBar();
    await flushPromises();
    return wrapper!.get<HTMLAudioElement>('audio');
  }

  describe('without audio', () => {
    it('offers to attach the recording', () => {
      mountBar();
      expect(wrapper!.get('section').attributes('aria-label')).toBe('Playback');
      expect(wrapper!.get('.prompt').text()).toBe('Attach the recording to listen along.');
      expect(button('Choose file…')).toBeDefined();
      expect(wrapper!.find('audio').exists()).toBe(false);
    });

    it("attaches the transcript's recording without asking", async () => {
      mountBar();
      await pick(SOURCE_FILE());
      expect(dialog().attributes('open')).toBeUndefined();
      expect(usePlaybackStore().sourceMatch).toBe('matched');
      expect(wrapper!.get('audio').attributes('src')).toBe('blob:audio');
      expect(wrapper!.find('.hint').exists()).toBe(false);
    });

    it('asks before attaching another file, and says so once attached', async () => {
      mountBar();
      await pick(OTHER_FILE());
      expect(dialog().attributes('open')).toBeDefined();
      expect(dialog().get('h2').text()).toBe('Use this recording?');
      expect(dialog().get('p').text()).toBe(
        `It doesn't match the transcript's recording ("${TEST_SOURCE.fileName}").`,
      );
      await dialog()
        .findAll('button')
        .find((b) => b.text() === 'Use it')!
        .trigger('click');
      await flushPromises();
      expect(usePlaybackStore().sourceMatch).toBe('mismatch');
      expect(wrapper!.get('.hint').text()).toBe("Not the transcript's recording.");
      expect(button('Choose another file…')).toBeDefined();
    });

    it('attaches nothing when the user cancels', async () => {
      mountBar();
      await pick(OTHER_FILE());
      await dialog()
        .findAll('button')
        .find((b) => b.text() === 'Cancel')!
        .trigger('click');
      await flushPromises();
      expect(usePlaybackStore().audioUrl).toBeNull();
      expect(wrapper!.find('audio').exists()).toBe(false);
    });
  });

  describe('with audio', () => {
    it('shows the native player, registered with the store', async () => {
      const audio = await withAudio();
      expect(audio.attributes('controls')).toBeDefined();
      expect(audio.attributes('preload')).toBe('metadata');
      usePlaybackStore().seekTo(6);
      expect(audio.element.currentTime).toBe(6);
      expect(HTMLMediaElement.prototype.play).toHaveBeenCalledOnce();
    });

    it("names the speaker of the turn being played, with the speaker's colour", async () => {
      await withAudio();
      expect(wrapper!.find('.speaker').exists()).toBe(false);
      const turns = makeDoc().turns;
      usePlaybackStore().seekTo(turns[1]!.start);
      await flushPromises();
      expect(wrapper!.get('.speaker').text()).toBe('Speaker 2');
      expect(wrapper!.get('.speaker').attributes('style')).toContain(
        '--speaker-color: var(--speaker-2)',
      );
    });

    it('keeps the colour of a speaker who has moved up the list in a merge (D72)', async () => {
      await withAudio();
      const store = useTranscriptStore();
      const speakers = store.doc!.speakers.map((s, i) => (i === 1 ? { ...s, number: 3 } : s));
      await store.setDoc({ ...store.doc!, speakers });
      usePlaybackStore().seekTo(store.doc!.turns[1]!.start);
      await flushPromises();
      expect(wrapper!.get('.speaker').attributes('style')).toContain('var(--speaker-3)');
    });

    it('offers no replacement for a matching recording', async () => {
      await withAudio();
      expect(button('Choose another file…')).toBeUndefined();
    });

    it('explains a format the browser cannot play, and offers another file', async () => {
      const audio = await withAudio();
      Object.defineProperty(audio.element, 'error', { value: { code: 4 } });
      audio.element.dispatchEvent(new Event('error'));
      await flushPromises();
      expect(wrapper!.get('[role="alert"]').text()).toBe(PLAYBACK_MESSAGES.unplayable);
      expect(button('Choose another file…')).toBeDefined();
    });

    it('saves the Follow playback choice', async () => {
      await withAudio();
      const box = wrapper!.get<HTMLInputElement>('.follow input[type="checkbox"]');
      expect(box.element.checked).toBe(true);
      await box.setValue(false);
      expect(useSettingsStore().followPlayback).toBe(false);
    });

    it('shows the play/pause shortcut', async () => {
      await withAudio();
      expect(wrapper!.find('details').exists()).toBe(false);
      expect(wrapper!.get('.shortcut').text()).toBe('Space: play or pause');
    });

    it('unregisters the element when it unmounts', async () => {
      const audio = (await withAudio()).element;
      const register = vi.spyOn(usePlaybackStore(), 'registerAudioElement');
      wrapper!.unmount();
      wrapper = null;
      expect(register).toHaveBeenLastCalledWith(null);
      audio.currentTime = 9;
      audio.dispatchEvent(new Event('timeupdate'));
      expect(usePlaybackStore().currentTime).toBe(0);
    });
  });

  describe('with several recordings (D92)', () => {
    const joined = makeJoinedDoc();
    const [part1, part2] = joined.source.files!;
    const fileOf = ({ fileName, fileSize, lastModified } = part1!) =>
      new File([new Uint8Array(fileSize)], fileName, { type: 'audio/mpeg', lastModified });
    const STRANGER = new File(['x'], 'notes.mp3');

    beforeEach(async () => {
      await useTranscriptStore().setDoc(joined);
      mountBar();
    });

    const choose = async (...files: File[]) => {
      wrapper!.getComponent(FileDrop).vm.$emit('select', files);
      await flushPromises();
    };
    const menu = () => wrapper!.get<HTMLSelectElement>('select');
    const options = () =>
      menu()
        .findAll('option')
        .map((o) => [o.text(), o.attributes('disabled') === undefined]);
    const alert = () => wrapper!.find('[role="alert"]');

    it('attaches them one by one, in any order, and says how many', async () => {
      expect(wrapper!.get('.prompt').text()).toBe('Attach the recordings to listen along.');
      expect(wrapper!.getComponent(FileDrop).props('multiple')).toBe(true);
      const chooseButton = button('Choose files…')!.element;
      chooseButton.focus();

      await choose(fileOf(part2));
      expect(wrapper!.get('.prompt').text()).toBe('1 of 2 attached.');
      expect(wrapper!.get('[role="status"]').text()).toBe('1 of 2 attached');
      expect(document.activeElement).toBe(chooseButton);
      expect(options()).toEqual([
        ['1 · part1.mp3 (not attached)', false],
        ['2 · part2.mp3', true],
      ]);
      expect(menu().element.value).toBe('1');

      await choose(fileOf(part1));
      expect(wrapper!.find('.prompt').exists()).toBe(false);
      expect(wrapper!.get('[role="status"]').text()).toBe('2 of 2 attached');
      expect(document.activeElement).toBe(wrapper!.get('audio').element);
      expect(menu().element.value).toBe('0');
      expect(alert().exists()).toBe(false);
    });

    it('names the files that are not part of it, until the next choice', async () => {
      await choose(STRANGER, fileOf(part1));
      expect(alert().text()).toBe("notes.mp3 isn't part of this transcript.");
      expect(wrapper!.get('.prompt').text()).toBe('1 of 2 attached.');
      await choose(STRANGER, new File(['x'], 'other.mp3'));
      expect(alert().text()).toBe("notes.mp3 and other.mp3 aren't part of this transcript.");
      await choose(fileOf(part1));
      expect(alert().text()).toBe('Already attached.');
      await choose(fileOf(part2));
      expect(alert().exists()).toBe(false);
    });

    it('forgets what it said when another transcript comes', async () => {
      await choose(STRANGER);
      await useTranscriptStore().setDoc({ ...joined, id: 'another-doc' });
      await flushPromises();
      expect(alert().exists()).toBe(false);
    });

    it("shows the session's time, and goes to the file chosen in the menu", async () => {
      await choose(fileOf(part1), fileOf(part2));
      expect(wrapper!.get('.session-time').text()).toBe('Session time: 00:00:00 of 00:00:33');
      await menu().setValue('1');
      expect(usePlaybackStore().fileIndex).toBe(1);
      expect(wrapper!.get('.session-time').text()).toBe('Session time: 00:00:16 of 00:00:33');
      expect(HTMLMediaElement.prototype.play).not.toHaveBeenCalled();
    });

    it('offers to replace a file that cannot be played, after asking', async () => {
      await choose(fileOf(part1), fileOf(part2));
      await menu().setValue('1');
      const audio = wrapper!.get('audio').element;
      Object.defineProperty(audio, 'error', { value: { code: 4 } });
      audio.dispatchEvent(new Event('error'));
      await flushPromises();
      expect(alert().text()).toBe(PLAYBACK_MESSAGES.unplayable);
      await choose(new File(['x'], 'part2.wav'));
      expect(dialog().get('p').text()).toContain('("part2.mp3")');
      await dialog()
        .findAll('button')
        .find((b) => b.text() === 'Use it')!
        .trigger('click');
      await flushPromises();
      expect(alert().exists()).toBe(false);
      expect([...usePlaybackStore().playableFiles]).toEqual([0, 1]);
      expect(wrapper!.get('.hint').text()).toBe("Not the transcript's recording.");
    });

    describe('with both pickers on screen', () => {
      const three = {
        ...joined,
        source: {
          ...joined.source,
          files: [...joined.source.files!, { ...part2!, fileName: 'part3.mp3', start: 40 }],
        },
      };
      /** Drops files on the picker with this button. More than it takes, so it says why it took none. */
      const refuse = async (name: string, count: number) => {
        const picker = wrapper!
          .findAllComponents(FileDrop)
          .find((drop) => drop.props('chooseLabel') === name)!;
        const files = Array.from({ length: count }, (_, i) => new File(['x'], `${i}.mp3`));
        await picker
          .get('[data-testid="drop-zone"]')
          .trigger('drop', { dataTransfer: { files, types: ['Files'] } });
      };
      const alerts = () => wrapper!.findAll('.options [role="alert"]').map((a) => a.text());
      const REPLACE = 'Choose another file…';
      const SEVERAL = 'Choose files…';

      beforeEach(async () => {
        await useTranscriptStore().setDoc(three);
        await flushPromises();
        // A file in the player that isn't the transcript's, one that is, and one not attached.
        await choose(fileOf(part1), fileOf(part2));
        await usePlaybackStore().attachManual(OTHER_FILE(), () => Promise.resolve(true));
        await flushPromises();
        await refuse(REPLACE, 2);
        await refuse(SEVERAL, 21);
        expect(alerts()).toEqual(['Choose one file.', 'Choose up to 20 files.']);
      });

      it('drops what both said once either has attached a file', async () => {
        wrapper!.getComponent(FileDrop).vm.$emit('select', [new File(['x'], 'another.wav')]);
        await flushPromises();
        expect(alerts(), 'until the user has said yes').toHaveLength(2);
        await dialog()
          .findAll('button')
          .find((b) => b.text() === 'Use it')!
          .trigger('click');
        await flushPromises();
        expect(button(REPLACE)).toBeDefined();
        expect(alerts()).toEqual([]);
      });

      it('drops what the picker for one file said when another is in the player', async () => {
        usePlaybackStore().openFile(1);
        await usePlaybackStore().attachManual(OTHER_FILE(), () => Promise.resolve(true));
        await flushPromises();
        await refuse(REPLACE, 2);
        expect(alerts()).toHaveLength(2);
        await menu().setValue('0');
        expect(button(REPLACE)).toBeDefined();
        expect(alerts()).toEqual(['Choose up to 20 files.']);
      });

      it('drops what both said when another transcript comes', async () => {
        await useTranscriptStore().setDoc({ ...three, id: 'another-doc' });
        await flushPromises();
        expect(button(SEVERAL)).toBeDefined();
        expect(alerts()).toEqual([]);
      });
    });
  });

  describe('keyboard', () => {
    const press = (
      key: string,
      target: EventTarget = document.body,
      init: KeyboardEventInit = {},
    ) => {
      const event = new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true, ...init });
      target.dispatchEvent(event);
      return event;
    };

    it.each([' ', 'k', 'K'])('"%s" plays and pauses', async (key) => {
      await withAudio();
      const toggle = vi.spyOn(usePlaybackStore(), 'togglePlay');
      const event = press(key);
      expect(toggle).toHaveBeenCalledOnce();
      expect(event.defaultPrevented).toBe(true);
    });

    it.each([
      ['an input', 'input'],
      ['a button', 'button'],
      ['a summary', 'summary'],
      ['a textarea', 'textarea'],
    ])('keeps its usual meaning in %s', async (_, tag) => {
      await withAudio();
      const toggle = vi.spyOn(usePlaybackStore(), 'togglePlay');
      const el = document.createElement(tag);
      document.body.append(el);
      expect(press(' ', el).defaultPrevented).toBe(false);
      expect(press('k', el).defaultPrevented).toBe(false);
      expect(toggle).not.toHaveBeenCalled();
    });

    it('ignores modifier combinations and held keys', async () => {
      await withAudio();
      const toggle = vi.spyOn(usePlaybackStore(), 'togglePlay');
      press('k', document.body, { ctrlKey: true });
      press('k', document.body, { altKey: true });
      press(' ', document.body, { repeat: true });
      expect(toggle).not.toHaveBeenCalled();
    });

    it('does nothing while a dialog is open', async () => {
      await withAudio();
      const toggle = vi.spyOn(usePlaybackStore(), 'togglePlay');
      const open = document.createElement('dialog');
      open.setAttribute('open', '');
      document.body.append(open);
      press(' ');
      expect(toggle).not.toHaveBeenCalled();
    });

    it('does nothing without playable audio', async () => {
      mountBar();
      const toggle = vi.spyOn(usePlaybackStore(), 'togglePlay');
      expect(press(' ').defaultPrevented).toBe(false);
      expect(toggle).not.toHaveBeenCalled();
    });

    it('stops listening once unmounted', async () => {
      await withAudio();
      const toggle = vi.spyOn(usePlaybackStore(), 'togglePlay');
      wrapper!.unmount();
      wrapper = null;
      press(' ');
      expect(toggle).not.toHaveBeenCalled();
    });
  });
});
