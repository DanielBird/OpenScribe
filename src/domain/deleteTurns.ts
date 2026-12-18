// Deleting turns from a transcript for good (DECISIONS.md D77).
import { withoutSpeakers } from './speakers';
import type { TranscriptDoc, Translation } from './transcript';

function withoutKeys(
  record: Readonly<Record<string, string>>,
  keys: ReadonlySet<string>,
): Record<string, string> {
  return Object.fromEntries(Object.entries(record).filter(([key]) => !keys.has(key)));
}

/** The translation without the English of these turns, and without the hashes of their text. */
function withoutTexts(translation: Translation, turnIds: ReadonlySet<string>): Translation {
  const { texts, sourceHashes } = translation;
  return {
    ...translation,
    texts: withoutKeys(texts, turnIds),
    ...(sourceHashes && { sourceHashes: withoutKeys(sourceHashes, turnIds) }),
  };
}

/**
 * The transcript without these turns: their text, words and English go, and so does a speaker whose last turn is among
 * them. A speaker who had none before stays (D69). The turns left keep their ids and objects. Unknown ids are ignored.
 * `null` if none of them is in the transcript, or no turn would be left.
 */
export function deleteTurns(
  doc: TranscriptDoc,
  turnIds: ReadonlySet<string>,
): TranscriptDoc | null {
  const turns = doc.turns.filter((turn) => !turnIds.has(turn.id));
  if (turns.length === doc.turns.length || turns.length === 0) return null;

  const speaking = new Set(turns.map((turn) => turn.speakerId));
  const silenced = new Set(
    doc.turns.map((turn) => turn.speakerId).filter((speakerId) => !speaking.has(speakerId)),
  );
  const { en } = doc.translations;
  return {
    ...doc,
    speakers: silenced.size > 0 ? withoutSpeakers(doc.speakers, silenced) : doc.speakers,
    turns,
    translations: en ? { ...doc.translations, en: withoutTexts(en, turnIds) } : doc.translations,
  };
}
