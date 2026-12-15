// Joining the transcripts of a recording's parts (Phase 42, decision 15). Pure: no I/O.
//
// Two people joined under one name can't be separated by the user, but two names for one person can be made the same. So
// whenever it isn't clear who a speaker is, they become a new one.
import { MIN_AGREEMENT_SEC, PARTS } from './limits';
import { spanAt, type Part, type Span } from './parts';
import type { ReplyWord, StitchedWord } from './types';

/** The cut stays this far from the ends of the overlap, where a transcript lacks context. */
const CUT_MARGIN_SEC = PARTS.overlapSec / 6;
/** Speech that only one of two transcripts has counts as missed by the other from this length on; less is a difference. */
const MISSED_SEC = 2;

interface Interval {
  start: number;
  end: number;
}

const middle = ({ start, end }: Interval) => (start + end) / 2;
const spoken = (words: readonly Interval[]) => words.reduce((sum, w) => sum + w.end - w.start, 0);

/**
 * Adds a part's words to those before it: cut in the overlap, speakers matched on the lead-in. Where one transcript has
 * nothing in the overlap, the other's words are kept on both sides of the cut.
 */
export function stitch(
  soFar: readonly StitchedWord[],
  part: Part,
  words: readonly ReplyWord[],
  numSpeakers: number | null,
): StitchedWord[] {
  const { clips, main } = inRecording(part, words);
  const cut = part.newFrom === 0 ? 0 : cutAt(soFar, main, part);
  const isEarlier = (word: Interval) => middle(word) < cut;
  const isLater = (word: Interval) => !isEarlier(word);
  const earlier = soFar.filter(isEarlier);
  const later = main.filter(isLater);
  const onlyInReply = missedBy(earlier, main.filter(isEarlier));
  const onlyBefore = missedBy(later, soFar.filter(isLater));
  const leadIn = [...clips, ...main.filter((word) => middle(word) < part.newFrom)];
  const repeated = soFar.filter((word) => part.spans.some((span) => overlaps(span, word)));
  const agreed = agreements(repeated, leadIn);
  const speakers = matchSpeakers(soFar, agreed, [...onlyInReply.flat(), ...later], numSpeakers);
  const named = (words: readonly ReplyWord[]) =>
    words.map((word) => ({ ...word, speaker: speakers.get(word.speaker)! }));
  return [...insert(earlier, onlyInReply.map(named)), ...insert(named(later), onlyBefore)];
}

/**
 * The stretches of `other` that `words`, another transcript of the same audio, has nothing for. Between them `words` says
 * something, so a word whose copy is a little off in time is a stretch of its own, and too short to count.
 */
function missedBy<T extends Interval>(words: readonly Interval[], other: readonly T[]): T[][] {
  const from = Math.min(...other.map((word) => word.start));
  const to = Math.max(...other.map((word) => word.end));
  const near = words.filter((word) => word.end > from && word.start < to);
  const stretches = new Map<number, T[]>();
  for (const word of other) {
    if (near.some((n) => n.end > word.start && n.start < word.end)) continue;
    const before = near.filter((n) => n.start < word.start).length;
    stretches.set(before, [...(stretches.get(before) ?? []), word]);
  }
  return [...stretches.values()].filter((stretch) => spoken(stretch) >= MISSED_SEC);
}

/** `words` with each stretch, which none of them overlaps, at its time. */
function insert<T extends Interval>(words: readonly T[], stretches: readonly T[][]): T[] {
  const result = [...words];
  for (const stretch of stretches) {
    const next = result.findIndex((word) => word.start >= stretch[0]!.start);
    result.splice(next === -1 ? result.length : next, 0, ...stretch);
  }
  return result;
}

const overlaps = ({ recordingStart, length }: Span, word: Interval) =>
  recordingStart !== null && word.end > recordingStart && word.start < recordingStart + length;

/** The words at their times in the recording: those of the clips, and those of the overlap and the new audio. */
function inRecording(part: Part, words: readonly ReplyWord[]) {
  const clips: ReplyWord[] = [];
  const main: ReplyWord[] = [];
  for (const word of words) {
    const span = spanAt(part, middle(word));
    if (!span || span.recordingStart === null) continue;
    const shift = span.recordingStart - span.partStart;
    const moved = {
      ...word,
      start: Math.max(0, word.start + shift),
      end: Math.max(0, word.end + shift),
    };
    (span === part.spans.at(-1) ? main : clips).push(moved);
  }
  return { clips, main };
}

