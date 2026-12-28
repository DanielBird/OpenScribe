import { defineStore } from 'pinia';
import { ref } from 'vue';
import {
  chooseRecordings,
  onDragOverWindow,
  onDroppedRecordings,
  RecordingError,
} from '../desktop/recordings';
import { ProviderError } from '../providers/errors';

// The desktop app's way of choosing recordings (DECISIONS.md D53): Windows' Open dialog, and files dropped on the
// window, both handed to the page as real Files by Rust so a local transcription can name them. FileDrop uses this
// only when `__DESKTOP__` is true; the web build keeps the browser's own picker and drop.

/**
 * What the user chose or dropped together, or why it was refused: more files than a session takes, or files that couldn't
 * be opened (D41: the detail for Technical details). It's never only some of them.
 */
export type ChosenFiles = { files: File[] } | { tooMany: true } | { error: ProviderError };
/** Recordings dropped on the window, with where they were dropped in CSS pixels from the top left of the page. */
export type DroppedOnWindow = ChosenFiles & { x: number; y: number };

const CANT_OPEN =
  "DeScribe couldn't open this file. Try again, or restart DeScribe if it keeps happening.";
const CANT_OPEN_ALL =
  "DeScribe couldn't open all of these files, so none were added. Try again, or restart DeScribe if it keeps happening.";

function refused(cause: unknown): ChosenFiles {
  const failure = cause instanceof RecordingError ? cause : new RecordingError(String(cause));
  if (failure.reason === 'too-many') return { tooMany: true };
  const message = failure.reason === 'recordings' ? CANT_OPEN_ALL : CANT_OPEN;
  return {
    error: new ProviderError('unknown', message, { detail: `recording: ${failure.detail}` }),
  };
}

export const useDesktopRecordingStore = defineStore('desktopRecording', () => {
  /** A file is being dragged over the window. */
  const dragging = ref(false);
  let listening = false;

  function listen(): void {
    if (!__DESKTOP__ || listening) return;
    listening = true;
    onDragOverWindow((over) => {
      dragging.value = over;
    });
  }

  /** Shows Windows' Open dialog, for one file or for `multiple`. Null if the user cancelled. */
  async function choose(multiple: boolean): Promise<ChosenFiles | null> {
    if (!__DESKTOP__) return null;
    listen();
    try {
      const files = await chooseRecordings(multiple);
      return files.length > 0 ? { files } : null;
    } catch (cause) {
      return refused(cause);
    }
  }

  /** Calls `listener` for the files of each drop on the window. Returns a function that stops it. */
  function onDrop(listener: (drop: DroppedOnWindow) => void): () => void {
    if (!__DESKTOP__) return () => {};
    listen();
    return onDroppedRecordings((drop) =>
      listener('files' in drop ? drop : { ...refused(drop.error), x: drop.x, y: drop.y }),
    );
  }

  return { dragging, choose, onDrop };
});
