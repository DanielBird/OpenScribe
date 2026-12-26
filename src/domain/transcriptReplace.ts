// Find and replace in a transcript (Phase 38, DECISIONS.md D59), with the matching in `replace.ts`. The same for a
// summary is in `summaryReplace.ts`.
import {
  findMatches,
  hiddenInWords,
  replaceInText,
  replaceInWords,
  type TextMatch,
} from './replace';
import type { TranscriptDoc, TranscriptVersion } from './transcript';
import { withTurns } from './turnText';

export interface TranscriptReplacement {
  /** The same object when nothing changed. */
  doc: TranscriptDoc;
  /** How many of the matches were replaced. One that already read as the replacement counts; a skipped one doesn't. */
  replaced: number;
}

/**
 * Replaces the matches of `find` in the Original (text and words) or the English. A match that no longer points at
 * `find` is skipped. `'one'` (Replace) changes, in the turn's words, the occurrence with the match's index. `'all'`
 * (Replace all) changes every occurrence in the words of the matches' turns, and in the words of any turn that has more
 * occurrences than its text shows (`hiddenInWords`, e.g. after Edit text), even with no matches at all. Only turns that
 * change get new objects. The English keeps its `sourceHashes`, so a replacement there doesn't make a stale turn
 * current; one in the Original makes those turns' English out of date (D39), as an edit does.
 */
export function replaceInTranscript(
  doc: TranscriptDoc,
  version: TranscriptVersion,
  matches: readonly TextMatch[],
  replacement: string,
  find: string,
  scope: 'one' | 'all',
): TranscriptReplacement {
  if (matches.length === 0 && (scope === 'one' || version === 'en')) return { doc, replaced: 0 };
  const byTurn = new Map<string, TextMatch[]>();
  for (const m of matches) byTurn.set(m.textId, [...(byTurn.get(m.textId) ?? []), m]);
  return version === 'en'
    ? replaceInEnglish(doc, byTurn, replacement, find)
    : replaceInOriginal(doc, byTurn, replacement, find, scope);
}

/** Every match of `find` in `source` now, and those of them that are among `wanted`. */
function check(
  textId: string,
  source: string,
  find: string,
  wanted: readonly TextMatch[],
): { now: TextMatch[]; keep: TextMatch[] } {
  const now = findMatches([{ textId, text: source }], find);
  const keep = now.filter((n) => wanted.some((w) => w.start === n.start && w.end === n.end));
  return { now, keep };
}

function replaceInEnglish(
  doc: TranscriptDoc,
  byTurn: ReadonlyMap<string, readonly TextMatch[]>,
  replacement: string,
  find: string,
): TranscriptReplacement {
  const { en } = doc.translations;
  if (!en) return { doc, replaced: 0 };
  let replaced = 0;
  let texts: Record<string, string> | null = null;
  for (const [turnId, wanted] of byTurn) {
    if (!Object.hasOwn(en.texts, turnId)) continue;
    const source = en.texts[turnId]!;
    const { keep } = check(turnId, source, find, wanted);
    replaced += keep.length;
    const next = replaceInText(source, keep, replacement);
    if (next === source) continue;
    texts ??= { ...en.texts };
    texts[turnId] = next;
  }
  if (!texts) return { doc, replaced };
  return {
    doc: { ...doc, translations: { ...doc.translations, en: { ...en, texts } } },
    replaced,
  };
}

function replaceInOriginal(
  doc: TranscriptDoc,
  byTurn: ReadonlyMap<string, readonly TextMatch[]>,
  replacement: string,
  find: string,
  scope: 'one' | 'all',
): TranscriptReplacement {
  let replaced = 0;
  let changed = false;
  const turns = doc.turns.map((turn) => {
    let text = turn.text;
    let which: 'all' | { index: number; of: number } | null = null;
    const wanted = byTurn.get(turn.id);
    if (wanted) {
      const { now, keep } = check(turn.id, turn.text, find, wanted);
      replaced += keep.length;
      if (keep.length > 0) {
        text = replaceInText(turn.text, keep, replacement);
        which =
          scope === 'one' && keep.length === 1
            ? { index: now.indexOf(keep[0]!), of: now.length }
            : 'all';
      }
    }
    // Replace all also takes the name out of words that the text no longer shows.
    if (!which && scope === 'all' && hiddenInWords(turn.text, turn.words, find) > 0) which = 'all';
    const words = which ? replaceInWords(turn.words, find, replacement, which) : turn.words;
    if (text === turn.text && words === turn.words) return turn;
    changed = true;
    return { ...turn, text, words };
  });
  return { doc: changed ? withTurns(doc, turns) : doc, replaced };
}
