// An answer from the agent, as blocks the chat renders (PROJECTS.md §5.5): its text (`domain/richText.ts`, which never
// becomes HTML) and its quotes, checked against the English text of their turn (T13).
import type { CitationParts } from '../../domain/corpus/citation';
import type { QuoteCheck } from '../../domain/corpus/quoteCheck';
import { checkQuote } from '../../domain/corpus/quoteCheck';
import { parseRef } from '../../domain/corpus/sessionKeys';
import { englishText, isTranslatedSession } from '../../domain/corpus/sessionText';
import { parseText, type TextBlock } from '../../domain/richText';
import { oneLine } from '../../domain/text';
import type { CorpusReader } from './corpus';
import { speakerLabel } from './format';

export type AnswerBlock =
  | TextBlock
  | {
      kind: 'quote';
      ref: string;
      sessionId: string | null;
      /** The quoted turn, when the ref names one that exists. */
      turnId: string | null;
      modelText: string;
      check: QuoteCheck;
      citation: CitationParts | null;
    };

// --- quote tags ---------------------------------------------------------------------------------------------

const OPENING = '<quote';
/** An opening tag: its attributes, or none if it has no `>`. They hold no `<` or blank line, so it ends near its start. */
const OPEN_TAG = /<quote(?![\w-])(?:((?:[^<>\n]|\n(?!\s*\n))*)>)?/gi;
const CLOSE_TAG = /<\/quote\s*>/i;
const REF = /(?:^|\s)ref\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"']+))/i;
const BLANK_LINE = /\n\s*\n/;
/** What a quote that is never closed takes in: its line, or the next one if its own has no words. */
const REST_OF_LINE = /^(?:[^\S\n]*\n)?[^\n]*/;

interface QuoteTag {
  start: number;
  end: number;
  ref: string; // '' without one: the quote is then marked as not found
  words: string;
  /** Not closed, and nothing after it says that it never will be: it may still be being written. */
  open: boolean;
}

/** The `ref` of an opening tag, with any quotation marks or none; other attributes are ignored. */
function refOf(attributes: string): string {
  const match = REF.exec(attributes.replace(/[“”„]/g, '"'));
  return match?.[1] ?? match?.[2] ?? match?.[3] ?? '';
}

/**
 * Every quote tag in the text, however it is written, so that a quote is always checked and never shown as plain text.
 * One that isn't closed before the next one ends with its line.
 */
function quoteTags(text: string): QuoteTag[] {
  const openings = [...text.matchAll(OPEN_TAG)];
  return openings.map((opening, i) => {
    const from = opening.index + opening[0].length;
    const next = openings[i + 1];
    const body = text.slice(from, next?.index);
    const close = CLOSE_TAG.exec(body);
    const words = close ? body.slice(0, close.index) : (REST_OF_LINE.exec(body)?.[0] ?? '');
    return {
      start: opening.index,
      end: from + words.length + (close?.[0].length ?? 0),
      ref: refOf(opening[1] ?? ''),
      words: words.trim(),
      open: !close && !next && !BLANK_LINE.test(body),
    };
  });
}

/** Where the settled text ends: at a quote tag that is still open, or at the start of one at the very end (`<quo`). */
function settledEnd(text: string, last: QuoteTag | undefined): number {
  if (last?.open) return last.start;
  const lastLt = text.lastIndexOf('<');
  const startsTag =
    lastLt >= (last?.end ?? 0) && OPENING.startsWith(text.slice(lastLt).toLowerCase());
  return startsTag ? lastLt : text.length;
}

// --- quotes -------------------------------------------------------------------------------------------------

const NOT_FOUND: QuoteCheck = { status: 'not_found' };

function quoteBlock(ref: string, modelText: string, corpus: CorpusReader): AnswerBlock {
  const parsed = parseRef(ref);
  const session = parsed ? corpus.byKey(parsed.sessionKey) : undefined;
  const turn = session?.text.turns.find((t) => t.id === parsed?.turnId);
  const base = {
    kind: 'quote' as const,
    ref: ref.trim(),
    modelText,
    sessionId: session?.text.sessionId ?? null,
    turnId: turn?.id ?? null,
  };
  const english = session && turn ? englishText(session.text, turn) : null;
  if (!session || !turn || english === null) return { ...base, check: NOT_FOUND, citation: null };

  const check = checkQuote(english, modelText);
  if (check.status !== 'verified') return { ...base, check, citation: null };
  return {
    ...base,
    check,
    citation: {
      text: check.sourceText,
      speakerLabel: speakerLabel(session.text, turn.speakerId),
      start: turn.start,
      sessionTitle: oneLine(session.title),
      translatedFrom: isTranslatedSession(session.text) ? session.text.languageCode : null,
    },
  };
}

/** The blocks with their quotes checked again, against `corpus`: the transcripts may have changed since. */
export function recheckQuotes(blocks: AnswerBlock[], corpus: CorpusReader): AnswerBlock[] {
  if (!blocks.some((b) => b.kind === 'quote')) return blocks;
  return blocks.map((b) => (b.kind === 'quote' ? quoteBlock(b.ref, b.modelText, corpus) : b));
}

/**
 * The answer as blocks. A quote tag is a block of its own, even in the middle of a paragraph. With `unfinished`, the
 * text may stop part-way (it is streaming, or was stopped or cut off), so a quote tag still open at the end is held
 * back: its last word may be half a word.
 */
export function parseAnswer(
  text: string,
  corpus: CorpusReader,
  opts: { unfinished?: boolean } = {},
): AnswerBlock[] {
  const tags = quoteTags(text);
  const end = opts.unfinished ? settledEnd(text, tags.at(-1)) : text.length;
  const blocks: AnswerBlock[] = [];
  let at = 0;
  for (const tag of tags) {
    if (tag.start >= end) break;
    blocks.push(...parseText(text.slice(at, tag.start)));
    if (tag.words) blocks.push(quoteBlock(tag.ref, tag.words, corpus));
    at = tag.end;
  }
  blocks.push(...parseText(text.slice(at, end)));
  return blocks;
}