/** The middle of the longest pause in both transcripts; without one, the end of a word near the overlap's middle. */
function cutAt(soFar: readonly Interval[], main: readonly Interval[], part: Part): number {
  const from = (part.spans.at(-1)!.recordingStart ?? 0) + CUT_MARGIN_SEC;
  const to = part.newFrom - CUT_MARGIN_SEC;
  const inside = (word: Interval) => word.end > from && word.start < to;
  const earlier = soFar.filter(inside);
  const said = [...earlier, ...main.filter(inside)].sort((a, b) => a.start - b.start);

  let pause: Interval = { start: from, end: from };
  let quietSince = from;
  for (const next of [...said, { start: to, end: to }]) {
    if (next.start - quietSince > pause.end - pause.start) {
      pause = { start: quietSince, end: next.start };
    }
    quietSince = Math.max(quietSince, next.end);
  }
  if (pause.end > pause.start) return middle(pause);

  const centre = (from + to) / 2;
  return earlier
    .map((word) => word.end)
    .reduce((best, end) => (Math.abs(end - centre) < Math.abs(best - centre) ? end : best), from);
}

type Label = number | null;

/** How long a label of the reply and a speaker of the transcript talk at the same times. */
interface Agreement {
  label: Label;
  speaker: number;
  sec: number;
}

/** Which speaker of the transcript each label of the reply is. */
function matchSpeakers(
  soFar: readonly StitchedWord[],
  agreed: readonly Agreement[],
  kept: readonly ReplyWord[],
  numSpeakers: number | null,
): Map<Label, number> {
  const known = new Set(soFar.map((word) => word.speaker));
  const found = new Map<Label, number>();
  const taken = new Set<number>();
  const match = (label: Label, speaker: number) => {
    found.set(label, speaker);
    taken.add(speaker);
  };

  for (const { label, speaker } of agreed) {
    if (!found.has(label) && !taken.has(speaker)) match(label, speaker);
  }

  // Only labels that end up in the transcript need a speaker.
  const unknown = [...new Set(kept.map((word) => word.speaker))].filter((l) => !found.has(l));
  const unheard = [...known].filter((speaker) => !taken.has(speaker));
  const everyoneKnown = numSpeakers !== null && known.size >= numSpeakers;
  // A label that agrees with somebody already matched is a second label for them, not the one nobody was heard as.
  const isSecond = agreed.some(({ label }) => label === unknown[0]);
  if (everyoneKnown && unknown.length === 1 && unheard.length === 1 && !isSecond) {
    match(unknown[0]!, unheard[0]!);
    return found;
  }
  let next = known.size === 0 ? 0 : Math.max(...known) + 1;
  for (const label of unknown) match(label, next++);
  return found;
}

/**
 * The labels and speakers who agree in the lead-in, the longest agreement first. A label counts for a speaker only if at
 * least half of what it says there is theirs. `repeated` are the words the lead-in plays again.
 */
function agreements(repeated: readonly StitchedWord[], leadIn: readonly ReplyWord[]): Agreement[] {
  const byLabel = new Map<Label, Map<number, number>>();
  const said = new Map<Label, number>();
  for (const word of leadIn) {
    said.set(word.speaker, (said.get(word.speaker) ?? 0) + word.end - word.start);
    for (const other of repeated) {
      const sec = Math.min(word.end, other.end) - Math.max(word.start, other.start);
      if (sec <= 0) continue;
      const speakers = byLabel.get(word.speaker) ?? new Map<number, number>();
      speakers.set(other.speaker, (speakers.get(other.speaker) ?? 0) + sec);
      byLabel.set(word.speaker, speakers);
    }
  }
  return [...byLabel]
    .flatMap(([label, speakers]) =>
      [...speakers]
        .filter(([, sec]) => sec >= MIN_AGREEMENT_SEC && sec >= said.get(label)! / 2)
        .map(([speaker, sec]) => ({ label, speaker, sec })),
    )
    .sort((a, b) => b.sec - a.sec);
}
