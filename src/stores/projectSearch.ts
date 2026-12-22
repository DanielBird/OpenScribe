import { defineStore } from 'pinia';
import { computed, watch } from 'vue';
import { formatCitation } from '../domain/corpus/citation';
import { parseQuery } from '../domain/corpus/query';
import {
  prepareCorpus,
  search as searchCorpus,
  type SearchResult,
  type SessionHits,
} from '../domain/corpus/search';
import { englishText, isEnglishSession } from '../domain/corpus/sessionText';
import { useProjectStore } from './project';

export type SearchOutcome =
  { kind: 'result'; result: SearchResult } | { kind: 'error'; message: string };

/** Sessions per page of search results; **More** loads the next page. */
export const SEARCH_PAGE_SESSIONS = 20;
/** Hits listed per session on a page; **Show all** lists the rest (`searchSession`). */
export const SEARCH_HITS_PER_SESSION = 4;

// Keyword search over the open project's sessions (PROJECTS.md §5.4), and the citations copied from its results. It only
// reads what the project store has loaded.
export const useProjectSearchStore = defineStore('projectSearch', () => {
  const project = useProjectStore();

  /** Rebuilt only when the corpus changes; unchanged sessions are reused (search.ts). */
  const searchable = computed(() => prepareCorpus(project.corpus));
  const sessionById = computed(() => new Map(project.corpus.map((s) => [s.sessionId, s])));

  /**
   * Normalises new sessions for search once the list is painted, so the first query doesn't pay for it (about
   * 300 ms for 300 hours, Phase 14's perf test). Later rebuilds only normalise sessions that are new (search.ts).
   */
  function prepareSearchSoon(): void {
    const prepare = () => void searchable.value;
    if (typeof requestIdleCallback === 'function') requestIdleCallback(prepare, { timeout: 2000 });
    else setTimeout(prepare, 0);
  }

  watch(() => project.corpus, prepareSearchSoon, { immediate: true });

  /** One page of results for a keyword query (PROJECTS.md §5.4), or the query's error message. */
  function search(text: string, offset = 0): SearchOutcome {
    const query = parseQuery(text);
    if (query.kind === 'error') return { kind: 'error', message: query.message };
    return {
      kind: 'result',
      result: searchCorpus(searchable.value, query, {
        field: 'both',
        maxHitsPerSession: SEARCH_HITS_PER_SESSION,
        offset,
        limit: SEARCH_PAGE_SESSIONS,
      }),
    };
  }

  /** Every hit in one session for a keyword query, or `null` if the query is bad or no longer finds the session. */
  function searchSession(text: string, sessionId: string): SessionHits | null {
    const query = parseQuery(text);
    if (query.kind === 'error') return null;
    const result = searchCorpus(searchable.value, query, {
      field: 'both',
      sessionIds: [sessionId],
      maxHitsPerSession: Infinity,
    });
    return result.sessions[0] ?? null;
  }

  /** A session's title: its summary's, or its recording's name until it has a summary. */
  function sessionTitle(sessionId: string): string {
    return (
      project.session(sessionId)?.title ?? sessionById.value.get(sessionId)?.recordingName ?? ''
    );
  }

  function speakerLabel(sessionId: string, speakerId: string): string {
    const text = sessionById.value.get(sessionId);
    return text?.speakers.find((s) => s.id === speakerId)?.label ?? speakerId;
  }

  /**
   * What **Copy** puts on the clipboard for a turn: its whole English text (or the original, without a translation)
   * with its citation. `null` if the turn is gone.
   */
  function citationFor(sessionId: string, turnId: string): string | null {
    const text = sessionById.value.get(sessionId);
    const turn = text?.turns.find((t) => t.id === turnId);
    if (!text || !turn) return null;
    const english = englishText(text, turn);
    return formatCitation({
      text: english ?? turn.text,
      speakerLabel: speakerLabel(sessionId, turn.speakerId),
      start: turn.start,
      sessionTitle: sessionTitle(sessionId),
      translatedFrom: english !== null && !isEnglishSession(text) ? text.languageCode : null,
    });
  }

  return { search, searchSession, sessionTitle, speakerLabel, citationFor };
});
