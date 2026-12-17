// What Find and replace searches and changes: the transcript on Output (Phase 38, DECISIONS.md D59) or a session's
// summary in Analyse (D74). `ReplaceDialog` is the same for both, and knows neither store.
import { hiddenInWords, type TextMatch } from '../../domain/replace';
import { summaryTexts } from '../../domain/summaryReplace';
import { formatTimestamp, type TranscriptVersion } from '../../domain/transcript';
import { useSummaryEditStore } from '../../stores/summaryEdit';
import { useTranscriptStore } from '../../stores/transcript';

/** One text that is searched, and where it is, as the list of matches says it: "Anna", "00:41:12". */
export interface ReplaceText {
  id: string;
  text: string;
  label: string;
  /** '' when the label says enough. */
  detail: string;
}

export interface ReplaceSource {
  /** A line under the dialog's title that says what is searched, when the page doesn't make it clear. */
  note(): string | null;
  /** The texts as they are now, in reading order. */
  texts(): readonly ReplaceText[];
  /** How many times `find` is still saved where no text shows it. Replace all takes those out too. */
  hidden(find: string): number;
  /**
   * Replaces `matches` of `find`, skipping any that no longer point at it, and returns how many were replaced.
   * `'all'` is for the last matches (Replace all, or the only one left), and also takes out the hidden ones.
   */
  replace(
    matches: readonly TextMatch[],
    replacement: string,
    find: string,
    scope: 'one' | 'all',
  ): number;
}

/** The open transcript, in the version on screen. In the English, only the turns that have their own English. */
export function transcriptReplaceSource(version: () => TranscriptVersion): ReplaceSource {
  const transcript = useTranscriptStore();
  return {
    note: () => (version() === 'en' ? 'In the English translation' : null),
    texts() {
      const doc = transcript.doc;
      if (!doc) return [];
      const english = version() === 'en' ? (doc.translations.en?.texts ?? {}) : null;
      const labels = new Map(doc.speakers.map((s) => [s.id, s.label]));
      return doc.turns
        .filter((t) => !english || Object.hasOwn(english, t.id))
        .map((t) => ({
          id: t.id,
          text: english ? english[t.id]! : t.text,
          label: labels.get(t.speakerId) ?? t.speakerId,
          detail: formatTimestamp(t.start),
        }));
    },
    // The Original's words can still have a name that Edit text took out of the text (Phase 38, decision 10).
    hidden(find) {
      if (version() !== 'original') return 0;
      let n = 0;
      for (const turn of transcript.doc?.turns ?? [])
        n += hiddenInWords(turn.text, turn.words, find);
      return n;
    },
    replace: (matches, replacement, find, scope) =>
      transcript.replaceMatches(version(), matches, replacement, find, scope),
  };
}

/** A session's summary, as it is on screen. */
export function summaryReplaceSource(sessionId: () => string): ReplaceSource {
  const edit = useSummaryEditStore();
  return {
    note: () => null,
    texts() {
      const summary = edit.summaryOf(sessionId());
      return summary ? summaryTexts(summary) : [];
    },
    hidden: () => 0,
    replace: (matches, replacement, find) =>
      edit.replaceMatches(sessionId(), matches, replacement, find),
  };
}
