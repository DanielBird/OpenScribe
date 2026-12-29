import { mount, type VueWrapper } from '@vue/test-utils';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { defineComponent, h, nextTick, ref, shallowRef, useTemplateRef } from 'vue';
import { nameableSessions } from '../../domain/mentions';
import { ANNOUNCE_MS, useMentionList } from './useMentionList';

const sessionsOf = (...titles: string[]) =>
  nameableSessions(
    titles.map((title, i) => ({
      id: title,
      title,
      fileName: `rec${i}.m4a`,
      recordedAt: 0,
      respondents: [],
    })),
  );

describe('useMentionList', () => {
  let wrapper: VueWrapper;
  let list: ReturnType<typeof useMentionList>;
  const draft = ref('');
  const sessions = shallowRef(sessionsOf());

  beforeEach(() => {
    vi.useFakeTimers();
    draft.value = '';
    sessions.value = sessionsOf('Kitchen', 'Kitchen two', 'Garden');
    const Host = defineComponent(() => {
      const box = useTemplateRef<HTMLTextAreaElement>('box');
      list = useMentionList({ box, draft: () => draft.value, sessions: () => sessions.value });
      return () =>
        h('textarea', {
          ref: 'box',
          onInput: (event: Event) => {
            list.onInput(event);
            draft.value = (event.target as HTMLTextAreaElement).value;
          },
          onCompositionend: list.onCompositionEnd,
          onKeydown: list.onKeydown,
          onFocus: list.read,
          onBlur: list.read,
        });
    });
    wrapper = mount(Host, { attachTo: document.body });
    box().focus();
  });

  afterEach(() => {
    wrapper.unmount();
    vi.useRealTimers();
    Reflect.deleteProperty(document, 'execCommand');
  });

  const box = () => wrapper.element as HTMLTextAreaElement;
  const labels = () => list.rows.value.map((row) => row.session.label);
  const active = () => list.active.value?.session.label;

  /** Replaces what is selected, as the browser does for one edit. */
  function edit(text: string, init: InputEventInit = {}): void {
    const caret = box().selectionStart + text.length;
    box().setRangeText(text, box().selectionStart, box().selectionEnd);
    box().setSelectionRange(caret, caret); // happy-dom's setRangeText puts it at the end of the text
    box().dispatchEvent(new InputEvent('input', { inputType: 'insertText', data: text, ...init }));
  }
  /** Types a text, one letter at a time. */
  function type(text: string): void {
    for (const letter of text) edit(letter);
  }
  function backspace(times = 1): void {
    for (let i = 0; i < times; i++) {
      if (box().selectionStart === box().selectionEnd)
        box().setSelectionRange(box().selectionStart - 1, box().selectionStart);
      edit('', { inputType: 'deleteContentBackward', data: null });
    }
  }
  function select(start: number, end = start): void {
    box().setSelectionRange(start, end);
    list.read();
  }
  function press(key: string, init: KeyboardEventInit = {}): boolean {
    const event = new KeyboardEvent('keydown', { key, cancelable: true, ...init });
    box().dispatchEvent(event);
    return event.defaultPrevented;
  }

  it('opens when an @ is typed, narrows, and closes when nothing matches', () => {
    type('Ask ');
    expect(labels()).toEqual([]);
    type('@');
    expect(labels()).toEqual(['Kitchen', 'Kitchen two', 'Garden']);
    type('g');
    expect(labels()).toEqual(['Garden']);
    type('x');
    expect(labels()).toEqual([]);
    backspace();
    expect(labels()).toEqual(['Garden']);
  });

  it('opens before text that is there, and leaves that text', () => {
    type('say?');
    select(0);
    type('@');
    expect(labels()).toHaveLength(3);
    press('Enter');
    expect(box().value).toBe('@Kitchen say?');
  });

  it('stays closed for an email address and after a space', () => {
    type('anna@');
    expect(labels()).toEqual([]);
    type(' @ ');
    expect(labels()).toEqual([]);
  });

  it('stays closed long after a mention', () => {
    sessions.value = sessionsOf('Home visit', 'P01 – kitchen');
    type('@home');
    expect(labels()).toEqual(['Home visit']);
    for (const letter of ' and then P01 – kitchen and home') {
      type(letter);
      if (box().value !== '@home ') expect(labels(), box().value).toEqual([]);
    }
  });

  it('stays closed after a choice, also when a longer label starts with it, until another @', () => {
    type('@kit');
    press('Enter');
    expect(box().value).toBe('@Kitchen ');
    for (const letter of 'two said it was g') {
      type(letter);
      expect(labels(), box().value).toEqual([]);
    }
    type(' @');
    expect(labels()).toHaveLength(3);
  });

  it('Escape closes it until another @ is typed, also after going back to the @', () => {
    type('@k');
    expect(press('Escape')).toBe(true);
    expect(labels()).toEqual([]);
    expect(press('Escape')).toBe(false);
    backspace();
    expect(box().value).toBe('@');
    expect(labels()).toEqual([]);
    backspace();
    type('@');
    expect(labels()).toHaveLength(3);
  });

  it('hides while the caret is elsewhere, text is selected or the box has no focus', () => {
    type('Ask @kit');
    select(2);
    expect(labels()).toEqual([]);
    select(8);
    expect(labels()).toHaveLength(2);
    select(5, 8);
    expect(labels()).toEqual([]);
    select(8);
    box().blur();
    expect(labels()).toEqual([]);
    box().focus();
    expect(labels()).toHaveLength(2);
  });

  it('ends when the text is edited elsewhere, and does not open for a mention already there', () => {
    type('Ask @kit');
    select(0);
    type('x');
    select(9);
    expect(labels()).toEqual([]);
  });

  it('does not open for a pasted @', () => {
    edit('@', { inputType: 'insertFromPaste' });
    expect(labels()).toEqual([]);
    type('k');
    expect(labels()).toEqual([]);
  });

  it('ends when the draft changes without typing', async () => {
    type('@');
    await nextTick();
    expect(labels()).toHaveLength(3);
    draft.value = '';
    box().value = '';
    await nextTick();
    expect(labels()).toEqual([]);
    edit('@k', { inputType: 'insertFromPaste' });
    expect(labels()).toEqual([]);
  });

  it('waits for an input method to finish', () => {
    edit('@', { inputType: 'insertCompositionText', isComposing: true });
    expect(labels()).toEqual([]);
    // happy-dom's CompositionEvent has no data.
    box().dispatchEvent(Object.assign(new Event('compositionend'), { data: '@' }));
    expect(labels()).toHaveLength(3);
  });

  it('Up and Down move and wrap; the first row is active again when the typing goes on', () => {
    type('@');
    expect(active()).toBe('Kitchen');
    press('ArrowUp');
    expect(active()).toBe('Garden');
    press('ArrowDown');
    press('ArrowDown');
    expect(active()).toBe('Kitchen two');
    sessions.value = sessionsOf('New', 'Kitchen', 'Kitchen two');
    expect(active()).toBe('Kitchen two');
    type('k');
    expect(active()).toBe('Kitchen');
  });

  it('leaves other keys, and keys with a modifier, to the box', () => {
    type('@');
    for (const key of ['Home', 'End', 'PageDown', 'ArrowLeft', 'a']) expect(press(key)).toBe(false);
    for (const key of ['ArrowDown', 'Enter', 'Tab', 'Escape']) {
      expect(press(key, { shiftKey: true })).toBe(false);
      expect(press(key, { ctrlKey: true })).toBe(false);
    }
    expect(active()).toBe('Kitchen');
  });

  it('uses a space that already follows, so there is only one', () => {
    type('Did  say?');
    select(4);
    type('@gar');
    press('Tab');
    expect(box().value).toBe('Did @Garden say?');
  });

  it('inserts with execCommand, which keeps Ctrl+Z', () => {
    const exec = vi.fn(() => true);
    Object.defineProperty(document, 'execCommand', { value: exec, configurable: true });
    type('Did @gar');
    press('Enter');
    expect(exec).toHaveBeenCalledWith('insertText', false, '@Garden ');
    expect([box().selectionStart, box().selectionEnd]).toEqual([4, 8]);
  });

  it('says how many sessions match after a pause, and nothing once closed', async () => {
    const said = async () => {
      await nextTick();
      vi.advanceTimersByTime(ANNOUNCE_MS);
      return list.announcement.value;
    };
    type('@');
    await nextTick();
    vi.advanceTimersByTime(ANNOUNCE_MS - 1);
    expect(list.announcement.value).toBe('');
    type('k');
    await nextTick();
    vi.advanceTimersByTime(ANNOUNCE_MS - 1);
    expect(list.announcement.value).toBe('');
    expect(await said()).toBe('2 sessions match');
    backspace();
    expect(await said()).toBe('3 sessions');
    type('g');
    expect(await said()).toBe('1 session matches');
    press('Escape');
    await nextTick();
    expect(list.announcement.value).toBe('');
  });
});
