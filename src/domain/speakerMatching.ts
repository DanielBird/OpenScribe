// Who is who in a session made from several recordings (DECISIONS.md D92): which speakers the user is asked about, whom each
// can be, and what the answers come to. `mergeMatched` in `speakers.ts` then merges them.
import { fileIndexAt } from './sessionSource';
import { defaultNameOf, sharedNames } from './speakers';
import type { SourceFile, Speaker, TranscriptDoc } from './transcript';

export interface ListedSpeaker {
  speaker: Speaker;
  /** The place in the transcript's list of speakers. */
  index: number;
}

/** The speakers of one recording, in the transcript's order. */
export interface FileSpeakers {
  file: SourceFile;
  speakers: ListedSpeaker[];
}

type Spoken = Pick<TranscriptDoc, 'turns' | 'speakers' | 'source'>;

/**
 * Each speaker under the recording of their first turn, for the recordings that have any. The turns say so, not the ids:
 * a turn can have been given to someone else (D69), and a person matched before is in several recordings. Someone
 * without turns is left out.
 */
export function speakersByFile({ turns, speakers, source }: Spoken): FileSpeakers[] {
  const files = source.files ?? [];
  const firstStart = new Map<string, number>();
  for (const { speakerId, start } of turns) {
    if (!firstStart.has(speakerId)) firstStart.set(speakerId, start);
  }
  const groups = files.map((file): FileSpeakers => ({ file, speakers: [] }));
  speakers.forEach((speaker, index) => {
    const start = firstStart.get(speaker.id);
    if (start !== undefined) groups[fileIndexAt(files, start)]?.speakers.push({ speaker, index });
  });
  return groups.filter((group) => group.speakers.length > 0);
}

/**
 * Whom the user is asked about, by id, with everyone they can be: those shown before them who are also earlier in the
 * transcript's list, as `mergeMatched` needs. The two orders differ only after turns were given to others by hand. Nobody in
 * the first recording is asked about, nor someone who can't be anyone.
 */
export function matchQuestions(
  groups: readonly FileSpeakers[],
): ReadonlyMap<string, readonly ListedSpeaker[]> {
  const questions = new Map<string, readonly ListedSpeaker[]>();
  const before: ListedSpeaker[] = [];
  groups.forEach((group, place) => {
    for (const listed of group.speakers) {
      const candidates = before.filter(({ index }) => index < listed.index);
      if (place > 0 && candidates.length > 0) questions.set(listed.speaker.id, candidates);
      before.push(listed);
    }
  });
  return questions;
}

/** Whether there is anything to ask about this transcript. */
export const canMatchSpeakers = (doc: Spoken): boolean =>
  matchQuestions(speakersByFile(doc)).size > 0;

export interface MatchAnswers {
  /** A speaker's id → who they are: never someone who is somebody else themselves. For `mergeMatched`. */
  matches: ReadonlyMap<string, string>;
  /** Whom each speaker asked about can still be. Their match is always one of them. */
  options: ReadonlyMap<string, readonly ListedSpeaker[]>;
}

/**
 * What the user's choices come to. `chosen`: a speaker's id → the one chosen for them. If that one is somebody else in turn, so
 * is this speaker, for as long as that holds: `chosen` itself keeps what was clicked.
 */
export function answersFrom(
  questions: ReadonlyMap<string, readonly ListedSpeaker[]>,
  chosen: ReadonlyMap<string, string>,
): MatchAnswers {
  // In the order shown, so whoever is chosen has been resolved already.
  const matches = new Map<string, string>();
  for (const [id, candidates] of questions) {
    const choice = chosen.get(id);
    if (choice === undefined || !candidates.some(({ speaker }) => speaker.id === choice)) continue;
    matches.set(id, matches.get(choice) ?? choice);
  }
  const options = new Map(
    [...questions].map(([id, candidates]) => [
      id,
      candidates.filter(({ speaker }) => !matches.has(speaker.id)),
    ]),
  );
  return { matches, options };
}

/** Everyone's name, by id. Those who share one get their default name too: "Anna (Speaker 2)". */
export function distinctNames(speakers: readonly Speaker[]): ReadonlyMap<string, string> {
  const shared = new Set(sharedNames(speakers).flat());
  return new Map(
    speakers.map((speaker, index) => [
      speaker.id,
      shared.has(speaker) ? `${speaker.label} (${defaultNameOf(speaker, index)})` : speaker.label,
    ]),
  );
}
