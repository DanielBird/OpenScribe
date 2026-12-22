import { defineStore } from 'pinia';
import { shallowRef } from 'vue';
import { hashParts } from '../domain/hash';
import { briefHash } from '../domain/project';
import { readJson, removeKey, writeJson } from '../storage/local';
import { useProjectStore } from './project';

/** The out-of-date notices dismissed on this computer (D73): project and session → what was out of date with what. */
const DISMISSED_STALE_KEY = 'dismissedStale';

const isStringRecord = (v: unknown): v is Record<string, string> =>
  typeof v === 'object' &&
  v !== null &&
  !Array.isArray(v) &&
  Object.values(v).every((value) => typeof value === 'string');

const readDismissedStale = () => readJson('local', DISMISSED_STALE_KEY, {}, isStringRecord);

// Dismissing a summary's out-of-date notice (DECISIONS.md D73), remembered on this computer.
export const useStaleNoticeStore = defineStore('staleNotice', () => {
  const project = useProjectStore();
  const dismissedStale = shallowRef(readDismissedStale());

  /** What a dismissal holds for: this summary, with the transcript and the brief as they are now. */
  function staleMark(sessionId: string): { key: string; value: string } | null {
    const open = project.project;
    const s = project.session(sessionId);
    if (!open || !s?.summary || s.status !== 'stale') return null;
    return {
      key: `${open.id}/${sessionId}`,
      value: hashParts([s.summary.createdAt, s.text.transcriptHash, briefHash(open.brief)]),
    };
  }

  /** Whether the notice was dismissed and neither the transcript nor the brief has been edited since. */
  function isStaleDismissed(sessionId: string): boolean {
    const mark = staleMark(sessionId);
    return mark !== null && dismissedStale.value[mark.key] === mark.value;
  }

  /** Hides the notice until the next edit. The summary stays out of date (`status`). */
  function dismissStale(sessionId: string): void {
    const mark = staleMark(sessionId);
    if (!mark) return;
    // Read again first, so a dismissal in another window is kept.
    const next = { ...dismissedStale.value, ...readDismissedStale(), [mark.key]: mark.value };
    dismissedStale.value = next;
    writeJson('local', DISMISSED_STALE_KEY, next);
  }

  /** Forgets every dismissal (**Clear saved data**). */
  function forget(): void {
    dismissedStale.value = {};
    removeKey('local', DISMISSED_STALE_KEY);
  }

  return { isStaleDismissed, dismissStale, forget };
});
