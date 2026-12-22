// The quote check (PROJECTS.md §5.5, DECISIONS.md T13, D44): is a quote really in a turn? Words are compared as for
// search, so case, accents and punctuation may differ, but every word must be there, in order. An omission is
// marked with an ellipsis, and it mustn't be able to change what was said: each part around it has at least
// `MIN_PART_WORDS` words, and the words it leaves out include no negation. An ellipsis that leaves nothing out is the
// transcript's own ("Well... I don't"), not an omission. A verified quote shows the transcript's own words, never the
// model's.
import { turnSource, type TurnSource } from './citation';
import { wordsWithOffsets, type MatchWord } from './normalize';
import { englishText, type SessionText, type SessionTurn } from './sessionText';

export type QuoteCheck =
  | { status: 'verified'; sourceText: string }
  | { status: 'not_found' }
  /** The words are in the turn, but what is left out between them could change what was said (D44). */
  | { status: 'unsafe_omission' };

const NOT_FOUND: QuoteCheck = { status: 'not_found' };
const UNSAFE_OMISSION: QuoteCheck = { status: 'unsafe_omission' };

/** Words in each part of a quote with an omission, so that single words can't be stitched together. */
export const MIN_PART_WORDS = 3;
/**
 * Negations, as normalised words, that an omission may not leave out. The check only ever runs on a turn's English
 * text, so the list is English. The "t" of "n't" is a word of its own once words split at apostrophes, and
 * `isNegation` finds it.
 */
