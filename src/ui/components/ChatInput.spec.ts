import { mount, type VueWrapper } from '@vue/test-utils';
import { afterEach, describe, expect, it } from 'vitest';
import { nameableSessions } from '../../domain/mentions';
import ChatInput from './ChatInput.vue';

const SESSIONS = nameableSessions(
  [
    { title: 'Kitchen', fileName: 'P07.m4a', respondents: ['Ben Holt'] },
    { title: 'Kitchen two', fileName: 'P08.m4a', respondents: [] },
  ].map((session, i) => ({ ...session, id: `s-${i}`, recordedAt: 0 })),
);

describe('ChatInput', () => {
  let wrapper: VueWrapper | null = null;

  afterEach(() => {
    wrapper?.unmount();
    wrapper = null;
  });

  const show = (running = false) => {
    wrapper = mount(ChatInput, { props: { running, sessions: SESSIONS }, attachTo: document.body });
    return wrapper;
  };
  const box = () => wrapper!.get('textarea');

  it('has a labelled box with the placeholder, and Send', () => {
    show();
    const id = box().attributes('id');
    expect(wrapper!.get(`label[for="${id}"]`).text()).toBe('Question');
    expect(box().attributes('placeholder')).toBe(
      'Ask about the project. Use @ to reference a session.',
    );
    expect(wrapper!.get('button').attributes('aria-label')).toBe('Send');
  });

  it('Enter sends the trimmed question and empties the box', async () => {
    show();
    await box().setValue('  Who charges at night?  ');
    await box().trigger('keydown', { key: 'Enter' });
    expect(wrapper!.emitted('send')).toEqual([['Who charges at night?']]);
    expect((box().element as HTMLTextAreaElement).value).toBe('');
  });

  it('Shift+Enter is a new line, and Enter during IME composition does nothing', async () => {
    show();
    await box().setValue('One');
    await box().trigger('keydown', { key: 'Enter', shiftKey: true });
    await box().trigger('keydown', { key: 'Enter', isComposing: true });
    expect(wrapper!.emitted('send')).toBeUndefined();
  });

  it('Send sends; an empty box sends nothing', async () => {
    show();
    await wrapper!.get('form').trigger('submit');
    expect(wrapper!.emitted('send')).toBeUndefined();
    await box().setValue('Two');
    await wrapper!.get('button').trigger('click');
    await wrapper!.get('form').trigger('submit');
    expect(wrapper!.emitted('send')).toEqual([['Two']]);
  });

  it('while an answer runs, the box stays usable, Enter waits, and Stop stops', async () => {
    show(true);
    expect(box().attributes('disabled')).toBeUndefined();
    await box().setValue('Next question');
    await box().trigger('keydown', { key: 'Enter' });
    expect(wrapper!.emitted('send')).toBeUndefined();
    expect((box().element as HTMLTextAreaElement).value).toBe('Next question');

    const stop = wrapper!.get('button');
    expect(stop.attributes('aria-label')).toBe('Stop');
    expect(stop.attributes('type')).toBe('button');
    await stop.trigger('click');
    expect(wrapper!.emitted('stop')).toHaveLength(1);

    await wrapper!.setProps({ running: false });
    await box().trigger('keydown', { key: 'Enter' });
    expect(wrapper!.emitted('send')).toEqual([['Next question']]);
  });

  it('focus() puts focus in the box', () => {
    show();
    (wrapper!.vm as unknown as { focus(): void }).focus();
    expect(document.activeElement).toBe(box().element);
  });

  describe('naming a session', () => {
    const value = () => box().element.value;
    const list = () => wrapper!.find('[role="listbox"]');
    const rows = () => wrapper!.findAll('[role="option"]');
    const press = (key: string, init: KeyboardEventInit = {}) =>
      box().trigger('keydown', { key, ...init });
    async function type(text: string): Promise<void> {
      box().element.focus();
      for (const letter of text) {
        box().element.setRangeText(letter, value().length, value().length, 'end');
        await box().trigger('input', { inputType: 'insertText', data: letter });
      }
    }

    it('points to the list only while it is open', async () => {
      show();
      expect(box().attributes('aria-autocomplete')).toBe('list');
      await type('Ask ');
      expect(list().exists()).toBe(false);
      expect(box().attributes('aria-controls')).toBeUndefined();
      expect(box().attributes('aria-activedescendant')).toBeUndefined();

      await type('@');
      expect(rows().map((row) => row.text())).toEqual(['Kitchen', 'Kitchen two']);
      expect(box().attributes('aria-controls')).toBe(list().attributes('id'));
      expect(box().attributes('aria-activedescendant')).toBe(rows()[0]!.attributes('id'));
      await press('ArrowDown');
      expect(rows().map((row) => row.attributes('aria-selected'))).toEqual(['false', 'true']);
      expect(box().attributes('aria-activedescendant')).toBe(rows()[1]!.attributes('id'));
    });

    it('shows the file name or respondent only when that is what matched', async () => {
      show();
      await type('@p07');
      expect(rows().map((row) => row.get('.matched').text())).toEqual(['P07.m4a']);
      await press('Escape');
      await type(' @ben');
      expect(rows().map((row) => row.get('.matched').text())).toEqual(['Ben Holt']);
      await press('Escape');
      await type(' @kit');
      expect(wrapper!.find('.matched').exists()).toBe(false);
    });

    it.each(['Enter', 'Tab'])('%s chooses and sends nothing; the next Enter sends', async (key) => {
      show();
      await type('Ask @kit');
      await press(key);
      expect(value()).toBe('Ask @Kitchen ');
      expect(list().exists()).toBe(false); // though "Kitchen two" starts with it
      expect(wrapper!.emitted('send')).toBeUndefined();
      await press('Enter');
      expect(wrapper!.emitted('send')).toEqual([['Ask @Kitchen']]);
      expect(value()).toBe('');
    });

    it('Enter held down chooses but does not send', async () => {
      show();
      await type('@kit');
      await press('Enter');
      const held = new KeyboardEvent('keydown', { key: 'Enter', repeat: true, cancelable: true });
      box().element.dispatchEvent(held);
      expect(held.defaultPrevented).toBe(true);
      expect(wrapper!.emitted('send')).toBeUndefined();
      expect(value()).toBe('@Kitchen ');
    });

    it('Escape closes the list, and Enter then sends what was typed', async () => {
      show();
      await type('@kit');
      await press('Escape');
      expect(list().exists()).toBe(false);
      await press('Enter');
      expect(wrapper!.emitted('send')).toEqual([['@kit']]);
    });

    it('takes no key during IME composition, and Shift+Enter and Shift+Tab do what they did', async () => {
      show();
      await type('@kit');
      for (const init of [{ isComposing: true }, { shiftKey: true }]) {
        for (const key of ['Enter', 'Tab']) {
          const event = new KeyboardEvent('keydown', { key, cancelable: true, ...init });
          box().element.dispatchEvent(event);
          expect(event.defaultPrevented).toBe(false);
        }
      }
      expect(value()).toBe('@kit');
      expect(wrapper!.emitted('send')).toBeUndefined();
    });

    it('with the list closed, Tab leaves the box', async () => {
      show();
      await type('Ask');
      const tab = new KeyboardEvent('keydown', { key: 'Tab', cancelable: true });
      box().element.dispatchEvent(tab);
      expect(tab.defaultPrevented).toBe(false);
    });

    it('a click chooses, and focus stays in the box', async () => {
      show();
      await type('@');
      const down = new MouseEvent('mousedown', { bubbles: true, cancelable: true });
      rows()[1]!.element.dispatchEvent(down);
      expect(down.defaultPrevented).toBe(true);
      await rows()[1]!.trigger('click');
      expect(value()).toBe('@Kitchen two ');
      expect(document.activeElement).toBe(box().element);
    });
  });
});
