// A summary's quotes as cards (PROJECTS.md §5.5, DECISIONS.md T13): each checked against the transcript as it is now,
// in the transcript's own words when found, with the citation **Copy** puts on the clipboard. The reading view and the
// editor's quotes (Phase 46) show the same cards.
import type { InjectionKey } from 'vue';
import { formatCitation, type CitationParts } from '../../domain/corpus/citation';
import { checkQuote, type QuoteCheck } from '../../domain/corpus/quoteCheck';
import { englishText, isEnglishSession, type SessionText } from '../../domain/corpus/sessionText';
import type { SummaryQuote } from '../../domain/summary';

/** What a QuoteCard shows for a quote. */
export interface QuoteCardData {
  text: string;
  check: QuoteCheck['status'];
  speaker: string | null;
  start: number | null;
  translatedFrom: string | null;
  citation: string | null;
  at: { sessionId: string; turnId: string } | null;
}

/** The card for a quote, given to the editor's quotes (QuoteNode.vue). */
export const QUOTE_CARD: InjectionKey<(quote: SummaryQuote) => QuoteCardData | null> =
  Symbol('quoteCard');

/** The session a summary is of: its id and title (for **Open** and the citation), and its text. */
export interface QuoteSession {
  sessionId: string;
  title: string;
  text: SessionText;
}

/** The cards of a session's quotes. */
export function useQuoteCards(session: () => QuoteSession | null) {
  function cardOf(quote: SummaryQuote): QuoteCardData | null {
    const s = session();
    if (!s) return null;
    const t = s.text;
    const turn = t.turns.find((candidate) => candidate.id === quote.turnId);
    const english = turn ? englishText(t, turn) : null;
    const check = english !== null ? checkQuote(english, quote.text) : null;
    const shown = check?.status === 'verified' ? check.sourceText : quote.text;
    const speaker = turn
      ? (t.speakers.find((sp) => sp.id === turn.speakerId)?.label ?? turn.speakerId)
      : null;
    const start = turn?.start ?? null;
    const translatedFrom = turn && turn.en !== null && !isEnglishSession(t) ? t.languageCode : null;
    const parts: CitationParts | null =
      check?.status === 'verified' && speaker !== null && start !== null
        ? { text: shown, speakerLabel: speaker, start, sessionTitle: s.title, translatedFrom }
        : null;
    return {
      text: shown,
      check: check?.status ?? 'not_found',
      speaker,
      start,
      translatedFrom,
      citation: parts ? formatCitation(parts) : null,
      at: turn ? { sessionId: s.sessionId, turnId: turn.id } : null,
    };
  }

  /** An entry's quotes as cards, keyed for a list. */
  function quoteCards(quotes: readonly SummaryQuote[]) {
    return quotes.flatMap((quote, i) => {
      const card = cardOf(quote);
      return card ? [{ key: `${quote.turnId}-${i}`, ...card }] : [];
    });
  }

  return { cardOf, quoteCards };
}
