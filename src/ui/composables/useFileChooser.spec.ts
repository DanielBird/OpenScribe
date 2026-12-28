import { flushPromises } from '@vue/test-utils';
import { createPinia, setActivePinia } from 'pinia';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { effectScope, shallowRef, type EffectScope } from 'vue';
import { RecordingError } from '../../desktop/recordings';
import { useFileChooser } from './useFileChooser';

const chooseRecordings = vi.hoisted(() => vi.fn<(multiple: boolean) => Promise<File[]>>());
vi.mock('../../desktop/recordings', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../desktop/recordings')>()),
  chooseRecordings,
  onDragOverWindow: () => () => {},
}));

const file = (name: string) => new File(['x'], name);

describe('useFileChooser', () => {
  let scope: EffectScope;

  beforeEach(() => {
    setActivePinia(createPinia());
    chooseRecordings.mockReset();
  });
  afterEach(() => {
    scope.stop();
    vi.unstubAllGlobals();
  });

  function setup({ multiple = true, room = 20 } = {}) {
    const onFiles = vi.fn<(files: File[]) => void>();
    const input = document.createElement('input');
    scope = effectScope();
    const chooser = scope.run(() =>
      useFileChooser({
        input: shallowRef(input),
        multiple: () => multiple,
        room: () => room,
        onFiles,
      }),
    )!;
    return { onFiles, input, message: () => chooser.failure.value?.userMessage, ...chooser };
  }

  it('takes a choice whole, or none of it when there is no room for all', () => {
    const { take, onFiles, message } = setup({ room: 1 });
    take({ files: [file('a'), file('b')] });
    expect(message()).toBe('Choose up to 20 files.');
    expect(onFiles).not.toHaveBeenCalled();
    const only = file('a');
    take({ files: [only] });
    expect(message()).toBeUndefined();
    expect(onFiles.mock.calls).toEqual([[[only]]]);
  });

  describe('in the desktop app', () => {
    beforeEach(() => vi.stubGlobal('__DESKTOP__', true));

    /** An Open dialog that hands its files over when told to. */
    function slowChoice() {
      let finish!: (files: File[]) => void;
      chooseRecordings.mockReturnValueOnce(new Promise((resolve) => (finish = resolve)));
      return (files: File[]) => {
        finish(files);
        return flushPromises();
      };
    }

    it('says the same when Rust refuses too many as when there is no room', async () => {
      const { choose, onFiles, message } = setup({ room: 1 });
      chooseRecordings.mockRejectedValueOnce(new RecordingError('21', 'too-many'));
      await choose();
      const refusedByRust = message();
      chooseRecordings.mockResolvedValueOnce([file('a'), file('b')]);
      await choose();
      expect([refusedByRust, message()]).toEqual(Array(2).fill('Choose up to 20 files.'));
      expect(onFiles).not.toHaveBeenCalled();
    });

    it('drops a choice that arrives after its owner is gone, failed or not', async () => {
      const { choose, onFiles, failure } = setup();
      const finish = slowChoice();
      void choose();
      let fail!: (cause: Error) => void;
      chooseRecordings.mockReturnValueOnce(new Promise((_, reject) => (fail = reject)));
      void choose();
      scope.stop();
      await finish([file('a')]);
      fail(new RecordingError('refused'));
      await flushPromises();
      expect(onFiles).not.toHaveBeenCalled();
      expect(failure.value).toBeNull();
    });

    it('lets a later choice win over a slower one, but not a later one that was cancelled', async () => {
      const { choose, onFiles } = setup();
      const finishSlow = slowChoice();
      void choose();
      chooseRecordings.mockResolvedValueOnce([]); // cancelled
      await choose();
      const slow = [file('slow')];
      await finishSlow(slow);
      expect(onFiles.mock.calls).toEqual([[slow]]);

      const finishSlower = slowChoice();
      void choose();
      const later = [file('later')];
      chooseRecordings.mockResolvedValueOnce(later);
      await choose();
      await finishSlower([file('slower')]);
      expect(onFiles.mock.calls).toEqual([[slow], [later]]);
    });
  });
});
