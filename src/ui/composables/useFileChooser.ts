import { onScopeDispose, shallowRef, type Ref } from 'vue';
import { MAX_SESSION_FILES } from '../../domain/sessionSource';
import { ProviderError } from '../../providers/errors';
import { useDesktopRecordingStore, type ChosenFiles } from '../../stores/desktopRecording';

/** What the browser's own picker offers. The desktop app's Open dialog has its own list in Rust. */
export const ACCEPTED_FILES = 'audio/*,video/*,.m4a,.wma,.mkv,.opus';

// They have no detail, so no Technical details are shown.
const ONE_FILE = new ProviderError('validation', 'Choose one file.');
const TOO_MANY = new ProviderError('validation', `Choose up to ${MAX_SESSION_FILES} files.`);

/**
 * Choosing recordings, in both builds: the hidden `input` in the browser, Windows' Open dialog in the desktop app
 * (DECISIONS.md D53). A choice is taken whole or refused whole, and `failure` says why until the next one. Bind `onChange`
 * to the input. Files that arrive another way, such as a drop, go through `take`.
 */
export function useFileChooser(options: {
  input: Readonly<Ref<HTMLInputElement | null>>;
  multiple: () => boolean;
  /** How many files can be taken now. */
  room: () => number;
  onFiles: (files: File[]) => void;
}) {
  const desktop = __DESKTOP__ ? useDesktopRecordingStore() : null;
  const failure = shallowRef<ProviderError | null>(null);
  // Choices and drops are numbered as they start, so that a slow one doesn't replace a later one.
  let started = 0;
  let taken = 0;

  function take(chosen: ChosenFiles, number = ++started): void {
    if (number < taken) return;
    taken = number;
    if ('error' in chosen) {
      failure.value = chosen.error;
    } else if ('tooMany' in chosen || chosen.files.length > options.room()) {
      failure.value = options.multiple() ? TOO_MANY : ONE_FILE;
    } else {
      failure.value = null;
      if (chosen.files.length > 0) options.onFiles(chosen.files);
    }
  }

  async function choose(): Promise<void> {
    failure.value = null;
    if (!desktop) {
      options.input.value?.click();
      return;
    }
    const number = ++started;
    const chosen = await desktop.choose(options.multiple());
    if (chosen) take(chosen, number);
  }

  function onChange(): void {
    const el = options.input.value;
    const files = Array.from(el?.files ?? []);
    // Reset so that choosing the same file again still fires `change`.
    if (el) el.value = '';
    if (files.length > 0) take({ files });
  }

  // A choice still under way when its owner is gone does nothing.
  onScopeDispose(() => (taken = Infinity));

  return { failure, take, choose, onChange };
}
