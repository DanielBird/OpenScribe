import { flushPromises, mount } from '@vue/test-utils';
import { createPinia, setActivePinia } from 'pinia';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { h } from 'vue';
import { RecordingError, type DroppedRecordings } from '../../desktop/recordings';
import FileDrop from './FileDrop.vue';

// The desktop app's Rust side, faked (the web build's tests never reach it).
const recordings = vi.hoisted(() => ({
  chooseRecordings: vi.fn<(multiple: boolean) => Promise<File[]>>(),
  dropListener: null as ((drop: DroppedRecordings) => void) | null,
}));
vi.mock('../../desktop/recordings', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../desktop/recordings')>()),
  chooseRecordings: recordings.chooseRecordings,
  onDragOverWindow: () => () => {},
  onDroppedRecordings: (listener: (drop: DroppedRecordings) => void) => {
    recordings.dropListener = listener;
    return () => {
      recordings.dropListener = null;
    };
  },
}));

describe('FileDrop', () => {
  let wrapper: ReturnType<typeof mount<typeof FileDrop>> | null = null;

  function mountDrop(props: Partial<InstanceType<typeof FileDrop>['$props']> = {}) {
    wrapper = mount(FileDrop, {
      props,
      attachTo: document.body,
    });
    return wrapper;
  }

  const button = (name: string) => wrapper!.findAll('button').find((b) => b.text() === name);
  const fileInput = () => wrapper!.get<HTMLInputElement>('input[type="file"]');

  afterEach(() => {
    wrapper?.unmount();
    wrapper = null;
  });

  it('offers a Choose file button that opens the hidden file input', async () => {
    mountDrop();
    expect(fileInput().attributes('hidden')).toBeDefined();
    expect(fileInput().attributes('accept')).toBe('audio/*,video/*,.m4a,.wma,.mkv,.opus');
    const click = vi.spyOn(fileInput().element, 'click');
    await button('Choose file…')!.trigger('click');
    expect(click).toHaveBeenCalled();
  });

  it('emits the chosen file and resets the input', async () => {
    mountDrop();
    const file = new File(['x'], 'a.mp3', { type: 'audio/mpeg' });
    const input = fileInput().element;
    Object.defineProperty(input, 'files', { configurable: true, value: [file] });
    await fileInput().trigger('change');
    expect(wrapper!.emitted('select')).toEqual([[[file]]]);
    expect(input.value).toBe('');
  });

  it('emits the dropped file', async () => {
    mountDrop();
    const file = new File(['x'], 'b.wav', { type: 'audio/wav' });
    const zone = wrapper!.get('[data-testid="drop-zone"]');
    await zone.trigger('dragenter', { dataTransfer: { types: ['Files'] } });
    expect(zone.classes()).toContain('is-dragging');
    await zone.trigger('drop', { dataTransfer: { types: ['Files'], files: [file] } });
    expect(zone.classes()).not.toContain('is-dragging');
    expect(wrapper!.emitted('select')).toEqual([[[file]]]);
  });

  it('refuses several files dropped together, until one is chosen', async () => {
    setActivePinia(createPinia());
    mountDrop();
    const files = [new File(['x'], 'a.wav'), new File(['y'], 'b.wav')];
    const zone = wrapper!.get('[data-testid="drop-zone"]');
    await zone.trigger('drop', { dataTransfer: { types: ['Files'], files } });
    expect(wrapper!.get('[role="alert"]').text()).toBe('Choose one file.');
    expect(wrapper!.find('details').exists()).toBe(false);
    expect(wrapper!.emitted('select')).toBeUndefined();

    await zone.trigger('drop', { dataTransfer: { types: ['Files'], files: [files[1]] } });
    expect(wrapper!.find('[role="alert"]').exists()).toBe(false);
    expect(wrapper!.emitted('select')).toEqual([[[files[1]]]]);
  });

  it('ignores drags that carry no files', async () => {
    mountDrop();
    const zone = wrapper!.get('[data-testid="drop-zone"]');
    await zone.trigger('dragenter', { dataTransfer: { types: ['text/plain'] } });
    expect(zone.classes()).not.toContain('is-dragging');
  });

  it('stops a file dropped outside the zone from opening in the browser', () => {
    mountDrop();
    const stray = new Event('drop', { cancelable: true });
    window.dispatchEvent(stray);
    expect(stray.defaultPrevented).toBe(true);

    wrapper!.unmount();
    wrapper = null;
    const afterUnmount = new Event('drop', { cancelable: true });
    window.dispatchEvent(afterUnmount);
    expect(afterUnmount.defaultPrevented).toBe(false);
  });

  it('takes up to 20 files together with `multiple`, and none of more', async () => {
    setActivePinia(createPinia());
    mountDrop({ multiple: true });
    expect(fileInput().attributes('multiple')).toBeDefined();
    const files = Array.from({ length: 21 }, (_, i) => new File(['x'], `${i}.wav`));
    const zone = wrapper!.get('[data-testid="drop-zone"]');
    await zone.trigger('drop', { dataTransfer: { types: ['Files'], files } });
    expect(wrapper!.get('[role="alert"]').text()).toBe('Choose up to 20 files.');
    expect(wrapper!.emitted('select')).toBeUndefined();

    await zone.trigger('drop', { dataTransfer: { types: ['Files'], files: files.slice(1) } });
    expect(wrapper!.find('[role="alert"]').exists()).toBe(false);
    expect(wrapper!.emitted('select')).toEqual([[files.slice(1)]]);
  });

  it('shows what the parent puts in the zone, which can choose again', async () => {
    let choose!: () => Promise<void>;
    wrapper = mount(FileDrop, {
      slots: {
        default: (slot: { choose: () => Promise<void> }) => {
          choose = slot.choose;
          return h('p', 'interview.wav');
        },
      },
    });
    expect(wrapper.get('[data-testid="drop-zone"]').text()).toBe('interview.wav');
    const click = vi.spyOn(fileInput().element, 'click').mockImplementation(() => undefined);
    await choose();
    expect(click).toHaveBeenCalledTimes(1);
  });

  describe('compact', () => {
    it('is one line: the prompt and a button', () => {
      mountDrop({ compact: true, prompt: 'Attach the recording.' });
      expect(wrapper!.get('.prompt').text()).toBe('Attach the recording.');
      expect(button('Choose file…')).toBeDefined();
      expect(wrapper!.get('[data-testid="drop-zone"]').classes()).toContain('is-compact');
    });

    it('takes a button label and can leave out the prompt', () => {
      mountDrop({ compact: true, prompt: '', chooseLabel: 'Choose another file…' });
      expect(wrapper!.find('.prompt').exists()).toBe(false);
      expect(button('Choose another file…')).toBeDefined();
    });

    it('emits a chosen or dropped file', async () => {
      mountDrop({ compact: true });
      const file = new File(['x'], 'b.wav', { type: 'audio/wav' });
      await wrapper!
        .get('[data-testid="drop-zone"]')
        .trigger('drop', { dataTransfer: { types: ['Files'], files: [file] } });
      expect(wrapper!.emitted('select')).toEqual([[[file]]]);
    });
  });

  describe('in the desktop app', () => {
    beforeEach(() => {
      vi.stubGlobal('__DESKTOP__', true);
      setActivePinia(createPinia());
      recordings.chooseRecordings.mockReset();
    });

    afterEach(() => vi.unstubAllGlobals());

    const alert = () => wrapper!.find('[role="alert"]');
    const MESSAGE =
      "DeScribe couldn't open this file. Try again, or restart DeScribe if it keeps happening.";

    /** The zone covers 0–100 × 0–100 CSS pixels; happy-dom lays nothing out. */
    function mountOnDesktop(props: Partial<InstanceType<typeof FileDrop>['$props']> = {}) {
      mountDrop(props);
      const zone = wrapper!.get('[data-testid="drop-zone"]').element;
      vi.spyOn(zone, 'getBoundingClientRect').mockReturnValue(new DOMRect(0, 0, 100, 100));
    }

    it('emits the file the Open dialog chose', async () => {
      const file = new File(['x'], 'a.wav');
      recordings.chooseRecordings.mockResolvedValueOnce([file]);
      mountOnDesktop();
      await button('Choose file…')!.trigger('click');
      await flushPromises();
      expect(wrapper!.emitted('select')).toEqual([[[file]]]);
      expect(alert().exists()).toBe(false);
    });

    it("says when the chosen file couldn't be opened, until the next choice", async () => {
      recordings.chooseRecordings
        .mockRejectedValueOnce(new RecordingError("couldn't hand the file to the page: refused"))
        .mockResolvedValueOnce([]);
      mountOnDesktop();
      await button('Choose file…')!.trigger('click');
      await flushPromises();
      expect(alert().text()).toBe(MESSAGE);
      expect(wrapper!.get('details pre').text()).toContain(
        "recording: couldn't hand the file to the page: refused",
      );
      expect(wrapper!.emitted('select')).toBeUndefined();

      await button('Choose file…')!.trigger('click');
      await flushPromises();
      expect(alert().exists()).toBe(false);
    });

    it('refuses several files dropped together, however many', async () => {
      mountOnDesktop();
      const files = [new File(['x'], 'a.wav'), new File(['y'], 'b.wav')];
      recordings.dropListener!({ files, x: 50, y: 50 });
      await flushPromises();
      expect(alert().text()).toBe('Choose one file.');

      recordings.chooseRecordings.mockResolvedValueOnce([]);
      await button('Choose file…')!.trigger('click');
      await flushPromises();
      expect(alert().exists()).toBe(false);

      recordings.dropListener!({ error: new RecordingError('21', 'too-many'), x: 50, y: 50 });
      await flushPromises();
      expect(alert().text()).toBe('Choose one file.');
      expect(wrapper!.emitted('select')).toBeUndefined();
      expect(recordings.chooseRecordings).toHaveBeenCalledWith(false);
    });

    it('says so in the compact picker too', async () => {
      recordings.chooseRecordings.mockRejectedValueOnce(new RecordingError('refused'));
      mountOnDesktop({ compact: true });
      await button('Choose file…')!.trigger('click');
      await flushPromises();
      expect(alert().text()).toBe(MESSAGE);
    });

    it("takes a drop on the zone, says why one couldn't be opened, and ignores drops elsewhere", async () => {
      mountOnDesktop();
      recordings.dropListener!({ error: new RecordingError('refused'), x: 500, y: 500 });
      await flushPromises();
      expect(alert().exists()).toBe(false);

      recordings.dropListener!({ error: new RecordingError('refused'), x: 50, y: 50 });
      await flushPromises();
      expect(alert().text()).toBe(MESSAGE);

      const file = new File(['x'], 'b.wav');
      recordings.dropListener!({ files: [file], x: 50, y: 50 });
      await flushPromises();
      expect(wrapper!.emitted('select')).toEqual([[[file]]]);
      expect(alert().exists()).toBe(false);
    });

    it('ignores drops while a dialog is open, failed ones too', async () => {
      mountOnDesktop({ multiple: true });
      const dialog = document.createElement('dialog');
      document.body.append(dialog);
      dialog.showModal();
      recordings.dropListener!({ files: [new File(['x'], 'a.wav')], x: 50, y: 50 });
      recordings.dropListener!({ error: new RecordingError('refused'), x: 50, y: 50 });
      recordings.dropListener!({ error: new RecordingError('21', 'too-many'), x: 50, y: 50 });
      await flushPromises();
      expect(wrapper!.emitted('select')).toBeUndefined();
      expect(alert().exists()).toBe(false);

      dialog.remove();
      recordings.dropListener!({ error: new RecordingError('21', 'too-many'), x: 50, y: 50 });
      await flushPromises();
      expect(alert().text()).toBe('Choose up to 20 files.');
    });
  });
});
