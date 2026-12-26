import { computed, onBeforeUnmount, ref } from 'vue';
import { writeClipboard } from '../clipboard';

/** How long **Copy** reads "Copied". */
export const COPIED_MS = 1500;

export const COPY_MESSAGES = {
  copied: 'Copied with its citation.',
  fallback: "Couldn't copy automatically. The text is selected: press Ctrl+C to copy it.",
} as const;

/**
 * **Copy** with its feedback, for a list whose items are told apart by a key: "Copied" on one item for a moment, one
 * status line for screen readers, and, when the clipboard refuses, the one text to show selected for Ctrl+C
 * (`fallback`; the component shows and selects it).
 */
export function useCopies() {
  /** The key of the item whose Copy just worked. */
  const copied = ref<string | null>(null);
  /** The item whose text couldn't be copied. */
  const fallback = ref<{ key: string; text: string } | null>(null);
  const status = ref('');
  let timer: ReturnType<typeof setTimeout> | null = null;

  /** Resolves whether the clipboard took it. */
  async function copy(key: string, text: string): Promise<boolean> {
    status.value = '';
    if (await writeClipboard(text)) {
      fallback.value = null;
      copied.value = key;
      status.value = COPY_MESSAGES.copied;
      if (timer !== null) clearTimeout(timer);
      timer = setTimeout(() => (copied.value = null), COPIED_MS);
      return true;
    }
    fallback.value = { key, text };
    status.value = COPY_MESSAGES.fallback;
    return false;
  }

  onBeforeUnmount(() => {
    if (timer !== null) clearTimeout(timer);
  });

  return { copied, fallback, status, copy };
}

/** `useCopies` for a component with one thing to copy. */
export function useCopy() {
  const copies = useCopies();
  return {
    copied: computed(() => copies.copied.value !== null),
    fallback: computed(() => copies.fallback.value?.text ?? null),
    status: copies.status,
    copy: (text: string) => copies.copy('', text),
  };
}
