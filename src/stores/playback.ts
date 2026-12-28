import { defineStore } from 'pinia';
import { computed, nextTick, onScopeDispose, ref, shallowRef, toRef, watch } from 'vue';
import { findActiveTurnIndex } from '../domain/playback';
import { clockTime, fileIndexAt, matchFiles } from '../domain/sessionSource';
import type { SourceFile } from '../domain/transcript';
import { useSettingsStore } from './settings';
import { useTranscriptStore } from './transcript';

/** Where the attached recording came from: the run itself, or a file attached later (D10). */
export type SourceMatch = 'same-run' | 'matched' | 'mismatch';

export const PLAYBACK_MESSAGES = {
  unplayable: "This file format can't be played in the browser. The transcript is not affected.",
} as const;

/** While playing, the highlight follows the audio at most this often (smoother than `timeupdate`). */
export const FRAME_INTERVAL_MS = 100;

/** The player rounds times to a microsecond, so less than this isn't a move. */
const SAME_TIME_SEC = 0.001;

/** `MediaError.MEDIA_ERR_ABORTED`: the load was stopped (for example by a new `src`). */
const MEDIA_ERR_ABORTED = 1;

const MEDIA_EVENTS = ['play', 'pause', 'ended', 'timeupdate', 'seeked', 'error'] as const;

interface AttachedFile {
  file: File;
  match: SourceMatch;
}

