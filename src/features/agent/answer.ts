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

const QUOTE = /<quote\s+ref\s*=\s*(?:"([^"]*)"|'([^']*)')\s*>([\s\S]*?)<\/quote\s*>/gi;
const OPENING = '<quote';

/**
 * While streaming, the text up to an unfinished quote tag: a `<quote …` that hasn't closed yet, or the start of
 * one at the very end (`<quo`). It shows once it closes.
 */
function settledText(text: string): string {
  const lower = text.toLowerCase();
  let searchFrom = 0;
  for (const match of text.matchAll(QUOTE)) searchFrom = match.index + match[0].length;
  const open = lower.indexOf(OPENING, searchFrom);
  if (open >= 0) return text.slice(0, open);
  const lastLt = lower.lastIndexOf('<');
  if (lastLt >= searchFrom && OPENING.startsWith(lower.slice(lastLt))) return text.slice(0, lastLt);
  return text;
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
 * The answer as blocks. A quote tag is a block of its own, even in the middle of a paragraph. With
 * `streaming`, an unfinished quote tag at the end is held back until it closes.
 */
export function parseAnswer(
  text: string,
  corpus: CorpusReader,
  opts: { streaming?: boolean } = {},
): AnswerBlock[] {
  const source = opts.streaming ? settledText(text) : text;
  const blocks: AnswerBlock[] = [];
  let at = 0;
  for (const match of source.matchAll(QUOTE)) {
    blocks.push(...parseText(source.slice(at, match.index)));
    blocks.push(quoteBlock(match[1] ?? match[2] ?? '', (match[3] ?? '').trim(), corpus));
    at = match.index + match[0].length;
  }
  blocks.push(...parseText(source.slice(at)));
  return blocks;
}
