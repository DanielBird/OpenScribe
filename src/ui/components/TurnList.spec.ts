import { flushPromises, mount, type VueWrapper } from '@vue/test-utils';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  makeDoc,
  makeJoinedDoc,
  makeLargeDoc,
  TEST_TRANSLATION_TEXTS,
} from '../../testing/transcriptDoc';
import TurnItem from './TurnItem.vue';
import TurnList from './TurnList.vue';

describe('TurnList', () => {
  const doc = makeDoc();
  /** The transcript's only recording can be played. */
  const ONLY_FILE = new Set([0]);

  it('renders each turn with its timestamp, speaker label and text', () => {
    const wrapper = mount(TurnList, { props: { turns: doc.turns, speakers: doc.speakers } });
    const items = wrapper.findAll('li');
    expect(items).toHaveLength(5);
    expect(items.map((li) => li.get('.timestamp').text())).toEqual([
      '00:00:00',
      '00:00:03',
      '00:00:06',
      '00:00:09',
      '00:00:13',
    ]);
    expect(items.map((li) => li.get('.speaker').text())).toEqual([
      'Speaker 1',
      'Speaker 2',
      'Speaker 1',
      'Speaker 2',
      'Speaker 1',
    ]);
    expect(items[0]?.get('.text').text()).toBe('Guten Tag und willkommen zu unserem Gespräch.');
    // Reading order is timestamp, speaker, text: screen readers hear "00:00:00 Speaker 1: Guten Tag …".
    expect(items[0]?.text()).toBe(
      '00:00:00Speaker 1: Guten Tag und willkommen zu unserem Gespräch.',
    );
  });

  it('colours each speaker from the palette, in order of first appearance', () => {
    const wrapper = mount(TurnList, { props: { turns: doc.turns, speakers: doc.speakers } });
    const colors = wrapper.findAll('.turn').map((t) => t.attributes('style'));
    expect(colors[0]).toContain('var(--speaker-1)');
    expect(colors[1]).toContain('var(--speaker-2)');
    expect(colors[2]).toBe(colors[0]);
  });

  it('keeps the colour of a speaker who has moved up the list in a merge (D72)', () => {
    const speakers = [doc.speakers[0]!, { ...doc.speakers[1]!, number: 3 }];
    const wrapper = mount(TurnList, { props: { turns: doc.turns, speakers } });
    expect(wrapper.findAll('.turn')[1]!.attributes('style')).toContain('var(--speaker-3)');
  });

  it('shows timestamps as text until playback is available', () => {
    const wrapper = mount(TurnList, { props: { turns: doc.turns, speakers: doc.speakers } });
    expect(wrapper.findAll('button')).toHaveLength(0);
  });

  it('emits select with the turn when a playable timestamp is clicked', async () => {
    const wrapper = mount(TurnList, {
      props: { turns: doc.turns, speakers: doc.speakers, playableFiles: ONLY_FILE },
    });
    const buttons = wrapper.findAll('button');
    expect(buttons).toHaveLength(5);
    expect(buttons[1]?.attributes('aria-label')).toBe('Play from 00:00:03');
    await buttons[1]?.trigger('click');
    expect(wrapper.emitted('select')).toEqual([[doc.turns[1]]]);
  });

  it('shows a renamed speaker in every one of their turns', async () => {
    const wrapper = mount(TurnList, { props: { turns: doc.turns, speakers: doc.speakers } });
    const renamed = doc.speakers.map((s) =>
      s.id === 'speaker_0' ? { ...s, label: 'Interviewer' } : s,
    );
    await wrapper.setProps({ speakers: renamed });
    expect(wrapper.findAll('.speaker').map((s) => s.text())).toEqual([
      'Interviewer',
      'Speaker 2',
      'Interviewer',
      'Speaker 2',
      'Interviewer',
    ]);
  });

  it('shows the given texts instead of the original, with the same speakers and timestamps', async () => {
    const wrapper = mount(TurnList, { props: { turns: doc.turns, speakers: doc.speakers } });
    const original = wrapper
      .findAll('li')
      .map((li) => [li.get('.timestamp').text(), li.get('.speaker').text()]);

    await wrapper.setProps({ texts: TEST_TRANSLATION_TEXTS, lang: 'en' });
    const items = wrapper.findAll('li');
    expect(items.map((li) => li.get('.text').text())).toEqual(
      Object.values(TEST_TRANSLATION_TEXTS),
    );
    expect(items.map((li) => [li.get('.timestamp').text(), li.get('.speaker').text()])).toEqual(
      original,
    );
    expect(wrapper.get('ol').attributes('lang')).toBe('en');

    await wrapper.setProps({ texts: undefined, lang: 'de' });
    expect(wrapper.findAll('.text')[0]?.text()).toBe(
      'Guten Tag und willkommen zu unserem Gespräch.',
    );
    expect(wrapper.get('ol').attributes('lang')).toBe('de');
  });

  it('marks the turns whose translation is out of date, and only those (D39)', async () => {
    const wrapper = mount(TurnList, {
      props: {
        turns: doc.turns,
        speakers: doc.speakers,
        texts: TEST_TRANSLATION_TEXTS,
        outdated: new Set(['t2']),
      },
    });
    const items = wrapper.findAll('li');
    expect(items.map((li) => li.find('.outdated').exists())).toEqual([
      false,
      true,
      false,
      false,
      false,
    ]);
    expect(items[1]?.get('.outdated').text()).toBe('Changed since translation');
    expect(items[1]?.text()).toBe(
      `00:00:03Changed since translationSpeaker 2: ${TEST_TRANSLATION_TEXTS.t2}`,
    );

    await wrapper.setProps({ outdated: undefined });
    expect(wrapper.find('.outdated').exists()).toBe(false);
  });

  it('falls back to the original text for a turn without a translation', () => {
    const wrapper = mount(TurnList, {
      props: { turns: doc.turns, speakers: doc.speakers, texts: { t1: 'Hello.' } },
    });
    const texts = wrapper.findAll('.text').map((t) => t.text());
    expect(texts[0]).toBe('Hello.');
    expect(texts[1]).toBe(doc.turns[1]!.text);
  });

  describe('playback', () => {
    afterEach(() => {
      vi.restoreAllMocks();
    });

    const playable = (props: Record<string, unknown> = {}) =>
      mount(TurnList, {
        props: { turns: doc.turns, speakers: doc.speakers, playableFiles: ONLY_FILE, ...props },
      });

    it('marks the turn being played', async () => {
      const wrapper = playable({ activeId: 't3' });
      const items = wrapper.findAll('li');
      expect(items[2]?.classes()).toContain('is-active');
      expect(items[2]?.attributes('aria-current')).toBe('true');
      expect(items.filter((li) => li.classes().includes('is-active'))).toHaveLength(1);
      expect(items[0]?.attributes('aria-current')).toBeUndefined();

      await wrapper.setProps({ activeId: 't4' });
      expect(items[2]?.classes()).not.toContain('is-active');
      expect(items[3]?.classes()).toContain('is-active');
      expect(items[3]?.attributes('style')).toContain('--turn-color: var(--speaker-2)');
    });

    it('plays from a turn when its text is clicked', async () => {
      const wrapper = playable();
      await wrapper.findAll('.text')[2]?.trigger('click');
      expect(wrapper.emitted('select')).toEqual([[doc.turns[2]]]);
    });

    it('does not play when the click ends a text selection', async () => {
      vi.spyOn(window, 'getSelection').mockReturnValue({ isCollapsed: false } as Selection);
      const wrapper = playable();
      await wrapper.findAll('.text')[2]?.trigger('click');
      expect(wrapper.emitted('select')).toBeUndefined();
    });

    it('does not play from the text until the recording is attached', async () => {
      const wrapper = playable({ playableFiles: undefined });
      await wrapper.findAll('.text')[2]?.trigger('click');
      expect(wrapper.emitted('select')).toBeUndefined();
    });

    it('scrolls to the new active turn when following', async () => {
      const scroll = vi.spyOn(Element.prototype, 'scrollIntoView').mockImplementation(() => {});
      const wrapper = playable({ follow: true });
      await wrapper.setProps({ activeId: 't4' });
      await flushPromises();
      expect(scroll).toHaveBeenCalledOnce();
      expect(scroll.mock.contexts[0]).toBe(wrapper.findAll('li')[3]?.element);
      expect(scroll.mock.calls[0]?.[0]).toMatchObject({ block: 'nearest' });
    });

    it('does not scroll when not following, and catches up when following is switched on', async () => {
      const scroll = vi.spyOn(Element.prototype, 'scrollIntoView').mockImplementation(() => {});
      const wrapper = playable({ follow: false });
      await wrapper.setProps({ activeId: 't4' });
      await flushPromises();
      expect(scroll).not.toHaveBeenCalled();

      await wrapper.setProps({ follow: true });
      await flushPromises();
      expect(scroll).toHaveBeenCalledOnce();
      expect(scroll.mock.contexts[0]).toBe(wrapper.findAll('li')[3]?.element);
    });
  });

  describe("revealing a turn (a quote's Open, a speaker's circle)", () => {
    it('scrolls to the turn, marks and focuses it, and says it has', async () => {
      const scroll = vi.spyOn(Element.prototype, 'scrollIntoView').mockImplementation(() => {});
      const wrapper = mount(TurnList, {
        props: { turns: doc.turns, speakers: doc.speakers, revealId: 't3' },
        attachTo: document.body,
      });
      await flushPromises();
      const turn = wrapper.findAll('li')[2]!;
      expect(scroll.mock.contexts[0]).toBe(turn.element);
      expect(scroll.mock.calls[0]?.[0]).toMatchObject({ block: 'center' });
      expect(turn.classes()).toContain('is-revealed');
      expect(turn.attributes('tabindex')).toBe('-1');
      expect(document.activeElement).toBe(turn.element);
      expect(wrapper.emitted('revealed')).toHaveLength(1);

      // Revealed again later: the mark moves.
      await wrapper.setProps({ revealId: null });
      await wrapper.setProps({ revealId: 't5' });
      await flushPromises();
      expect(turn.classes()).not.toContain('is-revealed');
      expect(wrapper.findAll('li')[4]!.classes()).toContain('is-revealed');
      wrapper.unmount();
      scroll.mockRestore();
    });

    it('scrolls to the same turn again, and marks it afresh', async () => {
      const scroll = vi.spyOn(Element.prototype, 'scrollIntoView').mockImplementation(() => {});
      const wrapper = mount(TurnList, {
        props: { turns: doc.turns, speakers: doc.speakers, revealId: 't3' },
        attachTo: document.body,
      });
      await flushPromises();
      const turn = wrapper.findAll('li')[2]!;
      await wrapper.setProps({ revealId: null });

      // Laid out once without the mark, so that the tint plays again.
      const markedAtLayout: boolean[] = [];
      Object.defineProperty(turn.element, 'offsetWidth', {
        get: () => {
          markedAtLayout.push(turn.element.classList.contains('is-revealed'));
          return 0;
        },
      });
      await wrapper.setProps({ revealId: 't3' });
      await flushPromises();
      expect(markedAtLayout).toEqual([false]);
      expect(turn.classes()).toContain('is-revealed');
      expect(document.activeElement).toBe(turn.element);
      expect(scroll).toHaveBeenCalledTimes(2);
      expect(wrapper.emitted('revealed')).toHaveLength(2);
      wrapper.unmount();
      scroll.mockRestore();
    });

    it('leaves the list as it is for a turn that has gone', async () => {
      const scroll = vi.spyOn(Element.prototype, 'scrollIntoView').mockImplementation(() => {});
      const wrapper = mount(TurnList, {
        props: { turns: doc.turns, speakers: doc.speakers, revealId: 'gone' },
      });
      await flushPromises();
      expect(scroll).not.toHaveBeenCalled();
      expect(wrapper.find('.is-revealed').exists()).toBe(false);
      expect(wrapper.emitted('revealed')).toHaveLength(1);
      scroll.mockRestore();
    });
  });

  describe('editing', () => {
    let wrapper: VueWrapper | null = null;
    const original = doc.turns[0]!.text;

    afterEach(() => {
      wrapper?.unmount();
      wrapper = null;
      vi.restoreAllMocks();
      Reflect.deleteProperty(document, 'execCommand');
    });

    // Attached, so focus and blur work.
    const editable = (props: Record<string, unknown> = {}) => {
      wrapper = mount(TurnList, {
        props: { turns: doc.turns, speakers: doc.speakers, editable: true, ...props },
        attachTo: document.body,
      });
      return wrapper;
    };
    const box = (w: VueWrapper, i: number) => w.findAll('textarea')[i]!.element;
    const key = (el: Element, init: KeyboardEventInit) => {
      const event = new KeyboardEvent('keydown', { bubbles: true, cancelable: true, ...init });
      el.dispatchEvent(event);
      return event;
    };
    const paste = (el: Element, text: string) => {
      const data = new DataTransfer();
      data.setData('text/plain', text);
      const event = new ClipboardEvent('paste', {
        bubbles: true,
        cancelable: true,
        clipboardData: data,
      });
      el.dispatchEvent(event);
      return event;
    };
    const type = (el: HTMLTextAreaElement, value: string) => {
      el.value = value;
      el.dispatchEvent(new Event('input', { bubbles: true }));
    };

    it('shows each text in a box named after its speaker and time', async () => {
      const w = editable();
      const boxes = w.findAll('textarea');
      expect(boxes).toHaveLength(5);
      expect(w.findAll('p.text')).toHaveLength(0);
      expect(boxes.map((b) => b.attributes('aria-label'))).toEqual([
        'Speaker 1, 00:00:00',
        'Speaker 2, 00:00:03',
        'Speaker 1, 00:00:06',
        'Speaker 2, 00:00:09',
        'Speaker 1, 00:00:13',
      ]);
      expect(box(w, 0).value).toBe(original);
      expect(boxes[0]?.attributes('rows')).toBe('1');

      await w.setProps({ editable: false });
      expect(w.findAll('textarea')).toHaveLength(0);
      expect(w.findAll('p.text')).toHaveLength(5);
    });

    it('emits each change with the turn id, and shows exactly what was typed', async () => {
      const w = editable();
      const el = box(w, 1);
      el.focus();
      type(el, 'Danke ');
      expect(w.emitted('edit')).toEqual([['t2', 'Danke ']]);

      // The store saves the cleaned text; the box keeps the space until it loses focus.
      await w.setProps({
        turns: doc.turns.map((t) => (t.id === 't2' ? { ...t, text: 'Danke' } : t)),
      });
      expect(el.value).toBe('Danke ');
      el.blur();
      await flushPromises();
      expect(el.value).toBe('Danke');
    });

    it('finishes on Enter without a line break, but not while an IME is composing', () => {
      const w = editable();
      const el = box(w, 0);
      el.focus();
      expect(key(el, { key: 'Enter', isComposing: true }).defaultPrevented).toBe(false);
      expect(document.activeElement).toBe(el);

      expect(key(el, { key: 'Enter', shiftKey: true }).defaultPrevented).toBe(true);
      expect(document.activeElement).not.toBe(el);
      expect(el.value).toBe(original);
    });

    it('puts back the text from before on Escape', async () => {
      const w = editable();
      const el = box(w, 0);
      el.focus();
      type(el, 'Something else');
      expect(key(el, { key: 'Escape' }).defaultPrevented).toBe(true);
      expect(document.activeElement).not.toBe(el);
      expect(w.emitted('edit')).toEqual([
        ['t1', 'Something else'],
        ['t1', original],
      ]);
      await flushPromises();
      expect(el.value).toBe(original);
    });

    it('puts back the text from before when a box is left empty', async () => {
      const w = editable();
      const el = box(w, 0);
      el.focus();
      type(el, ' \n ');
      el.blur();
      expect(w.emitted('edit')?.at(-1)).toEqual(['t1', original]);
      await flushPromises();
      expect(el.value).toBe(original);
    });

    it('pastes several lines as one, with insertText so Ctrl+Z still works', () => {
      const exec = vi.fn(() => true);
      Object.defineProperty(document, 'execCommand', { value: exec, configurable: true });
      const w = editable();
      const el = box(w, 0);
      el.focus();
      expect(paste(el, 'one\ntwo\r\n\r\nthree').defaultPrevented).toBe(true);
      expect(exec).toHaveBeenCalledExactlyOnceWith('insertText', false, 'one two three');

      // Text without line breaks is left to the browser.
      expect(paste(el, 'plain').defaultPrevented).toBe(false);
    });

    it('pastes several lines as one where insertText is not available', () => {
      const w = editable();
      const el = box(w, 0);
      el.focus();
      el.setSelectionRange(original.length, original.length);
      paste(el, ' and\nmore\n');
      expect(el.value).toBe(`${original} and more `);
      expect(w.emitted('edit')).toEqual([['t1', `${original} and more `]]);
    });

    it('replaces a line break that gets in another way, e.g. by drag and drop', () => {
      const w = editable();
      const el = box(w, 0);
      el.focus();
      el.value = 'one\n\ntwo three';
      el.setSelectionRange(8, 8); // after "two"
      el.dispatchEvent(new Event('input', { bubbles: true }));
      expect(el.value).toBe('one two three');
      expect(el.selectionStart).toBe(7);
      expect(w.emitted('edit')).toEqual([['t1', 'one two three']]);
    });

    it('does not play when a box is clicked, but the timestamp still does', async () => {
      const w = editable({ playableFiles: ONLY_FILE });
      await w.findAll('textarea')[2]?.trigger('click');
      expect(w.emitted('select')).toBeUndefined();
      await w.findAll('button')[2]?.trigger('click');
      expect(w.emitted('select')).toEqual([[doc.turns[2]]]);
    });

    it('does not scroll to the playing turn while a box has focus', async () => {
      const scroll = vi.spyOn(Element.prototype, 'scrollIntoView').mockImplementation(() => {});
      const w = editable({ playableFiles: ONLY_FILE, follow: true });
      const el = box(w, 0);
      el.focus();
      await w.setProps({ activeId: 't4' });
      await flushPromises();
      expect(scroll).not.toHaveBeenCalled();
      expect(w.findAll('li')[3]?.classes()).toContain('is-active');

      el.blur();
      await w.setProps({ activeId: 't5' });
      await flushPromises();
      expect(scroll).toHaveBeenCalledOnce();
    });
  });

  describe('giving a turn to another speaker (D69)', () => {
    const reassignable = (props: Record<string, unknown> = {}) =>
      mount(TurnList, {
        props: { turns: doc.turns, speakers: doc.speakers, reassignable: true, ...props },
        attachTo: document.body,
      });

    it('lists the speakers in the turn whose name is clicked, and emits the one chosen', async () => {
      const wrapper = reassignable();
      expect(wrapper.findAll('button.speaker')).toHaveLength(5);
      expect(wrapper.find('select').exists()).toBe(false);

      await wrapper.findAll('button.speaker')[1]!.trigger('click');
      await flushPromises();
      const select = wrapper.findAll('li')[1]!.get('select');
      expect(wrapper.findAll('select')).toHaveLength(1);
      expect(select.attributes('aria-label')).toBe('Speaker at 00:00:03');
      expect(select.element.value).toBe('speaker_1');
      expect(document.activeElement).toBe(select.element);
      expect(select.findAll('option').map((o) => o.text())).toEqual(['Speaker 1', 'Speaker 2']);

      await select.setValue('speaker_0');
      expect(wrapper.emitted('reassign')).toEqual([['t2', 'speaker_0']]);
      wrapper.unmount();
    });

    it('keeps the list in step with a rename', async () => {
      const wrapper = reassignable();
      await wrapper.findAll('button.speaker')[0]!.trigger('click');
      await wrapper.setProps({
        speakers: doc.speakers.map((s) => (s.id === 'speaker_1' ? { ...s, label: 'Guest' } : s)),
      });
      expect(wrapper.findAll('option').map((o) => o.text())).toEqual(['Speaker 1', 'Guest']);
      wrapper.unmount();
    });

    it('is not offered with only one speaker', () => {
      const wrapper = reassignable({ speakers: doc.speakers.slice(0, 1) });
      expect(wrapper.find('button.speaker').exists()).toBe(false);
      wrapper.unmount();
    });
  });

  describe('selecting turns (D77)', () => {
    let wrapper: VueWrapper | null = null;
    afterEach(() => {
      wrapper?.unmount();
      wrapper = null;
    });
    const selectable = (props: Record<string, unknown> = {}) => {
      wrapper = mount(TurnList, {
        props: { turns: doc.turns, speakers: doc.speakers, selecting: true, ...props },
        attachTo: document.body,
      });
      return wrapper;
    };
    const boxes = (w: VueWrapper) => w.findAll<HTMLInputElement>('input[type="checkbox"]');

    it('puts a checkbox beside each turn, named after its speaker and time, only while selecting', async () => {
      const w = selectable({ selecting: false, selectedIds: new Set(['t1']) });
      expect(boxes(w)).toHaveLength(0);
      expect(w.findAll('.is-selected')).toHaveLength(0);
      await w.setProps({ selecting: true });
      expect(boxes(w).map((b) => b.attributes('aria-label'))).toEqual([
        'Select Speaker 1, 00:00:00',
        'Select Speaker 2, 00:00:03',
        'Select Speaker 1, 00:00:06',
        'Select Speaker 2, 00:00:09',
        'Select Speaker 1, 00:00:13',
      ]);
    });

    it('ticks and marks the turns given', async () => {
      const w = selectable({ selectedIds: new Set(['t2']) });
      expect(boxes(w).map((b) => b.element.checked)).toEqual([false, true, false, false, false]);
      await w.setProps({ selectedIds: new Set(['t3', 't4']) });
      expect(boxes(w).map((b) => b.element.checked)).toEqual([false, false, true, true, false]);
      expect(w.findAll('li').map((li) => li.classes('is-selected'))).toEqual([
        false,
        false,
        true,
        true,
        false,
      ]);
    });

    it('emits mark with the turn, its new state, and whether Shift was held', async () => {
      const w = selectable({ selectedIds: new Set(['t4']) });
      boxes(w)[1]!.element.dispatchEvent(new MouseEvent('click', { bubbles: true }));
      boxes(w)[3]!.element.dispatchEvent(
        new MouseEvent('click', { bubbles: true, shiftKey: true }),
      );
      expect(w.emitted('mark')).toEqual([
        ['t2', true, false],
        ['t4', false, true],
      ]);
    });

    it('still plays from the timestamp, and a tick plays nothing', async () => {
      const w = selectable({ playableFiles: ONLY_FILE });
      await boxes(w)[1]!.trigger('click');
      expect(w.emitted('select')).toBeUndefined();
      await w.findAll('.timestamp')[1]!.trigger('click');
      expect(w.emitted('select')).toEqual([[doc.turns[1]]]);
    });
  });

  describe('with several files (D92)', () => {
    const joined = makeJoinedDoc();
    const files = joined.source.files!;
    const BOTH = new Set([0, 1]);
    /** One list instance: what each test changes, the same one must show. */
    const several = (props: Record<string, unknown> = {}) =>
      mount(TurnList, {
        props: { turns: joined.turns, speakers: joined.speakers, files, ...props },
        attachTo: document.body,
      });
    let wrapper: VueWrapper | null = null;
    afterEach(() => {
      wrapper?.unmount();
      wrapper = null;
      vi.restoreAllMocks();
    });
    /** The items in short: a turn's id, or a break's text. */
    const items = () =>
      wrapper!.findAll('ol > li').map((li) => li.attributes('data-turn-id') ?? li.text());
    const FILE_1 = 'File 1 of 2 part1.mp3';
    const FILE_2 = 'File 2 of 2 part2.mp3';
    const ids = (from: number, to: number) =>
      Array.from({ length: to - from + 1 }, (_, i) => `t${from + i}`);
    /** Gives a function that says which turns were rendered again since it was last called. */
    const watchRenders = () => {
      const trees = () => wrapper!.findAllComponents(TurnItem).map((item) => item.vm.$.subTree);
      let before = trees();
      return () => {
        const after = trees();
        const rendered = joined.turns.filter((_, i) => before[i] !== after[i]).map((t) => t.id);
        before = after;
        return rendered;
      };
    };

    it('has a line above the first turn of each, which is no turn', () => {
      wrapper = several({ playableFiles: BOTH, selecting: true, lang: 'de' });
      expect(items()).toEqual([FILE_1, ...ids(1, 5), FILE_2, ...ids(6, 10)]);
      const line = wrapper.findAll('.file-break')[1]!;
      expect(line.get('h3').text()).toBe(FILE_2);
      expect(line.attributes('lang')).toBe('en');
      expect(line.find('button, input').exists()).toBe(false);
    });

    it('updates every turn, on both sides of a line, when a mode goes on and off', async () => {
      wrapper = several();
      const count = (selector: string) => wrapper!.findAll(`li.turn ${selector}`).length;
      for (const [prop, selector] of [
        ['selecting', 'input[type="checkbox"]'],
        ['editable', 'textarea'],
        ['reassignable', 'button.speaker'],
      ] as const) {
        for (const on of [true, false, true, false]) {
          await wrapper.setProps({ [prop]: on });
          expect(count(selector), `${prop}: ${on}`).toBe(on ? 10 : 0);
        }
      }
    });

    it('renders only the turns of a file that can be played, or no longer', async () => {
      wrapper = several();
      const rendered = watchRenders();
      for (const [files, changed, buttons] of [
        [[1], ids(6, 10), 5],
        [[1, 0], ids(1, 5), 10],
        [[0, 1], [], 10],
        [[0], ids(6, 10), 5],
        [[], ids(1, 5), 0],
      ] as const) {
        await wrapper.setProps({ playableFiles: new Set<number>(files) });
        expect(rendered(), `files ${files.join()}`).toEqual(changed);
        expect(wrapper.findAll('button.timestamp')).toHaveLength(buttons);
      }
    });

    it('shows other texts, ticks, edits and names after a line too', async () => {
      wrapper = several({ selecting: true });
      const turn = (id: string) => wrapper!.get(`[data-turn-id="${id}"]`);
      await wrapper.setProps({ texts: { t6: 'Sixth.' }, selectedIds: new Set(['t5', 't6']) });
      expect(turn('t6').get('.text').text()).toBe('Sixth.');
      expect(wrapper.findAll('.is-selected').map((li) => li.attributes('data-turn-id'))).toEqual([
        't5',
        't6',
      ]);
      await wrapper.setProps({
        texts: undefined,
        turns: joined.turns.map((t) => (t.id === 't7' ? { ...t, text: 'Edited.' } : t)),
        speakers: joined.speakers.map((s) =>
          s.id === 'f2-speaker_0' ? { ...s, label: 'Eva' } : s,
        ),
      });
      expect(turn('t7').get('.text').text()).toBe('Edited.');
      expect(wrapper.findAll('li.turn .speaker').filter((s) => s.text() === 'Eva')).toHaveLength(3);
      expect(turn('t1').get('.speaker').text()).toBe('Speaker 1');
    });

    it('renders only the turns of the speaker who is renamed', async () => {
      const speakers = (label: string) =>
        joined.speakers.map((s) => (s.id === 'f2-speaker_0' ? { ...s, label } : s));
      wrapper = several();
      const rendered = watchRenders();
      await wrapper.setProps({ speakers: speakers('Eva') });
      const theirs = joined.turns.filter((t) => t.speakerId === 'f2-speaker_0').map((t) => t.id);
      expect(theirs).toHaveLength(3);
      expect(rendered()).toEqual(theirs);
    });

    it('renders only the turns that a change is about', async () => {
      vi.spyOn(Element.prototype, 'scrollIntoView').mockImplementation(() => {});
      wrapper = several({ reassignable: true });
      const rendered = watchRenders();
      const edited = joined.turns.map((t) => (t.id === 't8' ? { ...t, text: 'Edited.' } : t));
      for (const [props, changed] of [
        [{ activeId: 't1' }, ['t1']],
        [{ activeId: 't6' }, ['t1', 't6']],
        [{ selectedIds: new Set(['t2']) }, ['t2']],
        [{ selectedIds: new Set(['t2', 't7']) }, ['t7']],
        [{ outdated: new Set(['t3']) }, ['t3']],
        [{ texts: { t4: 'Four.' } }, ['t4']],
        [{ turns: edited }, ['t8']],
        [{ revealId: 't9' }, ['t9']],
        [{ lang: 'de', follow: true }, []],
      ] as const) {
        await wrapper.setProps(props);
        await flushPromises();
        expect(rendered(), Object.keys(props).join()).toEqual(changed);
      }
      await wrapper.get('[data-turn-id="t5"] button.speaker').trigger('click');
      expect(rendered(), 'choices').toEqual(['t5']);
    });

    it('keeps the line of a file whose turns are all deleted, and takes them back', async () => {
      wrapper = several();
      await wrapper.setProps({ turns: joined.turns.slice(5) });
      expect(items()).toEqual([`${FILE_1}No turns`, FILE_2, ...ids(6, 10)]);
      await wrapper.setProps({ turns: joined.turns });
      expect(items()).toEqual([FILE_1, ...ids(1, 5), FILE_2, ...ids(6, 10)]);
      await wrapper.setProps({ turns: joined.turns.slice(1, 5) });
      expect(items()).toEqual([FILE_1, ...ids(2, 5), `${FILE_2}No turns`]);
    });

    it('shows another transcript with more, fewer or no files', async () => {
      wrapper = several();
      const third = { ...files[1]!, fileName: 'part3.mp3', start: joined.turns[7]!.start };
      await wrapper.setProps({ files: [...files, third] });
      expect(items()).toEqual([
        'File 1 of 3 part1.mp3',
        ...ids(1, 5),
        'File 2 of 3 part2.mp3',
        't6',
        't7',
        'File 3 of 3 part3.mp3',
        ...ids(8, 10),
      ]);
      await wrapper.setProps({ turns: doc.turns, speakers: doc.speakers, files: undefined });
      expect(items()).toEqual(ids(1, 5));
      expect(wrapper.findAll('.text')[0]!.text()).toBe(doc.turns[0]!.text);
      await wrapper.setProps({ turns: joined.turns, speakers: joined.speakers, files });
      expect(items()).toEqual([FILE_1, ...ids(1, 5), FILE_2, ...ids(6, 10)]);
      expect(wrapper.get('[data-turn-id="t6"] .speaker').text()).toBe('Speaker 3');
    });

    it('follows and reveals a turn beside a line', async () => {
      const scroll = vi.spyOn(Element.prototype, 'scrollIntoView').mockImplementation(() => {});
      wrapper = several({ playableFiles: BOTH, follow: true });
      await wrapper.setProps({ activeId: 't6' });
      await flushPromises();
      await wrapper.setProps({ revealId: 't6' });
      await flushPromises();
      const turn = wrapper.get('[data-turn-id="t6"]').element;
      expect(scroll.mock.contexts).toEqual([turn, turn]);
      expect(document.activeElement).toBe(turn);
      expect(turn.classList).toContain('is-active');
    });
  });

  it('renders 2000 turns', () => {
    const large = makeLargeDoc(2000, 3);
    const wrapper = mount(TurnList, { props: { turns: large.turns, speakers: large.speakers } });
    expect(wrapper.findAll('li')).toHaveLength(2000);
    expect(wrapper.findAll('li').at(-1)?.get('.speaker').text()).toBe('Speaker 2');
  });
});
