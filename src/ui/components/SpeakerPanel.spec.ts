import { flushPromises, mount, type DOMWrapper, type VueWrapper } from '@vue/test-utils';
import { createPinia, setActivePinia } from 'pinia';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { usePlaybackStore } from '../../stores/playback';
import { useTranscriptStore } from '../../stores/transcript';
import { makeDoc, makeJoinedDoc, makeLargeDoc, withTranslation } from '../../testing/transcriptDoc';
import SpeakerPanel from './SpeakerPanel.vue';

vi.mock('../../storage/idb', () => ({
  saveLastTranscript: vi.fn(() => Promise.resolve(true)),
  loadLastTranscript: vi.fn(() => Promise.resolve(null)),
}));

describe('SpeakerPanel', () => {
  let wrapper: VueWrapper | null = null;

  beforeEach(async () => {
    setActivePinia(createPinia());
    await useTranscriptStore().setDoc(makeDoc());
  });

  afterEach(() => {
    wrapper?.unmount();
    wrapper = null;
    usePlaybackStore().$dispose();
    useTranscriptStore().$dispose();
  });

  const inputs = () => wrapper!.findAll('input');
  const labels = () => useTranscriptStore().doc!.speakers.map((s) => s.label);

  it('lists each speaker with a labelled, empty field and the number of turns', () => {
    wrapper = mount(SpeakerPanel);
    expect(wrapper.get('summary').text()).toBe('Speakers');
    expect(inputs()).toHaveLength(2);
    expect(inputs().map((i) => i.element.value)).toEqual(['', '']);
    expect(inputs().map((i) => i.attributes('placeholder'))).toEqual(['Speaker 1', 'Speaker 2']);
    const label = wrapper.get(`label[for="${inputs()[0]!.attributes('id')}"]`);
    expect(label.text()).toBe('Name for Speaker 1');
    expect(wrapper.findAll('.count').map((c) => c.text())).toEqual(['3 turns', '2 turns']);
  });

  it('starts open while every speaker has the default name', () => {
    wrapper = mount(SpeakerPanel);
    expect(wrapper.get('details').attributes('open')).toBeDefined();
  });

  it('starts collapsed when a speaker has been named', () => {
    useTranscriptStore().renameSpeaker(useTranscriptStore().doc!.speakers[1]!.id, 'Guest');
    wrapper = mount(SpeakerPanel);
    expect(wrapper.get('details').attributes('open')).toBeUndefined();
  });

  it('stays open while a speaker is being named', async () => {
    wrapper = mount(SpeakerPanel);
    await inputs()[0]!.setValue('Dr Weber');
    expect(wrapper.get('details').attributes('open')).toBeDefined();
  });

  it('renames on every keystroke and keeps exactly what was typed', async () => {
    wrapper = mount(SpeakerPanel);
    const first = inputs()[0]!;
    await first.trigger('focus');
    await first.setValue('Dr ');
    expect(labels()).toEqual(['Dr', 'Speaker 2']);
    expect(first.element.value).toBe('Dr '); // the store trims; the field doesn't

    await first.setValue('Dr Weber');
    expect(labels()).toEqual(['Dr Weber', 'Speaker 2']);
  });

  it('clearing a name restores the default without filling the field', async () => {
    wrapper = mount(SpeakerPanel);
    const second = inputs()[1]!;
    await second.trigger('focus');
    await second.setValue('Guest');
    await second.setValue('');
    expect(labels()).toEqual(['Speaker 1', 'Speaker 2']);
    expect(second.element.value).toBe('');
    await second.trigger('blur');
    expect(second.element.value).toBe('');
  });

  it('shows a saved name after blur', async () => {
    useTranscriptStore().renameSpeaker('speaker_1', 'Guest');
    wrapper = mount(SpeakerPanel);
    expect(inputs()[1]!.element.value).toBe('Guest');
  });

  describe("a speaker's circle", () => {
    const circles = () => wrapper!.findAll('button.swatch');

    it("asks for the speaker's first turn and pauses following", async () => {
      const pause = vi.spyOn(usePlaybackStore(), 'pauseFollowing');
      wrapper = mount(SpeakerPanel);
      expect(circles().map((c) => c.attributes('aria-label'))).toEqual([
        'Go to first turn of Speaker 1',
        'Go to first turn of Speaker 2',
      ]);
      await circles()[1]!.trigger('click');
      expect(useTranscriptStore().revealTurnId).toBe('t2');
      expect(pause).toHaveBeenCalledOnce();
      await circles()[0]!.trigger('click');
      expect(useTranscriptStore().revealTurnId).toBe('t1');
    });

    it('keeps the version on screen', async () => {
      const store = useTranscriptStore();
      await store.setDoc(withTranslation(makeDoc()));
      wrapper = mount(SpeakerPanel);
      await circles()[1]!.trigger('click');
      expect(store.view).toBe('original');
      store.view = 'en';
      await circles()[1]!.trigger('click');
      expect(store.view).toBe('en');
    });

    it('goes by the speakers the turns have now, and is no button without a turn', async () => {
      const store = useTranscriptStore();
      wrapper = mount(SpeakerPanel);
      store.setTurnSpeaker('t2', 'speaker_0');
      await circles()[1]!.trigger('click');
      expect(store.revealTurnId).toBe('t4');

      store.setTurnSpeaker('t4', 'speaker_0');
      await wrapper.vm.$nextTick();
      expect(circles()).toHaveLength(1);
      expect(wrapper.findAll('.swatch')).toHaveLength(2);
    });
  });

  describe('merging speakers with the same name (D72)', () => {
    const mergeButtons = () => wrapper!.findAll('button.merge');
    const buttonNames = () => mergeButtons().map((b) => b.attributes('aria-label'));
    const rowOf = (button: DOMWrapper<Element>) =>
      wrapper!.findAll('.row').findIndex((row) => row.element.contains(button.element));
    const status = () => wrapper!.get('[role="status"]').text();

    /** Ten turns that go round speakers with these names. */
    async function open(...names: string[]) {
      const doc = makeLargeDoc(10, names.length);
      const speakers = doc.speakers.map((s, i) => ({ ...s, label: names[i]! }));
      await useTranscriptStore().setDoc({ ...doc, speakers });
      wrapper = mount(SpeakerPanel, { attachTo: document.body });
    }

    it('offers it while two names are the same, beside the last', async () => {
      await open('Speaker 1', 'Speaker 2', 'Speaker 3');
      expect(mergeButtons()).toHaveLength(0);

      await inputs()[2]!.setValue('Anna');
      await inputs()[0]!.setValue('Ann');
      expect(mergeButtons()).toHaveLength(0);
      expect(status()).toBe('');
      await inputs()[0]!.setValue('Anna');
      expect(buttonNames()).toEqual(['Merge 2 speakers named Anna']);
      expect(rowOf(mergeButtons()[0]!)).toBe(2);
      expect(status()).toBe('2 speakers are named Anna');

      await inputs()[0]!.setValue('Anna B');
      expect(mergeButtons()).toHaveLength(0);
      expect(status()).toBe('');
    });

    it('merges one name at a time, and goes to the name that is left', async () => {
      await open('Anna', 'Ben', 'Anna', 'Ben', 'Speaker 5');
      expect(buttonNames()).toEqual(['Merge 2 speakers named Anna', 'Merge 2 speakers named Ben']);
      await mergeButtons()[0]!.trigger('click');
      await flushPromises();

      expect(inputs().map((i) => i.element.value)).toEqual(['Anna', 'Ben', 'Ben', '']);
      expect(inputs().map((i) => i.attributes('placeholder'))).toEqual([
        'Speaker 1',
        'Speaker 2',
        'Speaker 4',
        'Speaker 5',
      ]);
      expect(wrapper!.findAll('.swatch').map((s) => s.attributes('style'))).toEqual([
        '--swatch-color: var(--speaker-1);',
        '--swatch-color: var(--speaker-2);',
        '--swatch-color: var(--speaker-4);',
        '--swatch-color: var(--speaker-5);',
      ]);
      expect(wrapper!.findAll('.count').map((c) => c.text())).toEqual([
        '4 turns',
        '2 turns',
        '2 turns',
        '2 turns',
      ]);
      expect(document.activeElement).toBe(inputs()[0]!.element);
      expect(status()).toBe('Merged');
      expect(buttonNames()).toEqual(['Undo merging Anna', 'Merge 2 speakers named Ben']);
    });

    it('undoes the merge, from beside the merged speaker', async () => {
      await open('Speaker 1', 'Anna', 'Anna');
      await mergeButtons()[0]!.trigger('click');
      await flushPromises();
      expect(rowOf(mergeButtons()[0]!)).toBe(1);

      await mergeButtons()[0]!.trigger('click');
      await flushPromises();
      expect(labels()).toEqual(['Speaker 1', 'Anna', 'Anna']);
      expect(buttonNames()).toEqual(['Merge 2 speakers named Anna']);
      expect(document.activeElement).toBe(inputs()[1]!.element);
      expect(status()).toBe('Merge undone');
    });

    it('offers no undo once the panel has gone', async () => {
      await open('Anna', 'Anna');
      await mergeButtons()[0]!.trigger('click');
      wrapper!.unmount();
      expect(useTranscriptStore().mergeUndo).toBeNull();
    });

    it('starts open when there are speakers to merge', async () => {
      await open('Anna', 'Anna');
      expect(wrapper!.get('details').attributes('open')).toBeDefined();
    });
  });

  describe('matching speakers across recordings (D92)', () => {
    const matchingButtons = () => wrapper!.findAll('.matching button').map((b) => b.text());
    const [s1, s2, s3, s4] = makeJoinedDoc().speakers.map((s) => s.id);

    async function openJoined() {
      await useTranscriptStore().setDoc(makeJoinedDoc());
      wrapper = mount(SpeakerPanel, { attachTo: document.body });
    }
    const match = async (pairs: [string, string][]) => {
      useTranscriptStore().matchSpeakers(new Map(pairs));
      await flushPromises();
    };

    it('asks for the dialog, only in a session of several recordings', async () => {
      wrapper = mount(SpeakerPanel);
      expect(wrapper.find('.matching').exists()).toBe(false);
      wrapper.unmount();
      await openJoined();
      expect(matchingButtons()).toEqual(['Match speakers…']);
      await wrapper.get('.matching button').trigger('click');
      expect(wrapper.emitted('match')).toHaveLength(1);
    });

    it('offers to undo it below, not beside a name, and only what is left to match', async () => {
      await openJoined();
      await match([[s3!, s1!]]);
      expect(matchingButtons()).toEqual(['Match speakers…', 'Undo matching']);
      expect(wrapper!.find('button.merge').exists()).toBe(false);
      await match([[s4!, s2!]]);
      expect(matchingButtons()).toEqual(['Undo matching']); // nothing to ask
      await wrapper!.get('.matching button').trigger('click');
      await flushPromises();
      expect(matchingButtons()).toEqual(['Match speakers…']);
      expect(document.activeElement).toBe(inputs()[1]!.element); // who got the turns
      expect(wrapper!.get('[role="status"]').text()).toBe('Matching undone');
    });

    it('has one undo at a time: of the matching, or beside the name', async () => {
      await openJoined();
      useTranscriptStore().renameSpeaker(s4!, 'Speaker 2');
      await match([[s3!, s1!]]);
      await wrapper!.get('button.merge').trigger('click');
      await flushPromises();
      expect(matchingButtons()).toEqual([]);
      expect(wrapper!.get('button.merge').attributes('aria-label')).toBe('Undo merging Speaker 2');
      await wrapper!.get('button.merge').trigger('click');
      await flushPromises();
      await match([[s4!, s2!]]);
      expect(matchingButtons()).toEqual(['Undo matching']);
      expect(wrapper!.find('button.merge').exists()).toBe(false);
    });
  });
});
