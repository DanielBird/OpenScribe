// The transcript's speakers: their default names, and merging those with the same name (DECISIONS.md D72). An engine
// can report one person as several speakers; the user gives them one name under Speakers, then merges them.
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
  /** The speaker who has all the turns now. */
  keptId: string;
  /** The speakers before the merge. */
  speakers: readonly Speaker[];
  /** turnId → the speaker it had, for the turns that the merge moved. */
  moved: ReadonlyMap<string, string>;
}

/**
 * Gives the turns of everyone with this speaker's name to the first of them, and removes the others from the list. The
 * other speakers keep their number, and so their default name and colour. Only the turns that move get new objects.
 * `null` if nobody shares the name.
 */
export function mergeSameName(
  doc: TranscriptDoc,
  speakerId: string,
): { doc: TranscriptDoc; undo: MergeUndo } | null {
  const group = sharedNames(doc.speakers).find((g) => g.some((s) => s.id === speakerId));
  const kept = group?.[0];
  if (!group || !kept) return null;
  const removed = new Set(group.slice(1).map((s) => s.id));

  const speakers = withoutSpeakers(doc.speakers, removed);

  const moved = new Map<string, string>();
  const turns = doc.turns.map((turn) => {
    if (!removed.has(turn.speakerId)) return turn;
    moved.set(turn.id, turn.speakerId);
    return { ...turn, speakerId: kept.id };
  });

  return {
    doc: { ...doc, speakers, turns },
    undo: { docId: doc.id, keptId: kept.id, speakers: doc.speakers, moved },
  };
}

/**
 * Takes a merge back, and keeps what has changed since: names, texts, a translation, and turns given to someone else.
 * `null` if `doc` is another transcript, or no longer has that merge in it.
 */
export function undoMerge(doc: TranscriptDoc, undo: MergeUndo): TranscriptDoc | null {
  const labels = new Map(doc.speakers.map((s) => [s.id, s.label]));
  if (doc.id !== undo.docId || !labels.has(undo.keptId)) return null;
  if (undo.speakers.every((s) => labels.has(s.id))) return null;

  const speakers = undo.speakers.map((speaker) => {
    const label = labels.get(speaker.id) ?? speaker.label;
    return label === speaker.label ? speaker : { ...speaker, label };
  });
  const turns = doc.turns.map((turn) => {
    const speakerId = undo.moved.get(turn.id);
    return speakerId !== undefined && turn.speakerId === undo.keptId
      ? { ...turn, speakerId }
      : turn;
  });
  return { ...doc, speakers, turns };
}