// Plays the recordings of the current transcript. The audio is never stored: the run's files are attached
// on success, and after a reload the user attaches them again. The <audio> element lives in AudioBar and
// registers here, so a turn click anywhere can seek it.
//
// A session of several recordings (D92) plays one file at a time. Everything outside this store is on the transcript's
// running clock; only the element has the file's own time. One recording counts as file 0, whose time is the clock's.
//
// The store sets the element's `src` itself, not AudioBar's template, so the two never disagree. Nothing waits for a file
// to load: a time set, a play() or a pause() before that is kept by the element, and the last one counts. No event of the
// old file arrives after a new `src`, not even `pause` (tried in Chromium 156), so `playing` is set here.
export const usePlaybackStore = defineStore('playback', () => {
  const transcript = useTranscriptStore();
  const settings = useSettingsStore();

  /** The recordings of the transcript, or none for a single one. */
  const files = computed<readonly SourceFile[]>(() => transcript.doc?.source.files ?? []);
  /** The attached files, by their place in the session. Replaced, never changed, as is `unplayable`. */
  const attached = shallowRef<ReadonlyMap<number, AttachedFile>>(new Map());
  /** Those the browser can't play. Known only once a file has been in the player. */
  const unplayable = shallowRef<ReadonlySet<number>>(new Set());

  /** The file in the player, and its URL: the only one there is. */
  const fileIndex = ref(0);
  const audioUrl = ref<string | null>(null);
  /** On the running clock. */
  const currentTime = ref(0);
  const playing = ref(false);
  /** The persisted "Follow playback" choice. */
  const followPlayback = toRef(settings, 'followPlayback');
  /** Set when the user goes elsewhere while playing (pauseFollowing); the next turn click or play clears it. */
  const followPaused = ref(false);
  /** No turn is highlighted until the recording has been played or sought. */
  const started = ref(false);

  /** Where `playStretch` stops, on the running clock. Whatever else plays, moves or stops the player clears it. */
  let stopAt: number | null = null;

  /** The id of the doc the attached files belong to. */
  let attachedDocId: string | null = null;
  let audioEl: HTMLAudioElement | null = null;

  const attachedFiles = computed<ReadonlySet<number>>(() => new Set(attached.value.keys()));
  /** The files whose turns can be played. */
  const playableFiles = computed<ReadonlySet<number>>(
    () => new Set([...attached.value.keys()].filter((index) => !unplayable.value.has(index))),
  );

  // About the file in the player.
  const playable = computed(() => playableFiles.value.has(fileIndex.value));
  const sourceMatch = computed(() => attached.value.get(fileIndex.value)?.match ?? null);
  const playbackError = computed(() =>
    unplayable.value.has(fileIndex.value) ? PLAYBACK_MESSAGES.unplayable : null,
  );

  const activeTurnId = computed(() => {
    const turns = transcript.doc?.turns;
    if (!turns || !audioUrl.value || !started.value) return null;
    const turn = turns[findActiveTurnIndex(turns, currentTime.value)];
    // Before a file's first turn, the last one of the file before isn't being played.
    return turn && fileIndexAt(files.value, turn.start) === fileIndex.value ? turn.id : null;
  });

  // --- Attaching ----------------------------------------------------------------------------------

  const startOf = (index: number) => files.value[index]?.start ?? 0;

  // When the audio is dropped, the <audio> element points at the old URL until Vue removes it, so a URL is
  // revoked only after that.
  function revokeLater(url: string): void {
    void nextTick(() => URL.revokeObjectURL(url));
  }

  function stopped(): void {
    playing.value = false;
    stopAt = null;
    stopFrames();
  }

  function resetState(): void {
    stopped();
    currentTime.value = 0;
    followPaused.value = false;
    started.value = false;
  }

  /** Puts an attached file in the player, at `sec` on the clock. It doesn't play yet. */
  function load(index: number, sec = startOf(index)): void {
    const file = attached.value.get(index)?.file;
    if (!file) return;
    const old = audioUrl.value;
    fileIndex.value = index;
    currentTime.value = sec;
    audioUrl.value = URL.createObjectURL(file);
    if (audioEl) fillElement(audioEl);
    if (old) revokeLater(old);
  }

  /** Gives the element the current file, at the current time. */
  function fillElement(el: HTMLAudioElement): void {
    if (audioUrl.value === null) return;
    el.src = audioUrl.value;
    const offset = currentTime.value - startOf(fileIndex.value);
    if (offset > 0) el.currentTime = offset;
  }

  /** Attaches files at their places, in the stead of any already there. */
  function place(added: ReadonlyMap<number, AttachedFile>): void {
    attached.value = new Map([...attached.value, ...added]);
    unplayable.value = new Set([...unplayable.value].filter((index) => !added.has(index)));
    attachedDocId = transcript.doc?.id ?? null;
  }

  function clear(): void {
    const old = audioUrl.value;
    resetState();
    attached.value = new Map();
    unplayable.value = new Set();
    fileIndex.value = 0;
    audioUrl.value = null;
    attachedDocId = null;
    if (old) revokeLater(old);
  }

  /** Attaches the files that were just transcribed, in the session's order (called by the job store on success). */
  function attachFromRun(runFiles: readonly File[]): void {
    resetState();
    place(new Map(runFiles.map((file, index) => [index, { file, match: 'same-run' }])));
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
    place(new Map([[index, { file, match: same ? 'matched' : 'mismatch' }]]));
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
      place(new Map([...places].map(([index, file]) => [index, { file, match: 'matched' }])));
      // Until something is played, the player has the first file there is.
      const index = started.value ? fileIndex.value : Math.min(...attached.value.keys());
      if (audioUrl.value === null || index !== fileIndex.value || places.has(index)) {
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

  // --- The <audio> element ------------------------------------------------------------------------

  let frame: number | null = null;
  let lastFrameAt = 0;

  function syncTime(): void {
    if (!audioEl || audioUrl.value === null) return;
    const now = clockTime(files.value, fileIndex.value, audioEl.currentTime);
    // Or a turn just sought could lose its highlight to the one before it.
    if (Math.abs(now - currentTime.value) >= SAME_TIME_SEC) currentTime.value = now;
    if (stopAt !== null && now >= stopAt) pause();
  }

  function onFrame(now: number): void {
    if (now - lastFrameAt >= FRAME_INTERVAL_MS) {
      lastFrameAt = now;
      syncTime();
    }
    frame = requestAnimationFrame(onFrame);
  }

  function startFrames(): void {
    if (frame === null) frame = requestAnimationFrame(onFrame);
  }

  function stopFrames(): void {
    if (frame !== null) cancelAnimationFrame(frame);
    frame = null;
  }

  function onMediaEvent(event: Event): void {
    switch (event.type) {
      case 'play':
        // Not when a file runs on into the next: the user may be reading elsewhere.
        if (!playing.value && stopAt === null) followPaused.value = false;
        playing.value = true;
        started.value = true;
        startFrames();
        break;
      case 'pause':
      case 'ended':
        // At its end a file fires both. It runs on unless it was to stop there, or `pause` stopped it just before.
        if (
          audioEl?.ended &&
          playing.value &&
          stopAt === null &&
          attached.value.has(fileIndex.value + 1)
        ) {
          if (event.type === 'ended') runOn();
          return;
        }
        stopped();
        syncTime();
        break;
      case 'timeupdate':
      case 'seeked':
        syncTime();
        break;
      case 'error':
        // A load aborted by a new `src` isn't a format problem.
        if (!audioEl?.error || audioEl.error.code === MEDIA_ERR_ABORTED) return;
        showUnplayable();
        break;
    }
  }

  /** AudioBar registers its element on mount and `null` on unmount. The element gets its file here. */
  function registerAudioElement(el: HTMLAudioElement | null): void {
    if (el === audioEl) return;
    if (audioEl) for (const type of MEDIA_EVENTS) audioEl.removeEventListener(type, onMediaEvent);
    stopped();
    audioEl = el;
    if (!el) return;
    for (const type of MEDIA_EVENTS) el.addEventListener(type, onMediaEvent);
    // Back on the Output tab: continue where the recording was left.
    fillElement(el);
  }

  function showUnplayable(): void {
    if (!unplayable.value.has(fileIndex.value)) {
      unplayable.value = new Set([...unplayable.value, fileIndex.value]);
    }
    stopped();
  }

  // A rejected play() must not become an unhandled rejection. Blocked autoplay needs nothing: the user
  // can press play. A format the browser can't decode usually fires the element's `error` event, but
  // Chrome rejects some (HEVC without a hardware decoder) with NotSupportedError and no event (V6).
  function play(el: HTMLAudioElement): void {
    const url = audioUrl.value;
    el.play().catch((err: unknown) => {
      if (el !== audioEl || url !== audioUrl.value) return; // another file is in the player
      if (err instanceof DOMException && err.name === 'NotSupportedError') showUnplayable();
      else if (el.paused) stopped();
    });
  }

  /** The next file from its start, when one has played to its end. One that can't be played shows why. */
  function runOn(): void {
    const next = fileIndex.value + 1;
    if (!audioEl || !attached.value.has(next)) return;
    load(next);
    if (playable.value) play(audioEl);
    else stopped();
  }

  /** Moves to `sec` on the running clock and, unless `autoplay` is false, plays from there. Resumes following. */
  function seekTo(sec: number, autoplay = true): void {
    if (!audioEl || !playableFiles.value.has(fileIndexAt(files.value, sec))) return;
    stopAt = null;
    followPaused.value = false;
    moveTo(audioEl, sec, autoplay);
  }

  /**
   * Plays from `start` to `end` on the running clock, then stops, also at the end of a file. The transcript doesn't follow
   * it. A file that can't be played shows why.
   */
  function playStretch(start: number, end: number): void {
    const index = fileIndexAt(files.value, start);
    if (!audioEl || !playableFiles.value.has(index)) {
      openFile(index);
      return;
    }
    stopAt = end;
    followPaused.value = true;
    moveTo(audioEl, start, true);
  }

  /** Puts the player at `sec`, in a file that can be played. */
  function moveTo(el: HTMLAudioElement, sec: number, autoplay: boolean): void {
    const index = fileIndexAt(files.value, sec);
    started.value = true;
    if (index !== fileIndex.value) {
      load(index, sec);
      if (autoplay || playing.value) play(el);
      return;
    }
    const offset = sec - startOf(index);
    // Shorter than its length on the clock, and at its end already: play() would start the file again.
    const pastEnd = files.value.length > 0 && el.ended && offset >= el.duration;
    el.currentTime = offset;
    currentTime.value = sec;
    if (!autoplay) return;
    if (pastEnd) runOn();
    else play(el);
  }

  /** Goes to the start of an attached file, playing on if it plays. One that can't be played shows why. */
  function openFile(index: number): void {
    if (!audioEl || !attached.value.has(index)) return;
    if (playableFiles.value.has(index)) {
      seekTo(startOf(index), false);
    } else {
      load(index);
      stopped();
    }
  }

  function togglePlay(): void {
    const el = audioEl;
    if (!el || !playable.value) return;
    stopAt = null;
    if (el.paused) play(el);
    else el.pause();
  }

  function pause(): void {
    if (audioEl && !audioEl.paused) audioEl.pause(); // also before its `play` event
    stopped(); // the `pause` event comes later, and the end of the file may come before that
  }

  /** Stops following until the next play or turn click: the user wants to read elsewhere. Only while playing. */
  function pauseFollowing(): void {
    if (playing.value) followPaused.value = true;
  }

  // Scrolling by hand while the recording plays. Programmatic scrolling (scrollIntoView) fires neither event.
  const onManualScroll = () => pauseFollowing();
  window.addEventListener('wheel', onManualScroll, { passive: true });
  window.addEventListener('touchmove', onManualScroll, { passive: true });

  onScopeDispose(() => {
    window.removeEventListener('wheel', onManualScroll);
    window.removeEventListener('touchmove', onManualScroll);
    registerAudioElement(null);
    if (audioUrl.value) URL.revokeObjectURL(audioUrl.value);
  });

  return {
    audioUrl,
    fileIndex,
    attachedFiles,
    playableFiles,
    sourceMatch,
    currentTime,
    playing,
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
    pause,
    pauseFollowing,
  };
});