const NEGATIONS = new Set([
  'not',
  'no',
  'never',
  'nor',
  'neither',
  'none',
  'nobody',
  'nothing',
  'nowhere',
  'cannot',
]);
/** What stands between "don" and "t" in "don't". */
const APOSTROPHE = /^['’ʼ]$/;

const ELLIPSIS = String.raw`\[\s*(?:…|\.{3,})\s*\]|\(\s*(?:…|\.{3,})\s*\)|…|\.{3,}`;
/** Quotation marks, whitespace and ellipses around a quote. An ellipsis there only says it starts or ends mid-sentence. */
const EDGES = new RegExp(
  String.raw`^(?:[\s"'“”„‟«»‘’‚‛‹›]|${ELLIPSIS})+|(?:[\s"'“”„‟«»‘’‚‛‹›]|${ELLIPSIS})+$`,
  'g',
);
const OMISSION = new RegExp(ELLIPSIS);
/** Punctuation that ends a sentence, kept after a quoted run so "…at night?" keeps its question mark. */
const SENTENCE_END = /^[.?!…]+/;

/** The index of the first run of `target` words in `words`, starting at `from`, or -1. */
function findRun(words: readonly MatchWord[], target: readonly string[], from: number): number {
  for (let i = from; i + target.length <= words.length; i++) {
    if (target.every((word, k) => words[i + k]?.word === word)) return i;
  }
  return -1;
}

/** Whether `words[i]` is a negation: one of `NEGATIONS`, or the "t" of "n't". */
function isNegation(words: readonly MatchWord[], i: number, text: string): boolean {
  const word = words[i];
  if (!word) return false;
  if (NEGATIONS.has(word.word)) return true;
  const before = words[i - 1];
  return (
    word.word === 't' &&
    before !== undefined &&
    before.word.endsWith('n') &&
    APOSTROPHE.test(text.slice(before.end, word.start))
  );
}

/** The turn's own text for the words `from` to `to`, with the punctuation that ends their sentence. */
function sourceOf(turnText: string, words: readonly MatchWord[], from: number, to: number): string {
  const start = words[from]?.start ?? 0;
  const end = words[to]?.end ?? start;
  return turnText.slice(start, end + (SENTENCE_END.exec(turnText.slice(end))?.[0].length ?? 0));
}

/**
 * Checks that `quote` appears in `turnText`. If all its words follow each other in the turn, nothing was left out,
 * whatever ellipses it has. Otherwise each part between omission marks (`…`, `...`, `[…]`) must match a run of
 * consecutive words in the turn, in order, and parts that follow each other there count as one. `sourceText` is the
 * turn's own text for each run, joined with ` … `.
 *
 * A quote with an omission is `unsafe_omission` when a run has fewer than `MIN_PART_WORDS` words, or when the
 * words left out include a negation. Each part matches its first run after the one before it, so a part that occurs
 * twice can leave a negation out when a later run of it wouldn't. That quote is then rejected, never wrongly
 * verified.
 */
export function checkQuote(turnText: string, quote: string): QuoteCheck {
  const parts = quote
    .replace(EDGES, '')
    .split(OMISSION)
    .map((part) => wordsWithOffsets(part).map((w) => w.word));
  const quoteWords = parts.flat();
  if (quoteWords.length === 0) return NOT_FOUND;

  const turnWords = wordsWithOffsets(turnText);
  const whole = findRun(turnWords, quoteWords, 0);
  if (whole >= 0) {
    const sourceText = sourceOf(turnText, turnWords, whole, whole + quoteWords.length - 1);
    return { status: 'verified', sourceText };
  }
  if (parts.some((words) => words.length === 0)) return NOT_FOUND;

  /** The runs of turn words the quote is made of, first and last included. */
  const runs: { first: number; last: number }[] = [];
  let unsafe = false;
  for (const words of parts) {
    const previous = runs[runs.length - 1];
    const from = previous ? previous.last + 1 : 0;
    const at = findRun(turnWords, words, from);
    if (at < 0) return NOT_FOUND;
    const last = at + words.length - 1;
    if (previous && at === from) {
      previous.last = last;
      continue;
    }
    // The words this omission leaves out. Words before the first part aren't an omission.
    for (let i = from; previous && i < at && !unsafe; i++) {
      unsafe = isNegation(turnWords, i, turnText);
    }
    runs.push({ first: at, last });
  }
  if (runs.length > 1 && runs.some((run) => run.last - run.first + 1 < MIN_PART_WORDS)) {
    unsafe = true;
  }
  if (unsafe) return UNSAFE_OMISSION;
  const sources = runs.map((run) => sourceOf(turnText, turnWords, run.first, run.last));
  return { status: 'verified', sourceText: sources.join(' … ') };
}

/** Checks `words` against a turn's English text. A turn without one has no quote to find. */
function checkTurn(session: SessionText, turn: SessionTurn, words: string): QuoteCheck {
  const english = englishText(session, turn);
  return english === null ? NOT_FOUND : checkQuote(english, words);
}

export interface TurnQuote {
  /** The quoted turn, also when the quote isn't verified; `null` if the session has no such turn. */
  turn: SessionTurn | null;
  /** What a citation says about the turn; `null` as for `turn`. */
  source: TurnSource | null;
  check: QuoteCheck;
}

/**
 * Finds a quote's turn and checks its words there. Chat answers, summaries and quote cards all go through this, so a
 * quote is verified by the same rules everywhere.
 */
export function quoteInTurn(session: SessionText, turnId: string, words: string): TurnQuote {
  const turn = session.turns.find((t) => t.id === turnId);
  if (!turn) return { turn: null, source: null, check: NOT_FOUND };
  return { turn, source: turnSource(session, turn), check: checkTurn(session, turn, words) };
}

/**
 * The first turn whose English text verifies `text` (a quote typed or pasted by hand, Phase 39), with the
 * transcript's own words; `null` if no turn has them. Turns are tried in order, so a passage said twice goes to the
 * first time it was said.
 */
export function findQuoteTurn(
  session: SessionText,
  text: string,
): { turnId: string; text: string } | null {
  for (const turn of session.turns) {
    const check = checkTurn(session, turn, text);
    if (check.status === 'verified') return { turnId: turn.id, text: check.sourceText };
  }
  return null;
}
