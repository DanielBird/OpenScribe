// Finding the turns that only say "Yeah." or "Mm-hmm.", for Select Fillers on Output (DECISIONS.md D77).
import type { Turn } from './transcript';

/**
 * What a listener says to show they follow, in English and German. Each is a pattern for a whole word or phrase, in lower
 * case. Left out on purpose: words that say no ("no", "uh-uh", "mm-mm"), thanks, and opinions ("exactly", "great").
 */
const FILLERS = [
  // Sounds, however long: "Hmm", "Mm-hmm", "Mhm", "Uh-huh", "Aha", "Ähm".
  'm{2,}',
  'm+-?h+m+',
  'h+m+(?:-h*m+)?',
  'u+h+',
  'u+h+[- ]?h+u+h+',
  'u+m+',
  'e+r+m+',
  'a+h+(?:-h+)?a*',
  'o+h+',
  '[äö]+h+m*',
  // English
  'yes',
  'yeah',
  'yep',
  'yup',
  'ok',
  'okay',
  'right',
  'all ?right',
  'sure',
  'i see',
  // German
  '(?:ja)+',
  'genau',
  'ach ?so',
];
const ONLY_FILLERS = new RegExp(`^(?:(?:${FILLERS.join('|')})(?: |$))+$`, 'u');

/** Lower case, with one space for each run of punctuation and spaces. `?` stays, and so does a hyphen inside a word. */
function bare(text: string): string {
  return text
    .normalize('NFC')
    .toLowerCase()
    .replace(/[\u2010\u2011]/g, '-')
    .replace(/(?:[^\p{L}\p{N}?-]|-(?![\p{L}\p{N}])|(?<![\p{L}\p{N}])-)+/gu, ' ')
    .trim();
}

/** Whether a turn says nothing but fillers: "Yes.", "Okay, yeah." A question ("Okay?") isn't one, as it asks something. */
export function isFiller(text: string): boolean {
  return ONLY_FILLERS.test(bare(text));
}

/** The ids of the turns that say nothing but fillers, in `texts` (a translation, by turn id) or else in the original. */
export function fillerTurnIds(
  turns: readonly Turn[],
  texts?: Readonly<Record<string, string>>,
): string[] {
  return turns.filter((turn) => isFiller(texts?.[turn.id] ?? turn.text)).map((turn) => turn.id);
}
