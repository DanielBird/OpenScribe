// Changing what turns say. Every change to the text or words of a transcript's turns goes through `withTurns`, so its
// English is known to be out of date (DECISIONS.md D39, D86).
import { cleanTurnText, type TranscriptDoc, type Turn } from './transcript';
import { turnSourceHashes } from './translation';

/**
 * The transcript with `turns`, whose text or words changed. A translation from before D39 doesn't say what it was made
 * from: it takes the text before this change, as the English counted as current until now, so the change makes those
 * turns' English out of date.
 */
export function withTurns(doc: TranscriptDoc, turns: Turn[]): TranscriptDoc {
  const { en } = doc.translations;
  const translations =
    en && !en.sourceHashes
      ? { ...doc.translations, en: { ...en, sourceHashes: turnSourceHashes(doc.turns) } }
      : doc.translations;
  return { ...doc, turns, translations };
}

/**
 * The transcript with one turn's text replaced, cleaned (DECISIONS.md D19). Only that turn gets a new object. `null` for
 * an unknown turn, and for text that is empty or unchanged once cleaned.
 */
export function withTurnText(
  doc: TranscriptDoc,
  turnId: string,
  text: string,
): TranscriptDoc | null {
  const index = doc.turns.findIndex((t) => t.id === turnId);
  const turn = doc.turns[index];
  const nextText = cleanTurnText(text);
  if (!turn || nextText === '' || nextText === turn.text) return null;

  const turns = doc.turns.slice();
  turns[index] = { ...turn, text: nextText };
  return withTurns(doc, turns);
}
