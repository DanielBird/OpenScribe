// A few lines of what a speaker says, to recognise them by (DECISIONS.md D92).
import type { Turn } from './transcript';

const MAX_LINES = 3;
const MIN_WORDS = 8;
/** In characters (code points). */
const MAX_LENGTH = 160;
/** As much of a turn as is looked at, in UTF-16 units: plenty for both limits above, and a turn can be very long. */
const LOOKED_AT = 1000;

/** Also finds the words of a language that puts no spaces between them. */
const WORDS = new Intl.Segmenter('und', { granularity: 'word' });

export interface SampleLine {
  /** The turn's place on the transcript's clock, in seconds. */
  start: number;
  end: number;
  text: string;
  /** `text` is the turn's English, not what was said. */
  english: boolean;
}

function hasEnoughWords(text: string): boolean {
  let words = 0;
  for (const { isWordLike } of WORDS.segment(text.slice(0, LOOKED_AT))) {
    if (isWordLike && ++words === MIN_WORDS) return true;
  }
  return false;
}

/** The text, or its start up to the end of a word, with "…". */
function shortened(text: string): string {
  const start = Array.from(text.slice(0, LOOKED_AT));
  if (start.length <= MAX_LENGTH) return text;
  let kept = '';
  let length = 0;
  for (const { segment } of WORDS.segment(text.slice(0, LOOKED_AT))) {
    length += Array.from(segment).length;
    if (length > MAX_LENGTH) break;
    kept += segment;
  }
  kept = kept.replace(/[\s\p{P}]+$/u, '');
  return `${kept || start.slice(0, MAX_LENGTH).join('')}…`; // one word can be longer than that
}

/**
 * Up to three lines of a speaker, in the order they were said: their first turns of at least eight words, or their longest
 * if there are none. `english` (turn id → text) is shown instead of the original where a turn has it.
 */
export function sampleLines(
  turns: readonly Turn[],
  speakerId: string,
  english?: Readonly<Record<string, string>>,
): SampleLine[] {
  const own = turns
    .filter((turn) => turn.speakerId === speakerId)
    .map(({ id, start, end, text }): SampleLine => {
      const translated = english?.[id];
      return { start, end, text: translated ?? text, english: translated !== undefined };
    });

  let lines: SampleLine[] = [];
  for (const line of own) {
    if (lines.length === MAX_LINES) break;
    if (hasEnoughWords(line.text)) lines.push(line);
  }
  if (lines.length === 0) {
    const longest = new Set(
      [...own].sort((a, b) => b.text.length - a.text.length).slice(0, MAX_LINES),
    );
    lines = own.filter((line) => longest.has(line));
  }
  return lines.map((line) => ({ ...line, text: shortened(line.text) }));
}
