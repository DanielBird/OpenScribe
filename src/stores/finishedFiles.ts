// The files of a session that are transcribed while others aren't yet, so that none is sent, and paid for, twice
// (DECISIONS.md D92). In memory only. The job store has one of these, and says how long a result is kept.
import { computed, shallowRef } from 'vue';
import type { TranscriptionRequestInfo } from '../domain/transcript';
import type { NormalizedTranscription } from '../providers/transcription/types';

/** All that a result depends on besides its file. The card and the way of signing in aren't part of it. */
export interface Asked extends TranscriptionRequestInfo {
  /** `null` for an engine without the choice. */
  cleanUp: boolean | null;
}

/**
 * Goes over every field there is, so that a new one counts without being named here. The terms' order doesn't count: it can
 * change when colleagues' lists are merged (D97), and means nothing to the engines.
 */
function isSame(a: Asked, b: Asked): boolean {
  const { keyterms, ...options } = a;
  const others = new Set(b.keyterms);
  return (
    keyterms.length === b.keyterms.length &&
    keyterms.every((term) => others.has(term)) &&
    (Object.keys(options) as (keyof typeof options)[]).every((key) => options[key] === b[key])
  );
}

export function createFinishedFiles() {
  /** By the `File` itself. The same one chosen again from the disk is another. */
  const results = shallowRef<ReadonlyMap<File, { asked: Asked; result: NormalizedTranscription }>>(
    new Map(),
  );

  /** The file's result, if it was asked for in the same way. */
  function find(file: File, asked: Asked): NormalizedTranscription | null {
    const known = results.value.get(file);
    return known && isSame(known.asked, asked) ? known.result : null;
  }

  /** How many of `files` are finished, but were asked for in another way: a run would send them again. */
  function countOutdated(files: ReadonlySet<File>, asked: Asked): number {
    return [...files].filter((file) => results.value.has(file) && !find(file, asked)).length;
  }

  /** Remembers the file's result, in place of an earlier one. */
  function remember(file: File, asked: Asked, result: NormalizedTranscription): void {
    results.value = new Map(results.value).set(file, { asked, result });
  }

  /** Forgets every file that isn't in `files`. */
  function keepOnly(files: ReadonlySet<File>): void {
    const kept = [...results.value].filter(([file]) => files.has(file));
    if (kept.length < results.value.size) results.value = new Map(kept);
  }

  function clear(): void {
    keepOnly(new Set());
  }

  return {
    find,
    countOutdated,
    remember,
    keepOnly,
    clear,
    waiting: computed(() => results.value.size > 0),
  };
}
