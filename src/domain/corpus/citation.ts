// The text that **Copy** puts on the clipboard for a quote (PROJECTS.md §5.5):
//   "I just put them on the charger by the bed." — Anna, 00:41:12, P02 – home visit, Lyon (translated from French)
import { oneLine } from '../text';
import { formatTimestamp, languageName } from '../transcript';
import { isEnglishSession, speakerLabel, type SessionText, type SessionTurn } from './sessionText';

/** What a citation says about the turn it quotes. */
export interface TurnSource {
  speakerLabel: string;
  start: number;
  translatedFrom: string | null; // language code of the original, when the text is a translation
}

export interface CitationParts extends TurnSource {
  text: string;
  sessionTitle: string;
}

/** The source of a turn's English text, or of its own text when it has no English. */
export function turnSource(session: SessionText, turn: SessionTurn): TurnSource {
  return {
    speakerLabel: speakerLabel(session, turn.speakerId),
    start: turn.start,
    translatedFrom: turn.en !== null && !isEnglishSession(session) ? session.languageCode : null,
  };
}

/** One quote with its citation, on one line. */
export function formatCitation(parts: CitationParts): string {
  const translated = parts.translatedFrom
    ? ` (translated from ${languageName(parts.translatedFrom)})`
    : '';
  return (
    `"${oneLine(parts.text)}" — ${oneLine(parts.speakerLabel)}, ${formatTimestamp(parts.start)}, ` +
    `${oneLine(parts.sessionTitle)}${translated}`
  );
}

/** Several quotes, separated by a blank line. */
export function formatCitations(parts: readonly CitationParts[]): string {
  return parts.map(formatCitation).join('\n\n');
}
