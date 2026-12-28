import { flushPromises, mount, type VueWrapper } from '@vue/test-utils';
import { createPinia, setActivePinia } from 'pinia';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { TranscriptDoc } from '../../domain/transcript';
import { PLAYBACK_MESSAGES, usePlaybackStore } from '../../stores/playback';
import { useTranscriptStore } from '../../stores/transcript';
import { makeJoinedDoc } from '../../testing/transcriptDoc';
import MatchSpeakersDialog from './MatchSpeakersDialog.vue';

vi.mock('../../storage/idb', () => ({
  saveLastTranscript: vi.fn(() => Promise.resolve(true)),
  loadLastTranscript: vi.fn(() => Promise.resolve(null)),
}));

const labelled = (doc: TranscriptDoc, ...labels: string[]): TranscriptDoc => ({
  ...doc,
  speakers: doc.speakers.map((s, i) => ({ ...s, label: labels[i] ?? s.label })),
});

describe('MatchSpeakersDialog', () => {
  let wrapper: VueWrapper | null = null;

  beforeEach(() => {
    localStorage.clear();
    setActivePinia(createPinia());
  });
  afterEach(() => {
    wrapper?.unmount();
    wrapper = null;
    usePlaybackStore().$dispose();
    useTranscriptStore().$dispose();
    vi.restoreAllMocks();
    document.body.innerHTML = '';
  });

  async function open(doc = makeJoinedDoc(), english?: Record<string, string>) {
    await useTranscriptStore().setDoc(doc);
    wrapper = mount(MatchSpeakersDialog, { props: { doc, english }, attachTo: document.body });
    await flushPromises();
  }

  const selects = () => wrapper!.findAll('select');
  const names = () => selects().map((s) => s.attributes('aria-label'));
  const options = (n: number) =>
    selects()
      [n]!.findAll('option')
      .map((o) => o.text());
  const shown = () =>
    selects().map((s) => (s.element as HTMLSelectElement).selectedOptions[0]?.textContent?.trim());
  const hearButtons = () => wrapper!.findAll('button.hear');
  const submitted = async () => {
    await wrapper!.get('form').trigger('submit');
    return Object.fromEntries(wrapper!.emitted<[ReadonlyMap<string, string>]>('done')![0]![0]);
  };

  it('shows the speakers under their files, and asks about those after the first', async () => {
    await open();
    expect(wrapper!.emitted('opened')).toHaveLength(1);
    expect(document.activeElement).toBe(wrapper!.get('h2').element);
    expect(wrapper!.findAll('h3').map((h) => h.text())).toEqual(['part1.mp3', 'part2.mp3']);
    expect(wrapper!.findAll('.name').map((n) => n.text())).toEqual([
      'Speaker 1',
      'Speaker 2',
      'Speaker 3',
      'Speaker 4',
    ]);
    expect(names()).toEqual(['Who is Speaker 3?', 'Who is Speaker 4?']);
    expect(options(0)).toEqual(['Someone new', 'Speaker 1', 'Speaker 2']);
    expect(options(1)).toEqual(['Someone new', 'Speaker 1', 'Speaker 2', 'Speaker 3']);
    const described = selects()[0]!.attributes('aria-describedby')!;
    expect(wrapper!.get(`[id="${described}"]`).text()).not.toBe('');
  });

  it('takes a matched speaker out of the later menus, and says which answers changed with it', async () => {
    await open();
    await selects()[1]!.setValue('f2-speaker_0'); // Speaker 4 is Speaker 3
    expect(wrapper!.get('[role="status"]').text()).toBe('');
    await selects()[0]!.setValue('f1-speaker_1'); // who is Speaker 2
    expect(options(1)).toEqual(['Someone new', 'Speaker 1', 'Speaker 2']);
    expect(shown()).toEqual(['Speaker 2', 'Speaker 2']);
    expect(wrapper!.get('[role="status"]').text()).toBe('Speaker 4: Speaker 2');

    await selects()[0]!.setValue('');
    expect(shown()).toEqual(['Someone new', 'Speaker 3']);
    expect(await submitted()).toEqual({ 'f2-speaker_1': 'f2-speaker_0' });
  });

  it('hands over nothing when nobody was matched, and Skip and Escape only close it', async () => {
    await open();
    expect(await submitted()).toEqual({});
    await wrapper!
      .findAll('button')
      .find((b) => b.text() === 'Skip')!
      .trigger('click');
    await wrapper!.get('dialog').trigger('cancel');
    expect(wrapper!.emitted('skip')).toHaveLength(2);
    expect(wrapper!.emitted('done')).toHaveLength(1);
  });

  it('tells speakers of the same name apart', async () => {
    await open(labelled(makeJoinedDoc(), 'Anna', 'Anna', 'Ben'));
    expect(options(0)).toEqual(['Someone new', 'Anna (Speaker 1)', 'Anna (Speaker 2)']);
    expect(names()[0]).toBe('Who is Ben?');
  });

  it('shows the English lines, and the original of a turn without', async () => {
    const doc = makeJoinedDoc();
    await open(doc, { t1: 'Good afternoon and welcome to our conversation this morning.' });
    const first = wrapper!.findAll('.lines')[0]!.findAll('p');
    expect(first[0]!.attributes('lang')).toBe('en');
    expect(first[0]!.text()).toMatch(/^Good afternoon/);
    const third = wrapper!.findAll('.lines')[2]!.get('p');
    expect(third.attributes('lang')).toBe('de');
  });

  describe('hearing a line', () => {
    const attach = (...parts: number[]) =>
      usePlaybackStore().attachMatching(
        parts.map((n) => new File([new Uint8Array(1_234_567)], `part${n}.mp3`)),
      );

    async function openWith(...parts: number[]) {
      vi.spyOn(URL, 'createObjectURL').mockReturnValue('blob:1');
      vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => undefined);
      const doc = makeJoinedDoc();
      await useTranscriptStore().setDoc(doc);
      attach(...parts);
      const audio = document.createElement('audio');
      let paused = true;
      Object.defineProperty(audio, 'paused', { get: () => paused });
      const fire = (now: boolean, type: string) => {
        paused = now;
        audio.dispatchEvent(new Event(type));
      };
      audio.play = vi.fn(() => {
        fire(false, 'play');
        return Promise.resolve();
      });
      audio.pause = vi.fn(() => fire(true, 'pause'));
      usePlaybackStore().registerAudioElement(audio);
      usePlaybackStore().togglePlay();
      wrapper = mount(MatchSpeakersDialog, { props: { doc }, attachTo: document.body });
      await flushPromises();
      return audio;
    }
    const labels = () => hearButtons().map((b) => b.attributes('aria-label'));

    it('pauses the player when it opens, and has a button only for files that can be played', async () => {
      await openWith(2);
      expect(usePlaybackStore().playing).toBe(false);
      expect(labels()).toEqual(['Play Speaker 3', 'Play Speaker 4']);
    });

    it('plays one at a time, and stops with its button and when it closes', async () => {
      const audio = await openWith(1, 2);
      const playback = usePlaybackStore();
      await hearButtons()[2]!.trigger('click');
      expect(playback.fileIndex).toBe(1);
      expect(labels()).toEqual([
        'Play Speaker 1',
        'Play Speaker 2',
        'Stop Speaker 3',
        'Play Speaker 4',
      ]);
      await hearButtons()[0]!.trigger('click');
      expect(labels().filter((l) => l!.startsWith('Stop'))).toEqual(['Stop Speaker 1']);
      await hearButtons()[0]!.trigger('click');
      expect(audio.paused).toBe(true);
      expect(labels()[0]).toBe('Play Speaker 1');

      await hearButtons()[1]!.trigger('click');
      expect(playback.playing).toBe(true);
      wrapper!.unmount();
      wrapper = null;
      expect(playback.playing).toBe(false);
      expect(audio.paused).toBe(true);
    });

    it('says why when a file turns out not to play, and keeps the button', async () => {
      const audio = await openWith(1, 2);
      await hearButtons()[2]!.trigger('click');
      Object.defineProperty(audio, 'error', { value: { code: 4 }, configurable: true });
      audio.dispatchEvent(new Event('error'));
      await flushPromises();
      expect(wrapper!.get('[role="alert"]').text()).toBe(PLAYBACK_MESSAGES.unplayable);
      expect(hearButtons()).toHaveLength(4);
      await hearButtons()[0]!.trigger('click');
      expect(wrapper!.find('[role="alert"]').exists()).toBe(false);
      await hearButtons()[3]!.trigger('click');
      expect(wrapper!.find('[role="alert"]').exists()).toBe(true);
    });
  });
});
