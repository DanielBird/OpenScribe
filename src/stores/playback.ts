import { defineStore } from 'pinia';
import { computed, onScopeDispose, ref, shallowRef, toRef, watch } from 'vue';
import { matchFiles } from '../domain/fileMatching';
import { findActiveTurnIndex } from '../domain/playback';
import { clockTime, fileIndexAt } from '../domain/sessionSource';
import type { SourceFile } from '../domain/transcript';
import { createPlayer, TO_END, type PlayOptions } from './playback/player';
import { useSettingsStore } from './settings';
import { useTranscriptStore } from './transcript';

export { FRAME_INTERVAL_MS } from './playback/player';

/** Where the attached recording came from: the run itself, or a file attached later (D10). */
export type SourceMatch = 'same-run' | 'matched' | 'mismatch';

export const PLAYBACK_MESSAGES = {
  unplayable: "This file format can't be played in the browser. The transcript is not affected.",
} as const;

/** The player rounds times to a microsecond, so less than this isn't a move. */
const SAME_TIME_SEC = 0.001;

interface AttachedFile {
  file: File;
  match: SourceMatch;
  /** `false` once the browser couldn't play it: known only when it has been in the player. */
  playable: boolean;
}

// Plays the recordings of the current transcript. The audio is never stored: the run's files are attached
// on success, and after a reload the user attaches them again. The <audio> element lives in AudioBar and
// registers here, so a turn click anywhere can seek it. What the element does is in playback/player.ts.
//
// A session of several recordings (D92) plays one file at a time. Everything outside this store is on the transcript's
// running clock; only the player has the file's own time. One recording counts as file 0, whose time is the clock's.
export const usePlaybackStore = defineStore('playback', () => {
  const transcript = useTranscriptStore();
  const settings = useSettingsStore();

  /** The recordings of the transcript, or none for a single one. */
  const files = computed<readonly SourceFile[]>(() => transcript.doc?.source.files ?? []);
  /** The attached files, by their place in the session. Replaced, never changed. */
  const attached = shallowRef<ReadonlyMap<number, AttachedFile>>(new Map());

  /** The place of the file in the player. */
  const fileIndex = ref(0);
  /** On the running clock. */
  const currentTime = ref(0);
  /** The persisted "Follow playback" choice. */
  const followPlayback = toRef(settings, 'followPlayback');
  /** Set when the user goes elsewhere while playing (pauseFollowing); the next turn click or play clears it. */
  const followPaused = ref(false);
  /** No turn is highlighted until the recording has been played or sought. */
  const started = ref(false);

  /** The id of the doc the attached files belong to. */
  let attachedDocId: string | null = null;

  const player = createPlayer({
    started(stretch) {
      started.value = true;
      if (!stretch) followPaused.value = false;
    },
    moved(sec) {
      const now = clockTime(files.value, fileIndex.value, sec);
      // Or a turn just sought could lose its highlight to the one before it.
      if (Math.abs(now - currentTime.value) >= SAME_TIME_SEC) currentTime.value = now;
    },
    ended: runOn,
    unplayable: markUnplayable,
  });

  const attachedFiles = computed<ReadonlySet<number>>(() => new Set(attached.value.keys()));
  /** The files whose turns can be played. */
  const playableFiles = computed<ReadonlySet<number>>(
    () => new Set([...attached.value].filter(([, { playable }]) => playable).map(([i]) => i)),
  );

  // About the file in the player.
  const playable = computed(() => playableFiles.value.has(fileIndex.value));
  const sourceMatch = computed(() => attached.value.get(fileIndex.value)?.match ?? null);
  const playbackError = computed(() =>
    attached.value.get(fileIndex.value)?.playable === false ? PLAYBACK_MESSAGES.unplayable : null,
  );

  const activeTurnId = computed(() => {
    const turns = transcript.doc?.turns;
    if (!turns || !player.url.value || !started.value) return null;
    const turn = turns[findActiveTurnIndex(turns, currentTime.value)];
    // Before a file's first turn, the last one of the file before isn't being played.
    return turn && fileIndexAt(files.value, turn.start) === fileIndex.value ? turn.id : null;
  });

  // --- Attaching ----------------------------------------------------------------------------------

  const startOf = (index: number) => files.value[index]?.start ?? 0;

  function resetState(): void {
    currentTime.value = 0;
    followPaused.value = false;
    started.value = false;
  }

  /** Puts an attached file in the player, at `sec` on the clock. It plays only if `options` are given. */
  function load(index: number, sec = startOf(index), options?: PlayOptions): void {
    const file = attached.value.get(index)?.file;
    if (!file) return;
    fileIndex.value = index;
    currentTime.value = sec;
    player.load(file, sec - startOf(index), options);
  }

  /** Attaches files at their places, in the stead of any already there. */
  function place(added: ReadonlyMap<number, File>, match: SourceMatch): void {
    const entries = [...added].map(([i, file]) => [i, { file, match, playable: true }] as const);
    attached.value = new Map([...attached.value, ...entries]);
    attachedDocId = transcript.doc?.id ?? null;
  }

  function clear(): void {
    player.unload();
    resetState();
    attached.value = new Map();
    fileIndex.value = 0;
    attachedDocId = null;
  }

  /** Attaches the files that were just transcribed, in the session's order (called by the job store on success). */
  function attachFromRun(runFiles: readonly File[]): void {
    if (runFiles.length === 0) return; // or what plays would go on, with its state reset
    resetState();
    place(new Map(runFiles.entries()), 'same-run');
    load(0);
  }

  /**
   * Attaches a recording as the one in the player: the only one, or the file of several that is to be replaced. One whose
   * name or size differs from the transcript's source is attached only if `confirmMismatch` resolves true. Resolves whether
   * it was attached.
   */
  async function attachManual(
    file: File,
    confirmMismatch: () => Promise<boolean>,
  ): Promise<boolean> {
    const doc = transcript.doc;
    if (!doc) return false;
    const index = fileIndex.value;
    const source = files.value[index] ?? doc.source;
    const same = file.name === source.fileName && file.size === source.fileSize;
    if (!same && !(await confirmMismatch())) return false;
    if (transcript.doc?.id !== doc.id) return false; // replaced while the user decided
    resetState();
    place(new Map([[index, file]]), same ? 'matched' : 'mismatch');
    load(index);
    return true;
  }

  /**
   * Attaches recordings of a session of several, chosen in any order. One that can't be played can be tried again.
   * Returns how many places were filled, and the files that aren't part of the session.
   */
  function attachMatching(chosen: readonly File[]): { filled: number; unknown: File[] } {
    const { places, unknown } = matchFiles(
      files.value,
      chosen,
      (index) => !playableFiles.value.has(index),
    );
    if (places.size > 0) {
      place(places, 'matched');
      // Until something is played, the player has the first file there is.
      const index = started.value ? fileIndex.value : Math.min(...attached.value.keys());
      if (player.url.value === null || index !== fileIndex.value || places.has(index)) {
        resetState();
        load(index);
      }
    }
    return { filled: places.size, unknown };
  }

  // Another transcript replaces this one (a new run): its audio no longer applies. A translation or a
  // rename keeps the doc id, and so the audio.
  watch(
    () => transcript.doc?.id ?? null,
    (id) => {
      if (attached.value.size > 0 && id !== attachedDocId) clear();
    },
    { flush: 'sync' },
  );

  // --- Playing ------------------------------------------------------------------------------------

  /** AudioBar registers its element on mount and `null` on unmount. Back on the Output tab, it goes on where it was left. */
  function registerAudioElement(el: HTMLAudioElement | null): void {
    player.setElement(el, currentTime.value - startOf(fileIndex.value));
  }

  function markUnplayable(): void {
    const entry = attached.value.get(fileIndex.value);
    if (!entry?.playable) return;
    attached.value = new Map([...attached.value, [fileIndex.value, { ...entry, playable: false }]]);
  }

  /** The next file from its start, if it is attached. One that can't be played shows why. Returns whether there is one. */
  function runOn(): boolean {
    const next = fileIndex.value + 1;
    if (!attached.value.has(next)) return false;
    load(next, undefined, playableFiles.value.has(next) ? TO_END : undefined);
    return true;
  }

  /** Moves to `sec` on the running clock and, unless `autoplay` is false, plays from there. Resumes following. */
  function seekTo(sec: number, autoplay = true): void {
    if (!player.hasElement() || !playableFiles.value.has(fileIndexAt(files.value, sec))) return;
    followPaused.value = false;
    moveTo(sec, autoplay ? TO_END : undefined);
  }

  /**
   * Plays from `start` to `end` on the running clock, then stops, also at the end of a file. The transcript doesn't follow
   * it. A file that can't be played shows why.
   */
  function playStretch(start: number, end: number): void {
    const index = fileIndexAt(files.value, start);
    if (!player.hasElement() || !playableFiles.value.has(index)) {
      openFile(index);
      return;
    }
    followPaused.value = true;
    moveTo(start, { until: end - startOf(index) });
  }

  /** Puts the player at `sec`, in a file that can be played. Without `options` it plays only if it did. */
  function moveTo(sec: number, options?: PlayOptions): void {
    const index = fileIndexAt(files.value, sec);
    started.value = true;
    if (index !== fileIndex.value) {
      load(index, sec, options ?? (player.playing.value ? TO_END : undefined));
      return;
    }
    const offset = sec - startOf(index);
    // Shorter than its length on the clock, and at its end already: play() would start the file again.
    const pastEnd = files.value.length > 0 && player.isPastEnd(offset);
    player.seek(offset);
    currentTime.value = sec;
    if (!options) return;
    if (!pastEnd) player.play(options);
    else if (options.until === null) runOn(); // a stretch has nothing left to play
  }

  /** Goes to the start of an attached file, playing on if it plays. One that can't be played shows why. */
  function openFile(index: number): void {
    if (!player.hasElement() || !attached.value.has(index)) return;
    if (playableFiles.value.has(index)) {
      seekTo(startOf(index), false);
    } else {
      load(index);
    }
  }

  function togglePlay(): void {
    if (player.hasElement() && playable.value) player.toggle();
  }

  /** Stops following until the next play or turn click: the user wants to read elsewhere. Only while playing. */
  function pauseFollowing(): void {
    if (player.playing.value) followPaused.value = true;
  }

  // Scrolling by hand while the recording plays. Programmatic scrolling (scrollIntoView) fires neither event.
  const onManualScroll = () => pauseFollowing();
  window.addEventListener('wheel', onManualScroll, { passive: true });
  window.addEventListener('touchmove', onManualScroll, { passive: true });

  onScopeDispose(() => {
    window.removeEventListener('wheel', onManualScroll);
    window.removeEventListener('touchmove', onManualScroll);
  });

  return {
    audioUrl: player.url,
    fileIndex,
    attachedFiles,
    playableFiles,
    sourceMatch,
    currentTime,
    playing: player.playing,
    playbackError,
    followPlayback,
    followPaused,
    playable,
    activeTurnId,
    registerAudioElement,
    attachFromRun,
    attachManual,
    attachMatching,
    seekTo,
    playStretch,
    openFile,
    togglePlay,
    pause: player.pause,
    pauseFollowing,
  };
});
