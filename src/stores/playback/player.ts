// The <audio> element with one file at a time: its `src`, time, play() and pause(), and what its events mean. It knows
// nothing of a session: times are the file's own, and which file comes next is the store's.
//
// The element's `src` is set here, not in AudioBar's template, so the two never disagree. Nothing waits for a file to load:
// a time set, a play() or a pause() before that is kept by the element, and the last one counts. Such a time even outlives a
// new `src`, so each file is given its own. No event of the old file arrives after a new `src`, not even `pause` (tried in
// Chromium 156), so `load` says itself what becomes of `playing`.
import { computed, nextTick, onScopeDispose, ref, shallowRef } from 'vue';

/** While playing, the time is read at most this often (smoother than `timeupdate`). */
export const FRAME_INTERVAL_MS = 100;

/** `MediaError.MEDIA_ERR_ABORTED`: the load was stopped (for example by a new `src`). */
const MEDIA_ERR_ABORTED = 1;

const MEDIA_EVENTS = ['play', 'pause', 'ended', 'timeupdate', 'seeked', 'error'] as const;

/** `until`: where to stop, or `null` to play on. `starting` lasts from play() to its `play` event. */
type Phase = { is: 'stopped' } | { is: 'starting' | 'playing'; until: number | null };

const STOPPED: Phase = { is: 'stopped' };

/** What the player tells its owner. Times are in seconds into the file. */
export interface PlayerEvents {
  /** It plays, and didn't before. `stretch`: only up to a given end. */
  started: (stretch: boolean) => void;
  /** Where it is now: while it plays, and when it stops or was sought. */
  moved: (sec: number) => void;
  /** The file has played to its end, and wasn't to stop there. Returns whether another was loaded in its place. */
  ended: () => boolean;
  /** The browser can't play this file. It has stopped. */
  unplayable: () => void;
}

export interface PlayOptions {
  /** Where to stop, or `null` to play to the end of the file. */
  until: number | null;
}

/** Plays to the end of the file. */
export const TO_END: PlayOptions = { until: null };

export function createPlayer(events: PlayerEvents) {
  let element: HTMLAudioElement | null = null;
  /** The file's URL: the only one there is. */
  const url = ref<string | null>(null);
  const phase = shallowRef<Phase>(STOPPED);

  // --- Playing, and reading the time while it does -------------------------------------------------

  let frame: number | null = null;
  let lastFrameAt = 0;

  /** The only place that changes the phase. The time is read on frames exactly while it plays. */
  function enter(next: Phase): void {
    phase.value = next;
    if (next.is === 'playing') {
      frame ??= requestAnimationFrame(onFrame);
    } else if (frame !== null) {
      cancelAnimationFrame(frame);
      frame = null;
    }
  }

  function onFrame(now: number): void {
    frame = requestAnimationFrame(onFrame);
    if (now - lastFrameAt < FRAME_INTERVAL_MS) return;
    lastFrameAt = now;
    readTime();
  }

  function readTime(): void {
    if (!element || url.value === null) return;
    const sec = element.currentTime;
    events.moved(sec);
    const now = phase.value;
    if (now.is !== 'stopped' && now.until !== null && sec >= now.until) pause();
  }

  // --- The element's events ------------------------------------------------------------------------

  function onMediaEvent({ type }: Event): void {
    const now = phase.value;
    switch (type) {
      case 'play': {
        if (now.is === 'playing') return;
        // From `stopped`, it was the player's own button.
        const until = now.is === 'starting' ? now.until : null;
        enter({ is: 'playing', until });
        events.started(until !== null);
        break;
      }
      case 'pause':
        // At its end a file fires both, and `ended` decides.
        if (element?.ended && now.is === 'playing') return;
        enter(STOPPED);
        readTime();
        break;
      case 'ended':
        // Not if `pause` stopped it just before.
        if (element?.ended && now.is === 'playing' && now.until === null && events.ended()) return;
        enter(STOPPED);
        readTime();
        break;
      case 'timeupdate':
      case 'seeked':
        readTime();
        break;
      case 'error':
        // A load aborted by a new `src` isn't a format problem.
        if (element?.error && element.error.code !== MEDIA_ERR_ABORTED) fail();
        break;
    }
  }

  function fail(): void {
    enter(STOPPED);
    events.unplayable();
  }

  // --- Operations -----------------------------------------------------------------------------------

  /** Gives the player its element, or takes it away. The element gets the file, if there is one, at `sec`. */
  function setElement(el: HTMLAudioElement | null, sec = 0): void {
    if (el === element) return;
    for (const type of MEDIA_EVENTS) element?.removeEventListener(type, onMediaEvent);
    enter(STOPPED);
    element = el;
    for (const type of MEDIA_EVENTS) el?.addEventListener(type, onMediaEvent);
    fill(sec);
  }

  function fill(sec: number): void {
    if (!element || url.value === null) return;
    element.src = url.value;
    element.currentTime = sec; // also 0: see the top
  }

  /** Revoked only after Vue has removed an element that still has the URL. */
  function setUrl(next: string | null): void {
    const old = url.value;
    url.value = next;
    if (old !== null) void nextTick(() => URL.revokeObjectURL(old));
  }

  /** Puts `file` in the place of the one before, at `sec`. It plays only if `options` are given. */
  function load(file: File, sec: number, options?: PlayOptions): void {
    setUrl(URL.createObjectURL(file));
    fill(sec);
    if (options) play(options);
    else enter(STOPPED);
  }

  function unload(): void {
    enter(STOPPED);
    setUrl(null);
  }

  /** Moves within the file. It plays on if it plays, and no longer stops at an `until`. */
  function seek(sec: number): void {
    if (!element) return;
    element.currentTime = sec;
    if (phase.value.is !== 'stopped') enter({ ...phase.value, until: null });
  }

  /** Whether it has ended and `sec` is no earlier, so that play() would start the file again. */
  const isPastEnd = (sec: number) => !!element?.ended && sec >= element.duration;

  function play({ until }: PlayOptions): void {
    if (!element) return;
    const el = element;
    const own = url.value;
    // Still `playing` when one file follows another, though the new one hasn't fired `play`.
    enter({ is: phase.value.is === 'playing' ? 'playing' : 'starting', until });
    // A rejected play() must not become an unhandled rejection. Blocked autoplay needs nothing: the user can press play. A
    // format the browser can't decode usually fires `error`, but Chrome rejects some (HEVC without a hardware decoder) with
    // NotSupportedError and no event (V6).
    el.play().catch((err: unknown) => {
      if (el !== element || own !== url.value) return; // another file is in the player
      if (err instanceof DOMException && err.name === 'NotSupportedError') fail();
      else if (el.paused) enter(STOPPED);
    });
  }

  function pause(): void {
    if (element && !element.paused) element.pause(); // also before its `play` event
    enter(STOPPED); // the `pause` event comes later, and the end of the file may come before that
  }

  function toggle(): void {
    if (element?.paused) play(TO_END);
    else pause();
  }

  onScopeDispose(() => {
    setElement(null);
    if (url.value !== null) URL.revokeObjectURL(url.value);
  });

  return {
    url: computed(() => url.value),
    playing: computed(() => phase.value.is === 'playing'),
    hasElement: () => element !== null,
    setElement,
    load,
    unload,
    seek,
    isPastEnd,
    play,
    pause,
    toggle,
  };
}
