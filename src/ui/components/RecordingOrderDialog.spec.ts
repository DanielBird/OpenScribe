import { flushPromises, mount, type VueWrapper } from '@vue/test-utils';
import { createPinia, setActivePinia } from 'pinia';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { RecordingError } from '../../desktop/recordings';
import { newRecording, type ChosenRecording } from '../../stores/recording';
import { probedRecording } from '../../testing/recording';
import RecordingOrderDialog from './RecordingOrderDialog.vue';

const probeDuration = vi.hoisted(() => vi.fn<() => Promise<number | null>>());
vi.mock('../../media/probeDuration', () => ({ probeDuration }));
const chooseRecordings = vi.hoisted(() => vi.fn<(multiple: boolean) => Promise<File[]>>());
vi.mock('../../desktop/recordings', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../desktop/recordings')>()),
  chooseRecordings,
  onDragOverWindow: () => () => {},
}));

const wav = (name: string) => new File(['x'], name, { type: 'audio/wav' });
const part = (name: string, durationSec = 5) => probedRecording(wav(name), durationSec);

describe('RecordingOrderDialog', () => {
  let wrapper: VueWrapper | null = null;

  beforeEach(() => {
    localStorage.clear();
    setActivePinia(createPinia());
    probeDuration.mockReset().mockResolvedValue(5);
    chooseRecordings.mockReset();
  });
  afterEach(() => {
    wrapper?.unmount();
    wrapper = null;
    vi.unstubAllGlobals();
    document.body.innerHTML = '';
  });

  async function open(
    recordings: ChosenRecording[] = ['a', 'b', 'c'].map((n) => part(`${n}.wav`)),
    name = '',
  ) {
    wrapper = mount(RecordingOrderDialog, {
      props: { recordings, name },
      attachTo: document.body,
    });
    await flushPromises();
    return wrapper;
  }

  const names = () => wrapper!.findAll('.file-name').map((el) => el.text());
  const button = (name: string) =>
    wrapper!.findAll('button').find((b) => (b.attributes('aria-label') ?? b.text()) === name)!;
  const nameField = () => wrapper!.get<HTMLInputElement>('input:not([type="file"])');
  const heard = () => wrapper!.findAll('[role="status"]').map((el) => el.text());
  const focused = () =>
    document.activeElement?.getAttribute('aria-label') ??
    document.activeElement?.textContent?.trim();
  const press = async (name: string) => {
    (button(name).element as HTMLElement).focus();
    await button(name).trigger('click');
    await flushPromises();
  };
  const addFiles = async (files: File[]) => {
    const input = wrapper!.get<HTMLInputElement>('input[type="file"]');
    Object.defineProperty(input.element, 'files', { value: files, configurable: true });
    await input.trigger('change');
    await flushPromises();
  };
  const handedOver = async () => {
    await wrapper!.get('form').trigger('submit');
    const [recordings, name] = wrapper!.emitted<[ChosenRecording[], string]>('done')![0]!;
    return { files: recordings.map((r) => r.file.name), name };
  };

  it('moves a file with its buttons, keeps the focus on them, and says where it is', async () => {
    await open();
    await press('Move c.wav up');
    expect(names()).toEqual(['a.wav', 'c.wav', 'b.wav']);
    expect(focused()).toBe('Move c.wav up');
    expect(heard()[0]).toBe('c.wav, 2 of 3');
    await press('Move c.wav up');
    expect(names()).toEqual(['c.wav', 'a.wav', 'b.wav']);
    expect(heard()[0]).toBe('c.wav, 1 of 3');

    // At the end of the list the button does nothing, but keeps the focus.
    expect(button('Move c.wav up').attributes('aria-disabled')).toBe('true');
    await press('Move c.wav up');
    expect(names()).toEqual(['c.wav', 'a.wav', 'b.wav']);
    expect(focused()).toBe('Move c.wav up');
    await press('Move c.wav down');
    expect(await handedOver()).toEqual({ files: ['a.wav', 'c.wav', 'b.wav'], name: '' });
  });

  it('empties the announcement first, so that the same words are read again', async () => {
    await open([part('a.wav'), part('a.wav')]); // the same name twice
    const region = wrapper!.findAll('[role="status"]')[0]!.element;
    const texts: string[] = [];
    const observer = new MutationObserver(() => texts.push(region.textContent ?? ''));
    await press('Move a.wav down');
    observer.observe(region, { childList: true, characterData: true, subtree: true });
    await press('Move a.wav down');
    observer.disconnect();
    expect(region.textContent).toBe('a.wav, 2 of 2');
    expect(texts.length).toBeGreaterThan(0);
  });

  it('removes files, moves the focus to the next one, and can’t be done with none', async () => {
    await open();
    await press('Remove b.wav');
    expect([names(), focused()]).toEqual([['a.wav', 'c.wav'], 'Remove c.wav']);
    expect(heard()[0]).toBe('b.wav removed, 2 left');
    await press('Remove c.wav');
    expect(focused()).toBe('Remove a.wav');
    await press('Remove a.wav');
    expect(focused()).toBe('Add files…');
    expect(button('Done').attributes('disabled')).toBeDefined();
    expect(wrapper!.emitted()).not.toHaveProperty('cancel');
  });

  it('adds files at the end, sorted among themselves', async () => {
    await open();
    await addFiles([wav('part10.wav'), wav('part2.wav')]);
    expect(names()).toEqual(['a.wav', 'b.wav', 'c.wav', 'part2.wav', 'part10.wav']);
    expect(heard()[0]).toBe('2 files added');
  });

  it('adds none when there would be more than 20, and says so until the next change', async () => {
    await open(Array.from({ length: 19 }, (_, i) => part(`${i}.wav`)));
    await addFiles([wav('x.wav'), wav('y.wav')]);
    expect(names()).toHaveLength(19);
    expect(wrapper!.get('[role="alert"]').text()).toBe('Choose up to 20 files.');
    await press('Remove 0.wav');
    expect(wrapper!.find('[role="alert"]').exists()).toBe(false);
    await addFiles([wav('x.wav'), wav('y.wav')]);
    expect(names()).toHaveLength(20);
  });

  it('names the session after its first file until a name is typed', async () => {
    await open();
    expect(nameField().element.value).toBe('a');
    await press('Move a.wav down');
    expect(nameField().element.value).toBe('b');
    await nameField().setValue('Interview 12.3');
    await press('Move b.wav down');
    expect(nameField().element.value).toBe('Interview 12.3');
    expect((await handedOver()).name).toBe('Interview 12.3');
  });

  it('follows the first file again once the name is left empty', async () => {
    await open(undefined, 'Anna');
    expect(nameField().element.value).toBe('Anna');
    await nameField().setValue('');
    expect(nameField().element.value).toBe(''); // not filled in while typing
    await nameField().trigger('blur');
    expect(nameField().element.value).toBe('a');
    await press('Move a.wav down');
    expect(nameField().element.value).toBe('b');
    expect((await handedOver()).name).toBe('');
  });

  it('asks for no name with one file, and still has it when there are more again', async () => {
    await open([part('a.wav'), part('b.wav')], 'Anna');
    await press('Remove b.wav');
    expect(wrapper!.find('input:not([type="file"])').exists()).toBe(false);
    await addFiles([wav('c.wav')]);
    expect(nameField().element.value).toBe('Anna');
  });

  it('ignores an Enter that is held down from opening it', async () => {
    await open();
    const enter = (repeat: boolean) => {
      const event = new KeyboardEvent('keydown', { key: 'Enter', repeat, cancelable: true });
      nameField().element.dispatchEvent(event);
      return event.defaultPrevented;
    };
    expect([enter(true), enter(false)]).toEqual([true, false]);
  });

  it('is cancelled by Escape, but not by cancelling the file picker inside it', async () => {
    await open();
    wrapper!
      .get('input[type="file"]')
      .element.dispatchEvent(new Event('cancel', { bubbles: true }));
    expect(wrapper!.emitted('cancel')).toBeUndefined();
    await wrapper!.get('dialog').trigger('cancel');
    expect(wrapper!.emitted('cancel')).toHaveLength(1);
  });

  it('shows what is wrong with a file under it, and reads out what is found while it is open', async () => {
    const empty = new File([], 'empty.wav', { type: 'audio/wav' });
    await open([part('long.wav', 11 * 3600), newRecording(empty)]);
    const rows = wrapper!.findAll('.row').map((row) => row.find('.error').text());
    expect(rows[0]).toMatch(/^Error: The recording is too long/);
    expect(rows[1]).toBe('Error: The file is empty. Choose another file.');
    expect(heard()[1]).toBe('empty.wav: The file is empty. Choose another file.');
  });

  describe('in the desktop app', () => {
    beforeEach(() => vi.stubGlobal('__DESKTOP__', true));

    it('keeps the draft when files can’t be handed over', async () => {
      await open();
      await press('Move a.wav down');
      chooseRecordings.mockRejectedValueOnce(new RecordingError('refused', 'recordings'));
      await press('Add files…');
      expect(chooseRecordings).toHaveBeenCalledWith(true);
      expect(wrapper!.get('[role="alert"]').text()).toContain('none were added');
      expect(names()).toEqual(['b.wav', 'a.wav', 'c.wav']);
    });
  });
});
