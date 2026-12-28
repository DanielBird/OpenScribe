// Several recordings of one session → one TranscriptDoc on one running clock (DECISIONS.md D92).
import { buildTranscriptDoc } from './buildTranscriptDoc';
import { buildTurns } from './segmentation';
import type { NormalizedTranscription } from './tokens';
import {
  defaultSpeakerLabel,
  normalizeLanguage,
  type SourceFile,
  type SourceInfo,
  type Speaker,
  type TranscriptDoc,
  type TranscriptionRequestInfo,
  type Turn,
} from './transcript';

/** A file is on the clock for at least this long after its last turn starts, so each time belongs to one file. */
const MIN_AFTER_LAST_START_SEC = 0.001;

export interface TranscribedFile {
  source: SourceInfo;
  result: NormalizedTranscription;
}

/** What one file adds to the languages: what the engine detected, and how much audio it is. */
interface Detected {
  code: string;
  probability: number | null;
  durationSec: number;
}

/**
 * One transcript from the files of a session, two or more, in order. Each file is segmented by itself, so no turn spans
 * two files and no speaker is shared: whether two of them are one person is for the user to say (`mergeMatched`).
 * `name` is the session's.
 */
export function buildJoinedTranscriptDoc(
  name: string,
  files: readonly TranscribedFile[],
  request: TranscriptionRequestInfo,
  deps: { now?: () => Date; uuid?: () => string } = {},
): TranscriptDoc {
  const [first] = files;
  if (!first || files.length < 2) throw new Error('a joined transcript needs two files or more');

  const sources: SourceFile[] = [];
  const speakers: Speaker[] = [];
  const turns: Turn[] = [];
  const spoken: Detected[] = [];
  const silent: Detected[] = [];
  let clock = 0;

  files.forEach(({ source, result }, index) => {
    const own = buildTurns(result.tokens);
    const start = clock;
    const durationSec = lengthOnClock(own.turns, result.audioDurationSec, source.durationSec);
    const speakerId = (id: string) => `f${index + 1}-${id}`;

    sources.push({
      fileName: source.fileName,
      fileSize: source.fileSize,
      mimeType: source.mimeType,
      lastModified: source.lastModified,
      start,
      durationSec,
      providerTranscriptId: result.providerTranscriptId,
    });
    for (const { id } of own.speakers) {
      speakers.push({ id: speakerId(id), label: defaultSpeakerLabel(speakers.length) });
    }
    for (const turn of own.turns) {
      turns.push({
        ...moved(turn, start),
        id: `t${turns.length + 1}`,
        speakerId: speakerId(turn.speakerId),
        words: turn.words.map((word) => moved(word, start)),
      });
    }
    (own.turns.length > 0 ? spoken : silent).push({
      code: result.languageCode,
      probability: result.languageProbability,
      durationSec,
    });
    clock = start + durationSec;
  });

  const envelope = buildTranscriptDoc(
    {
      providerTranscriptId: null, // each file's is in `source.files`
      // What an engine detects in silence means nothing, unless there is nothing else.
      ...joinedLanguage(spoken.length > 0 ? spoken : silent),
      audioDurationSec: clock,
      tokens: [],
    },
    {
      fileName: name,
      fileSize: files.reduce((sum, { source }) => sum + source.fileSize, 0),
      mimeType: '',
      lastModified: first.source.lastModified,
      durationSec: clock,
      files: sources,
    },
    request,
    deps,
  );
  return { ...envelope, speakers, turns };
}

/** The same stretch on the running clock. A negative time counts as the file's start, never as the file before. */
function moved<T extends { start: number; end: number }>(stretch: T, fileStart: number): T {
  return {
    ...stretch,
    start: fileStart + Math.max(0, stretch.start),
    end: fileStart + Math.max(0, stretch.end),
  };
}

/**
 * How much of the clock a file takes: the length the engine reports, or else the probed one, but never less than its
 * words need. A file of unknown length without speech still takes a moment, so that its start is its own.
 */
function lengthOnClock(
  turns: readonly Turn[],
  reported: number | null,
  probed: number | null,
): number {
  const known = [reported, probed].find((sec) => sec !== null && Number.isFinite(sec) && sec > 0);
  return turns.reduce(
    (longest, { start, end }) => Math.max(longest, end, start + MIN_AFTER_LAST_START_SEC),
    Math.max(known ?? 0, MIN_AFTER_LAST_START_SEC),
  );
}

/** The language detected for the most audio, and the lowest probability if it is the only one and each file has one. */
function joinedLanguage(
  files: readonly Detected[],
): Pick<NormalizedTranscription, 'languageCode' | 'languageProbability'> {
  const languages = new Map<string, { code: string; sec: number }>();
  for (const { code, durationSec } of files) {
    const key = normalizeLanguage(code);
    const sec = (languages.get(key)?.sec ?? 0) + durationSec;
    languages.set(key, { code: languages.get(key)?.code ?? code, sec });
  }
  const probabilities = files.map((f) => f.probability).filter((p) => p !== null);
  const certain = languages.size === 1 && probabilities.length === files.length;

  const known = [...languages.values()].filter(({ code }) => code !== '');
  const most = Math.max(...known.map(({ sec }) => sec));
  return {
    languageCode: known.find(({ sec }) => sec === most)?.code ?? '',
    languageProbability: certain ? Math.min(...probabilities) : null,
  };
}
