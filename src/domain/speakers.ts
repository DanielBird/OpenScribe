// The transcript's speakers: their default names, and merging those who are one person. An engine can report one person
// as several speakers; the user gives them one name under Speakers, then merges them (DECISIONS.md D72). In a session
// made from several recordings, the user says who is who (D92).
import { defaultSpeakerLabel, type Speaker, type TranscriptDoc } from './transcript';

/** 1-based: the speaker's number when the transcript was made. Their default name and colour go by it. */
export function speakerNumber(speaker: Speaker, index: number): number {
  return speaker.number ?? index + 1;
}

/** "Speaker 3": the name of the speaker at `index` in the list until the user gives them one. */
export function defaultNameOf(speaker: Speaker, index: number): string {
  return defaultSpeakerLabel(speakerNumber(speaker, index) - 1);
}

/**
 * The speakers without those in `removed`. The others keep their number, and so their default name and colour: one who
 * moves up the list gets it written down.
 */
export function withoutSpeakers(
  speakers: readonly Speaker[],
  removed: ReadonlySet<string>,
): Speaker[] {
  return speakers
    .map((speaker, index) => ({ speaker, number: speakerNumber(speaker, index) }))
    .filter(({ speaker }) => !removed.has(speaker.id))
    .map(({ speaker, number }, index) =>
      speakerNumber(speaker, index) === number ? speaker : { ...speaker, number },
    );
}

/** Names that differ only in case or spaces are the same. Accents count: Zoe and Zoë are two names. */
function nameKey(label: string): string {
  return label.normalize('NFC').trim().replace(/\s+/g, ' ').toLowerCase();
}

/** The speakers who share a name, a group for each such name, in list order. */
export function sharedNames(speakers: readonly Speaker[]): Speaker[][] {
  const groups = new Map<string, Speaker[]>();
  for (const speaker of speakers) {
    const key = nameKey(speaker.label);
    const group = groups.get(key);
    if (group) group.push(speaker);
    else groups.set(key, [speaker]);
  }
  return [...groups.values()].filter((group) => group.length > 1);
}

/** What it takes to undo a merge. Kept in memory only. */
export interface MergeUndo {
  docId: string;
  /** What was merged: the speakers of one name (D72), or those the user matched across recordings (D92). */
  by: 'name' | 'match';
  /** The speakers before the merge. */
  speakers: readonly Speaker[];
  /** The speakers the merge removed → who has their turns now. */
  into: ReadonlyMap<string, string>;
  /** The names right after the merge, of those who got the turns. */
  labels: ReadonlyMap<string, string>;
  /** turnId → the speaker it had, for the turns that the merge moved. */
  moved: ReadonlyMap<string, string>;
}

/**
 * Gives the turns of each speaker in `into` to the one they are mapped to, and removes them from the list. `names` are
 * new names for those who stay. The others keep their number, and so their default name and colour. Only the turns that
 * move get new objects.
 */
function giveTurns(
  doc: TranscriptDoc,
  by: MergeUndo['by'],
  into: ReadonlyMap<string, string>,
  names: ReadonlyMap<string, string> = new Map(),
): { doc: TranscriptDoc; undo: MergeUndo } {
  const speakers = withoutSpeakers(doc.speakers, new Set(into.keys())).map((speaker) => {
    const label = names.get(speaker.id);
    return label === undefined ? speaker : { ...speaker, label };
  });

  const moved = new Map<string, string>();
  const turns = doc.turns.map((turn) => {
    const speakerId = into.get(turn.speakerId);
    if (speakerId === undefined) return turn;
    moved.set(turn.id, turn.speakerId);
    return { ...turn, speakerId };
  });

  const kept = new Set(into.values());
  const labels = new Map(speakers.filter((s) => kept.has(s.id)).map((s) => [s.id, s.label]));
  return {
    doc: { ...doc, speakers, turns },
    undo: { docId: doc.id, by, speakers: doc.speakers, into, labels, moved },
  };
}

/** Merges everyone with this speaker's name into the first of them. `null` if nobody shares the name. */
export function mergeSameName(
  doc: TranscriptDoc,
  speakerId: string,
): { doc: TranscriptDoc; undo: MergeUndo } | null {
  const group = sharedNames(doc.speakers).find((g) => g.some((s) => s.id === speakerId));
  const kept = group?.[0];
  if (!group || !kept) return null;
  return giveTurns(doc, 'name', new Map(group.slice(1).map((s) => [s.id, kept.id])));
}

/**
 * Merges the speakers the user says are the same person (DECISIONS.md D92). `matches`: a speaker's id → the earlier
 * speaker they are. A match with someone who isn't earlier in the list is ignored. The earlier one stays, and takes the
 * first name somebody typed for the others if nobody typed one for them. `null` if there is nothing to merge.
 */
export function mergeMatched(
  doc: TranscriptDoc,
  matches: ReadonlyMap<string, string>,
): { doc: TranscriptDoc; undo: MergeUndo } | null {
  const into = new Map<string, string>();
  const names = new Map<string, string>();
  const seen = new Set<string>();
  const named = new Set<string>(); // the speakers with a typed name, their own or one they take
  doc.speakers.forEach((speaker, index) => {
    const match = matches.get(speaker.id);
    // The match is earlier, so it is known already who has its turns.
    const kept = match !== undefined && seen.has(match) ? (into.get(match) ?? match) : undefined;
    seen.add(speaker.id);
    const typed = speaker.label !== defaultNameOf(speaker, index);
    if (kept !== undefined) into.set(speaker.id, kept);
    if (!typed) return;
    if (kept !== undefined && !named.has(kept)) names.set(kept, speaker.label);
    named.add(kept ?? speaker.id);
  });
  return into.size > 0 ? giveTurns(doc, 'match', into, names) : null;
}

/**
 * Takes a merge back, and keeps what has changed since: names, texts, a translation, and turns given to someone else.
 * `null` if `doc` is another transcript, or no longer has that merge in it.
 */
export function undoMerge(doc: TranscriptDoc, undo: MergeUndo): TranscriptDoc | null {
  const now = new Map(doc.speakers.map((s) => [s.id, s.label]));
  if (doc.id !== undo.docId) return null;
  if ([...undo.into].some(([removed, kept]) => now.has(removed) || !now.has(kept))) return null;

  const speakers = undo.speakers.map((speaker) => {
    const label = now.get(speaker.id) ?? speaker.label;
    // A name that the merge itself gave goes back too.
    const unchanged = label === speaker.label || label === undo.labels.get(speaker.id);
    return unchanged ? speaker : { ...speaker, label };
  });
  const turns = doc.turns.map((turn) => {
    const speakerId = undo.moved.get(turn.id);
    return speakerId !== undefined && turn.speakerId === undo.into.get(speakerId)
      ? { ...turn, speakerId }
      : turn;
  });
  return { ...doc, speakers, turns };
}
