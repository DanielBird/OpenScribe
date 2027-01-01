// Which turns of an English translation are still current (DECISIONS.md D39). A translation keeps the hash of each
// turn's text as it was translated; a turn whose text has changed since has English that is out of date.
import { hashText } from './hash';
import {
  languageName,
  normalizeLanguage,
  type Translation,
  type TranscriptDoc,
  type Turn,
} from './transcript';

/** The English texts of a translation, and what they were made from. */
export type TranslationTexts = Pick<Translation, 'texts' | 'sourceHashes'>;

/**
 * The original's language as shown beside its English translation: 'German', or '' when it isn't known. Also '' for a
 * translated transcript whose language is English: it holds another language too (DECISIONS.md D68), and 'English'
 * would name both versions.
 */
export function originalLanguageName(doc: TranscriptDoc): string {
  const { languageCode } = doc.result;
  if (doc.translations.en && normalizeLanguage(languageCode) === 'en') return '';
  return languageName(languageCode);
}

/** The glossary terms a translation of `doc` keeps as written: those saved for it (D98), or else those sent with the recording. */
export function termsForTranslation(doc: TranscriptDoc): readonly string[] {
  return doc.translationTerms ?? doc.request.keyterms;
}

/** The hash of each turn's text, by turn id: what a translation of these turns is made from. */
export function turnSourceHashes(turns: readonly Turn[]): Record<string, string> {
  return Object.fromEntries(turns.map((turn) => [turn.id, hashText(turn.text)]));
}

/**
 * The texts of `english` whose turn still has the text they were translated from. A translation without hashes
 * (from before D39) counts as current: all its texts for these turns are kept.
 */
export function currentTexts(
  english: TranslationTexts,
  turns: readonly Turn[],
): Record<string, string> {
  const { texts, sourceHashes } = english;
  const kept: Record<string, string> = {};
  for (const turn of turns) {
    if (!Object.hasOwn(texts, turn.id)) continue;
    if (sourceHashes && sourceHashes[turn.id] !== hashText(turn.text)) continue;
    kept[turn.id] = texts[turn.id]!;
  }
  return kept;
}

/**
 * The English a translation of `doc` starts from: its own for every turn where that is current, since it may have been
 * corrected, then `partial`, what an earlier run that failed had made.
 */
export function resumeTexts(
  doc: TranscriptDoc,
  partial: TranslationTexts | null,
): TranslationTexts {
  const en = doc.translations.en;
  return {
    texts: {
      ...(partial ? currentTexts(partial, doc.turns) : {}),
      ...(en ? currentTexts(en, doc.turns) : {}),
    },
    sourceHashes: turnSourceHashes(doc.turns),
  };
}

/**
 * The turns whose English translation is out of date: translated from a text that has changed since, or never
 * translated. Empty for a transcript without a translation.
 */
export function staleTurnIds(doc: TranscriptDoc): string[] {
  const en = doc.translations.en;
  if (!en) return [];
  const current = currentTexts(en, doc.turns);
  return doc.turns.filter((turn) => !Object.hasOwn(current, turn.id)).map((turn) => turn.id);
}

/**
 * True when some turn has no current English text: never translated, or changed since (DECISIONS.md D39). An English
 * transcript needs it only once it has a translation (D68).
 */
export function needsTranslation(doc: TranscriptDoc): boolean {
  if (!doc.translations.en) return normalizeLanguage(doc.result.languageCode) !== 'en';
  return staleTurnIds(doc).length > 0;
}
