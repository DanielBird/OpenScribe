import { createPinia, setActivePinia } from 'pinia';
import { nextTick } from 'vue';
import { afterEach, beforeEach, describe, expect, it, vi, type MockInstance } from 'vitest';
import { makeDoc, makeJoinedDoc, TEST_SOURCE, withTranslation } from '../testing/transcriptDoc';
import { FRAME_INTERVAL_MS, PLAYBACK_MESSAGES, usePlaybackStore } from './playback';
import { useSettingsStore } from './settings';
import { useTranscriptStore } from './transcript';

vi.mock('../storage/idb', () => ({
  saveLastTranscript: vi.fn(() => Promise.resolve(true)),
  loadLastTranscript: vi.fn(() => Promise.resolve(null)),
  clearLastTranscript: vi.fn(() => Promise.resolve()),
}));

/** Just enough of an <audio> element: a source, events, time, play/pause. */
class FakeAudio extends EventTarget {
  currentTime = 0;
  duration = NaN;
  paused = true;
  ended = false;
  error: { code: number } | null = null;
  private source = '';
  private loaded = false;

  get src(): string {
    return this.source;
  }

  /** As in Chromium: the old file stops without a `pause` event, and none of its events follow. */
  set src(url: string) {
    this.source = url;
    if (this.loaded) this.currentTime = 0;
    this.loaded = false;
    this.duration = NaN;
    this.paused = true;
    this.ended = false;
    this.error = null;
  }

  play = vi.fn(() => {
    this.paused = false;
    this.dispatchEvent(new Event('play'));
    return Promise.resolve();
  });

  pause = vi.fn(() => {
    this.paused = true;
    this.dispatchEvent(new Event('pause'));
  });

  fire(type: string): void {
    this.dispatchEvent(new Event(type));
  }

  /** Plays to the end of a file of `duration` seconds. */
  finish(duration: number): void {
    this.loaded = true;
    this.currentTime = this.duration = duration;
    this.paused = this.ended = true;
    this.fire('pause');
    this.fire('ended');
  }

  fail(): void {
    this.paused = true;
    this.error = { code: 4 }; // MEDIA_ERR_SRC_NOT_SUPPORTED
    this.fire('error');
  }
}

/** Node's `process`, which the app's types don't include. */
interface NodeLikeProcess {
  on(event: 'unhandledRejection', listener: () => void): void;
  off(event: 'unhandledRejection', listener: () => void): void;
}

const asAudio = (el: FakeAudio) => el as unknown as HTMLAudioElement;

/** A file with the given name and size (the content doesn't matter). */
const fileOf = (name: string, size: number) => new File([new Uint8Array(size)], name);
const SOURCE_FILE = () => fileOf(TEST_SOURCE.fileName, TEST_SOURCE.fileSize);

describe('playback store', () => {
  let urls: number;
  let createUrl: MockInstance<typeof URL.createObjectURL>;
  let revokeUrl: MockInstance<typeof URL.revokeObjectURL>;

  beforeEach(async () => {
    localStorage.clear();
    setActivePinia(createPinia());
    urls = 0;
    createUrl = vi.spyOn(URL, 'createObjectURL').mockImplementation(() => `blob:${++urls}`);
    revokeUrl = vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => undefined);
    await useTranscriptStore().setDoc(makeDoc());
  });

  afterEach(() => {
    usePlaybackStore().$dispose();
    useTranscriptStore().$dispose();
    vi.restoreAllMocks();
  });

  /** The store with the run's file attached and a fake element registered. */
  function withAudio() {
    const playback = usePlaybackStore();
    playback.attachFromRun([SOURCE_FILE()]);
    const el = new FakeAudio();
    playback.registerAudioElement(asAudio(el));
    return { playback, el };
  }

  describe('attaching', () => {
    it('starts with no audio', () => {
      const playback = usePlaybackStore();
      expect(playback.audioUrl).toBeNull();
      expect(playback.sourceMatch).toBeNull();
      expect(playback.playable).toBe(false);
      expect(playback.activeTurnId).toBeNull();
    });

    it("attaches the run's file", () => {
      const playback = usePlaybackStore();
      const file = SOURCE_FILE();
      playback.attachFromRun([file]);
      expect(createUrl).toHaveBeenCalledExactlyOnceWith(file);
      expect(playback.audioUrl).toBe('blob:1');
      expect(playback.sourceMatch).toBe('same-run');
      expect(playback.playable).toBe(true);
    });

    it('attaches a file with the same name and size without asking', async () => {
      const playback = usePlaybackStore();
      const confirm = vi.fn(() => Promise.resolve(true));
      await expect(playback.attachManual(SOURCE_FILE(), confirm)).resolves.toBe(true);
      expect(confirm).not.toHaveBeenCalled();
      expect(playback.sourceMatch).toBe('matched');
      expect(playback.audioUrl).toBe('blob:1');
    });

    it.each([
      ['name', fileOf('other.mp3', TEST_SOURCE.fileSize)],
      ['size', fileOf(TEST_SOURCE.fileName, 10)],
    ])('asks before attaching a file whose %s differs', async (_, file) => {
      const playback = usePlaybackStore();
      const confirm = vi.fn(() => Promise.resolve(true));
      await expect(playback.attachManual(file, confirm)).resolves.toBe(true);
      expect(confirm).toHaveBeenCalledOnce();
      expect(playback.sourceMatch).toBe('mismatch');
      expect(playback.audioUrl).toBe('blob:1');
    });

    it('leaves everything as it was when the user declines', async () => {
      const { playback } = withAudio();
      const ok = await playback.attachManual(fileOf('other.mp3', 10), () => Promise.resolve(false));
      expect(ok).toBe(false);
      expect(createUrl).toHaveBeenCalledOnce(); // only the run's file
      expect(playback.audioUrl).toBe('blob:1');
      expect(playback.sourceMatch).toBe('same-run');
    });

    it('attaches nothing without a transcript', async () => {
      setActivePinia(createPinia());
      const playback = usePlaybackStore();
      await expect(playback.attachManual(SOURCE_FILE(), () => Promise.resolve(true))).resolves.toBe(
        false,
      );
      expect(createUrl).not.toHaveBeenCalled();
    });

    it('attaches nothing when the transcript is replaced while the user decides', async () => {
      const playback = usePlaybackStore();
      let answer!: (ok: boolean) => void;
      const attaching = playback.attachManual(
        fileOf('other.mp3', 10),
        () => new Promise((resolve) => (answer = resolve)),
      );
      await useTranscriptStore().setDoc(makeDoc({ id: 'another-doc' }));
      answer(true);
      await expect(attaching).resolves.toBe(false);
      expect(playback.audioUrl).toBeNull();
    });
  });

  describe('object URLs', () => {
    it('revokes the previous URL when the file is replaced', async () => {
      const playback = usePlaybackStore();
      playback.attachFromRun([SOURCE_FILE()]);
      playback.attachFromRun([SOURCE_FILE()]);
      expect(playback.audioUrl).toBe('blob:2');
      // Not before the <audio> element has been given the new URL.
      expect(revokeUrl).not.toHaveBeenCalled();
      await nextTick();
      expect(revokeUrl).toHaveBeenCalledExactlyOnceWith('blob:1');
    });

    it('drops and revokes the audio when another transcript replaces this one', async () => {
      const { playback } = withAudio();
      await useTranscriptStore().setDoc(makeDoc({ id: 'another-doc' }));
      expect(playback.audioUrl).toBeNull();
      expect(playback.sourceMatch).toBeNull();
      await nextTick();
      expect(revokeUrl).toHaveBeenCalledExactlyOnceWith('blob:1');
    });

    it('keeps the audio when the transcript is translated or a speaker renamed', async () => {
      const { playback } = withAudio();
      const transcript = useTranscriptStore();
      await transcript.setTranslation(
        transcript.doc!.id,
        withTranslation(transcript.doc!).translations.en!,
      );
      transcript.renameSpeaker('speaker_0', 'Interviewer');
      await nextTick();
      expect(playback.audioUrl).toBe('blob:1');
      expect(revokeUrl).not.toHaveBeenCalled();
    });

    it("keeps a new run's file: the new doc arrives first, then its file", async () => {
      const { playback } = withAudio();
      await useTranscriptStore().setDoc(makeDoc({ id: 'run-2' }));
      playback.attachFromRun([SOURCE_FILE()]);
      await nextTick();
      expect(playback.audioUrl).toBe('blob:2');
      expect(revokeUrl).toHaveBeenCalledExactlyOnceWith('blob:1');
    });

    it('revokes the URL when the store is disposed', () => {
      const { playback } = withAudio();
      playback.$dispose();
      expect(revokeUrl).toHaveBeenCalledExactlyOnceWith('blob:1');
    });
  });

  describe('playing', () => {
    it('seeks and plays', () => {
      const { playback, el } = withAudio();
      playback.seekTo(6.5);
      expect(el.currentTime).toBe(6.5);
      expect(playback.currentTime).toBe(6.5);
      expect(el.play).toHaveBeenCalledOnce();
      expect(playback.playing).toBe(true);
    });

    it('seeks without playing when autoplay is off', () => {
      const { playback, el } = withAudio();
      playback.seekTo(3, false);
      expect(el.currentTime).toBe(3);
      expect(el.play).not.toHaveBeenCalled();
    });

    it('does nothing without an element', () => {
      const playback = usePlaybackStore();
      playback.attachFromRun([SOURCE_FILE()]);
      expect(() => playback.seekTo(3)).not.toThrow();
      expect(() => playback.togglePlay()).not.toThrow();
    });

    it.each([
      ['seekTo', (p: ReturnType<typeof usePlaybackStore>) => p.seekTo(3)],
      ['togglePlay', (p: ReturnType<typeof usePlaybackStore>) => p.togglePlay()],
    ])('%s swallows a rejected play() (autoplay blocked)', async (_, start) => {
      // In the browser an unhandled rejection is a console error, which fails the e2e tests. Under
      // happy-dom Vitest doesn't report it, so watch for it here.
      const node = (globalThis as unknown as { process: NodeLikeProcess }).process;
      const unhandled = vi.fn();
      node.on('unhandledRejection', unhandled);
      try {
        const { playback, el } = withAudio();
        // A plain function: a vi.fn would handle the rejection itself (it records settled results).
        let calls = 0;
        el.play = (() => {
          calls++;
          return Promise.reject(new DOMException('blocked', 'NotAllowedError'));
        }) as unknown as typeof el.play;
        start(playback);
        await new Promise((resolve) => setTimeout(resolve, 10));
        expect(calls).toBe(1);
        expect(unhandled).not.toHaveBeenCalled();
      } finally {
        node.off('unhandledRejection', unhandled);
      }
    });

    it('toggles play and pause', () => {
      const { playback, el } = withAudio();
      playback.togglePlay();
      expect(el.play).toHaveBeenCalledOnce();
      expect(playback.playing).toBe(true);
      playback.togglePlay();
      expect(el.pause).toHaveBeenCalledOnce();
      expect(playback.playing).toBe(false);
    });

    it('reports a format the browser cannot play', () => {
      const { playback, el } = withAudio();
      el.error = { code: 4 }; // MEDIA_ERR_SRC_NOT_SUPPORTED
      el.fire('error');
      expect(playback.playbackError).toBe(PLAYBACK_MESSAGES.unplayable);
      expect(playback.playable).toBe(false);
      playback.seekTo(3);
      expect(el.play).not.toHaveBeenCalled();
    });

    it('reports a format play() rejects without an error event', async () => {
      const { playback, el } = withAudio();
      el.play = (() =>
        Promise.reject(
          new DOMException('no supported source', 'NotSupportedError'),
        )) as unknown as typeof el.play;
      playback.seekTo(3);
      await new Promise((resolve) => setTimeout(resolve, 0));
      expect(playback.playbackError).toBe(PLAYBACK_MESSAGES.unplayable);
    });

    it('does not report blocked autoplay as a format problem', async () => {
      const { playback, el } = withAudio();
      el.play = (() =>
        Promise.reject(
          new DOMException('blocked', 'NotAllowedError'),
        )) as unknown as typeof el.play;
      playback.togglePlay();
      await new Promise((resolve) => setTimeout(resolve, 0));
      expect(playback.playbackError).toBeNull();
    });

    it('ignores an aborted load', () => {
      const { playback, el } = withAudio();
      el.error = { code: 1 }; // MEDIA_ERR_ABORTED
      el.fire('error');
      expect(playback.playbackError).toBeNull();
    });

    it('clears the error when another file is attached', async () => {
      const { playback, el } = withAudio();
      el.error = { code: 4 };
      el.fire('error');
      await playback.attachManual(SOURCE_FILE(), () => Promise.resolve(true));
      expect(playback.playbackError).toBeNull();
      expect(playback.playable).toBe(true);
    });

    it('continues where it was left when the element registers again', () => {
      const { playback } = withAudio();
      playback.seekTo(7, false);
      playback.registerAudioElement(null);
      const again = new FakeAudio();
      playback.registerAudioElement(asAudio(again));
      expect(again.currentTime).toBe(7);
    });

    it('stops listening to an unregistered element', () => {
      const { playback, el } = withAudio();
      playback.registerAudioElement(null);
      el.currentTime = 9;
      el.fire('timeupdate');
      expect(playback.currentTime).toBe(0);
    });
  });

  describe('the active turn', () => {
    it('is none until the recording is played or sought', () => {
      const { playback, el } = withAudio();
      el.currentTime = 5;
      el.fire('timeupdate');
      expect(playback.activeTurnId).toBeNull();
      el.fire('play');
      expect(playback.activeTurnId).not.toBeNull();
    });

    it('follows the time', () => {
      const { playback, el } = withAudio();
      const turns = useTranscriptStore().doc!.turns;
      playback.seekTo(turns[2]!.start);
      expect(playback.activeTurnId).toBe(turns[2]!.id);
      el.currentTime = turns[3]!.start + 0.1;
      el.fire('timeupdate');
      expect(playback.activeTurnId).toBe(turns[3]!.id);
      el.currentTime = 0;
      el.fire('seeked');
      expect(playback.activeTurnId).toBeNull(); // before the first turn
    });

    it('updates at most every 100 ms while playing', () => {
      const frames: FrameRequestCallback[] = [];
      vi.spyOn(window, 'requestAnimationFrame').mockImplementation((cb) => frames.push(cb));
      vi.spyOn(window, 'cancelAnimationFrame').mockImplementation(() => undefined);
      const { playback, el } = withAudio();
      el.fire('play');
      const runFrame = (now: number, time: number) => {
        el.currentTime = time;
        frames.shift()!(now);
      };

      runFrame(1000, 1);
      expect(playback.currentTime).toBe(1);
      runFrame(1000 + FRAME_INTERVAL_MS / 2, 1.05);
      expect(playback.currentTime).toBe(1);
      runFrame(1000 + FRAME_INTERVAL_MS, 1.1);
      expect(playback.currentTime).toBe(1.1);

      el.fire('pause');
      expect(frames).toHaveLength(1); // the loop's next frame, cancelled
      expect(window.cancelAnimationFrame).toHaveBeenCalled();
    });
  });

  describe('following', () => {
    it('mirrors the saved preference', () => {
      const playback = usePlaybackStore();
      expect(playback.followPlayback).toBe(true);
      playback.followPlayback = false;
      expect(useSettingsStore().followPlayback).toBe(false);
    });

    it('pauses when the user scrolls while playing, and resumes on the next turn click', () => {
      const { playback } = withAudio();
      playback.seekTo(3);
      window.dispatchEvent(new Event('wheel'));
      expect(playback.followPaused).toBe(true);
      playback.seekTo(6);
      expect(playback.followPaused).toBe(false);
      window.dispatchEvent(new Event('touchmove'));
      expect(playback.followPaused).toBe(true);
    });

    it('resumes when playback starts again', () => {
      const { playback, el } = withAudio();
      playback.togglePlay();
      window.dispatchEvent(new Event('wheel'));
      el.pause();
      el.play();
      expect(playback.followPaused).toBe(false);
    });

    it('pauses when asked to while playing, and not otherwise', () => {
      const { playback, el } = withAudio();
      playback.pauseFollowing();
      expect(playback.followPaused).toBe(false);
      playback.seekTo(3);
      playback.pauseFollowing();
      expect(playback.followPaused).toBe(true);
      el.pause();
      el.play();
      expect(playback.followPaused).toBe(false);
    });

    it('does not pause when the user scrolls while nothing plays', () => {
      const { playback } = withAudio();
      window.dispatchEvent(new Event('wheel'));
      expect(playback.followPaused).toBe(false);
    });
  });

  describe('several recordings (D92)', () => {
    const joined = makeJoinedDoc();
    // 16.6 s each: the second starts there, and its turns are t6 to t10.
    const [part1, part2] = joined.source.files!;
    const START_2 = part2!.start;
    const third = { ...part2!, fileName: 'part3.mp3', start: START_2 * 2 };
    const three = {
      ...joined,
      source: { ...joined.source, files: [part1!, part2!, third] },
    };
    const partFile = (n: number) => fileOf(`part${n}.mp3`, TEST_SOURCE.fileSize);
    /** The files that were given a URL, by name, in turn. */
    const opened = () => createUrl.mock.calls.map(([file]) => (file as File).name);

    /** The store with the first `count` of the session's files attached, and an element. */
    async function withParts(count = 2, doc = joined) {
      await useTranscriptStore().setDoc(doc);
      const playback = usePlaybackStore();
      playback.attachFromRun(Array.from({ length: count }, (_, i) => partFile(i + 1)));
      const el = new FakeAudio();
      playback.registerAudioElement(asAudio(el));
      return { playback, el };
    }

    /** URLs made and not revoked. */
    async function liveUrls() {
      await nextTick();
      const revoked = revokeUrl.mock.calls.map(([url]) => url);
      return Array.from({ length: urls }, (_, i) => `blob:${i + 1}`).filter(
        (url) => !revoked.includes(url),
      );
    }

    it('opens only the first file at first', async () => {
      const { playback, el } = await withParts();
      expect(opened()).toEqual(['part1.mp3']);
      expect(el.src).toBe('blob:1');
      expect(playback.fileIndex).toBe(0);
      expect([...playback.playableFiles]).toEqual([0, 1]);
    });

    it('seeks within the second file on the running clock', async () => {
      const { playback, el } = await withParts();
      playback.seekTo(START_2 + 3);
      playback.seekTo(START_2 + 6);
      expect(opened()).toEqual(['part1.mp3', 'part2.mp3']);
      expect(el.currentTime).toBeCloseTo(6);
      expect(playback.currentTime).toBe(START_2 + 6);
      el.currentTime = 7;
      el.fire('timeupdate');
      expect(playback.currentTime).toBeCloseTo(START_2 + 7);
    });

    it('seeks into another file and plays from there', async () => {
      const { playback, el } = await withParts();
      const turn = joined.turns[6]!;
      playback.seekTo(turn.start);
      expect(el.src).toBe('blob:2');
      expect(el.currentTime).toBeCloseTo(turn.start - START_2);
      expect(el.play).toHaveBeenCalledOnce();
      expect(playback.playing).toBe(true);
      expect(playback.activeTurnId).toBe(turn.id);
      expect(await liveUrls()).toEqual(['blob:2']);
    });

    it('takes the last of two quick seeks, before anything has loaded', async () => {
      const { playback, el } = await withParts(3, three);
      playback.seekTo(START_2 + 1);
      playback.seekTo(third.start + 2);
      playback.seekTo(third.start + 4);
      expect(el.src).toBe('blob:3');
      expect(el.currentTime).toBeCloseTo(4);
      expect(playback.currentTime).toBe(third.start + 4);
      expect(await liveUrls()).toEqual(['blob:3']);
    });

    it.each([
      ['the next one opened', (p: ReturnType<typeof usePlaybackStore>) => p.openFile(0), 0],
      [
        'the one that replaces it',
        (p: ReturnType<typeof usePlaybackStore>) => p.attachMatching([partFile(2)]),
        START_2,
      ],
    ])('keeps no time of a file that could not be played for %s', async (_, next, start) => {
      const { playback, el } = await withParts();
      playback.seekTo(START_2 + 3);
      el.fail();
      next(playback);
      expect(el.currentTime).toBe(0);
      el.fire('timeupdate');
      expect(playback.currentTime).toBe(start);
    });

    it('keeps no time of a file that had not loaded yet', async () => {
      const { playback, el } = await withParts();
      playback.seekTo(START_2 + 3);
      playback.seekTo(0);
      expect(el.currentTime).toBe(0);
      el.fire('timeupdate');
      expect(playback.currentTime).toBe(0);
    });

    it('goes on playing, or stays paused, when it seeks into another file without autoplay', async () => {
      const { playback, el } = await withParts();
      playback.seekTo(START_2 + 1, false);
      expect(el.play).not.toHaveBeenCalled();
      expect(playback.playing).toBe(false);
      playback.togglePlay();
      playback.openFile(0);
      expect(el.play).toHaveBeenCalledTimes(2);
      expect(playback.playing).toBe(true);
      expect(playback.currentTime).toBe(0);
    });

    it('pauses a file that is still loading', async () => {
      const { playback, el } = await withParts();
      playback.seekTo(START_2 + 1);
      playback.togglePlay();
      expect(el.paused).toBe(true);
      expect(playback.playing).toBe(false);
    });

    it('takes a time on a break as the start of the later file', async () => {
      const { playback, el } = await withParts();
      playback.seekTo(START_2);
      expect(playback.fileIndex).toBe(1);
      expect(el.currentTime).toBe(0);
    });

    it('keeps the turn sought when the player rounds the time down', async () => {
      const { playback, el } = await withParts();
      const turn = joined.turns[6]!;
      playback.seekTo(turn.start, false);
      el.currentTime -= 0.000001;
      el.fire('seeked');
      expect(playback.activeTurnId).toBe(turn.id);
    });

    it('runs on into the next file, and stops after the last', async () => {
      const { playback, el } = await withParts();
      playback.seekTo(12);
      el.finish(16.6);
      expect(opened()).toEqual(['part1.mp3', 'part2.mp3']);
      expect(el.currentTime).toBe(0);
      expect(el.paused).toBe(false);
      expect(playback.playing).toBe(true);
      expect(playback.currentTime).toBe(START_2);
      el.finish(16.6);
      expect(playback.playing).toBe(false);
      expect(playback.currentTime).toBeCloseTo(joined.source.durationSec!);
      expect(opened()).toHaveLength(2);
    });

    it('does not follow again by itself when it runs on', async () => {
      const { playback, el } = await withParts();
      playback.seekTo(12);
      playback.pauseFollowing();
      el.finish(16.6);
      expect(playback.followPaused).toBe(true);
      playback.seekTo(START_2 + 3);
      expect(playback.followPaused).toBe(false);
    });

    it('stops at the end of a file when the next one is missing', async () => {
      const { playback, el } = await withParts(1);
      playback.seekTo(12);
      el.finish(16.6);
      expect(playback.playing).toBe(false);
      expect(playback.fileIndex).toBe(0);
      expect(playback.currentTime).toBeLessThan(START_2);
      playback.seekTo(START_2 + 3);
      expect(playback.fileIndex).toBe(0);
      expect(el.play).toHaveBeenCalledOnce();
    });

    it('stops the clock before the next file when one is longer than its length on it', async () => {
      const { playback, el } = await withParts();
      playback.seekTo(12);
      el.currentTime = 25;
      el.fire('timeupdate');
      expect(playback.currentTime).toBeLessThan(START_2);
      expect(playback.currentTime).toBeGreaterThanOrEqual(START_2 - 0.001);
      expect(playback.activeTurnId).toBe('t5');
    });

    it('runs on early when a file is shorter than its length on the clock', async () => {
      const { playback, el } = await withParts();
      playback.seekTo(2);
      el.finish(5);
      expect(playback.currentTime).toBe(START_2);
      expect(playback.playing).toBe(true);
    });

    it('runs on from a turn past the end of a file that has ended, and does not start it again', async () => {
      const { playback, el } = await withParts(1);
      playback.seekTo(2);
      el.finish(5);
      playback.attachMatching([partFile(2)]);
      el.play.mockClear();
      playback.seekTo(9);
      expect(playback.fileIndex).toBe(1);
      expect(el.play).toHaveBeenCalledOnce();
    });

    it('highlights nothing before the first turn of a file', async () => {
      const turns = joined.turns.map((t) => (t.id === 't6' ? { ...t, start: t.start + 2 } : t));
      const { playback, el } = await withParts(2, { ...joined, turns });
      playback.seekTo(START_2);
      expect(playback.activeTurnId).toBeNull();
      el.currentTime = 2.5;
      el.fire('timeupdate');
      expect(playback.activeTurnId).toBe('t6');
    });

    it('stops at a file that cannot be played, and plays the others', async () => {
      const cancelFrame = vi.spyOn(window, 'cancelAnimationFrame');
      const { playback, el } = await withParts(3, three);
      playback.seekTo(12);
      el.finish(16.6);
      cancelFrame.mockClear();
      el.fail();
      expect(playback.playing).toBe(false);
      expect(cancelFrame).toHaveBeenCalledOnce();
      expect(playback.playbackError).toBe(PLAYBACK_MESSAGES.unplayable);
      expect(playback.playable).toBe(false);
      expect([...playback.playableFiles]).toEqual([0, 2]);

      playback.seekTo(third.start + 1);
      expect(playback.playing).toBe(true);
      expect(playback.playbackError).toBeNull();
      playback.seekTo(START_2 + 1); // known by now: nothing happens
      expect(playback.fileIndex).toBe(2);

      // Running into it once more shows the message, without playing.
      playback.seekTo(12);
      const { playableFiles } = playback;
      el.play.mockClear();
      el.finish(16.6);
      el.fail();
      expect(playback.playbackError).toBe(PLAYBACK_MESSAGES.unplayable);
      expect(playback.playing).toBe(false);
      expect(el.play).not.toHaveBeenCalled();
      expect(playback.playableFiles).toBe(playableFiles);
      expect(await liveUrls()).toHaveLength(1);
    });

    it('takes no error from a file that has left the player', async () => {
      const { playback, el } = await withParts();
      let reject!: (reason: unknown) => void;
      el.play.mockImplementationOnce(() => new Promise((_, no) => (reject = no)));
      playback.seekTo(3);
      playback.seekTo(START_2 + 3);
      reject(new DOMException('no supported source', 'NotSupportedError'));
      await new Promise((resolve) => setTimeout(resolve, 0));
      expect([...playback.playableFiles]).toEqual([0, 1]);
      expect(playback.playing).toBe(true);
    });

    it('is not playing when the browser blocks play() in the next file', async () => {
      const { playback, el } = await withParts();
      playback.seekTo(12);
      el.play.mockImplementationOnce(() =>
        Promise.reject(new DOMException('blocked', 'NotAllowedError')),
      );
      el.finish(16.6);
      await new Promise((resolve) => setTimeout(resolve, 0));
      expect(playback.playing).toBe(false);
      expect(playback.playbackError).toBeNull();
    });

    it('fills a new element with the current file, where it was left', async () => {
      const { playback, el } = await withParts();
      playback.seekTo(START_2 + 5);
      playback.registerAudioElement(null);
      expect(playback.playing).toBe(false);
      const again = new FakeAudio();
      playback.registerAudioElement(asAudio(again));
      expect(again.src).toBe('blob:2');
      expect(again.currentTime).toBeCloseTo(5);
      expect(await liveUrls()).toEqual(['blob:2']);

      // The same element again changes nothing.
      again.play();
      playback.registerAudioElement(asAudio(again));
      expect(again.paused).toBe(false);
      expect(playback.playing).toBe(true);
      el.fire('pause');
      expect(playback.playing).toBe(true);
    });

    it('drops them all when another transcript replaces this one while playing', async () => {
      const { playback } = await withParts();
      playback.seekTo(START_2 + 5);
      await useTranscriptStore().setDoc(makeDoc());
      expect(playback.playing).toBe(false);
      expect(playback.attachedFiles.size).toBe(0);
      expect(playback.fileIndex).toBe(0);
      expect(playback.currentTime).toBe(0);
      expect(await liveUrls()).toEqual([]);
    });

    it('attaches them in any order, and opens the first there is until one is played', async () => {
      await useTranscriptStore().setDoc(three);
      const playback = usePlaybackStore();
      const stranger = fileOf('notes.mp3', 10);
      expect(playback.attachMatching([partFile(3), stranger])).toEqual({
        filled: 1,
        unknown: [stranger],
      });
      expect(playback.fileIndex).toBe(2);
      expect(playback.currentTime).toBe(third.start);
      playback.registerAudioElement(asAudio(new FakeAudio()));
      playback.attachMatching([partFile(2)]);
      expect(playback.fileIndex).toBe(1);
      playback.seekTo(START_2 + 3);
      playback.attachMatching([partFile(1)]);
      expect(playback.playing).toBe(true);
      expect(playback.currentTime).toBe(START_2 + 3);
      expect([...playback.playableFiles].sort()).toEqual([0, 1, 2]);
      expect(playback.attachMatching([partFile(1)])).toEqual({ filled: 0, unknown: [] });
      expect(await liveUrls()).toHaveLength(1);
    });

    it('tries a file again that could not be played, when it is chosen again', async () => {
      const { playback, el } = await withParts();
      playback.seekTo(START_2 + 3);
      el.fail();
      expect(playback.attachMatching([partFile(2)]).filled).toBe(1);
      expect(playback.playbackError).toBeNull();
      expect(el.src).toBe('blob:3');
      expect([...playback.playableFiles]).toEqual([0, 1]);
      el.fail();
      expect(playback.playbackError).toBe(PLAYBACK_MESSAGES.unplayable);
    });

    it('replaces the file in the player, and only that', async () => {
      const { playback } = await withParts();
      playback.openFile(1);
      const confirm = vi.fn(() => Promise.resolve(true));
      await playback.attachManual(partFile(2), confirm);
      expect(confirm).not.toHaveBeenCalled();
      await playback.attachManual(fileOf('part2.wav', 10), confirm);
      expect(confirm).toHaveBeenCalledOnce();
      expect(playback.fileIndex).toBe(1);
      expect(playback.sourceMatch).toBe('mismatch');
      expect(playback.currentTime).toBe(START_2);
      playback.openFile(0);
      expect(playback.sourceMatch).toBe('same-run');
      expect(await liveUrls()).toHaveLength(1);
    });

    describe('a stretch of it (a sample in Who is who)', () => {
      const at = (el: FakeAudio, sec: number) => {
        el.currentTime = sec;
        el.fire('timeupdate');
      };

      it('plays from a file that is not in the player, and stops at the end', async () => {
        const { playback, el } = await withParts();
        playback.playStretch(START_2 + 3, START_2 + 6);
        expect(playback.fileIndex).toBe(1);
        at(el, 5.9);
        expect(playback.playing).toBe(true);
        at(el, 6.05);
        expect(el.paused).toBe(true);
        expect(playback.playing).toBe(false);
      });

      it('leaves what the user plays or seeks afterwards alone', async () => {
        const { playback, el } = await withParts();
        const goOn = () => {
          at(el, 9);
          at(el, 14);
          expect(playback.playing).toBe(true);
        };
        playback.playStretch(3, 6);
        at(el, 6.1);
        void el.play(); // the player's own button
        goOn();
        playback.playStretch(3, 6);
        playback.pause();
        void el.play();
        goOn();
        playback.playStretch(3, 6);
        playback.seekTo(4);
        goOn();
        playback.playStretch(3, 6);
        playback.togglePlay();
        playback.togglePlay();
        goOn();
        playback.playStretch(3, 6);
        playback.openFile(1);
        at(el, 9);
        expect(playback.playing).toBe(true);
      });

      it('gives way to the next one', async () => {
        const { playback, el } = await withParts();
        playback.playStretch(3, 6);
        playback.playStretch(8, 12);
        at(el, 8.1);
        at(el, 11);
        expect(playback.playing).toBe(true);
        at(el, 12);
        expect(playback.playing).toBe(false);
      });

      it('does not run on into the next file at the end of its own', async () => {
        const { playback, el } = await withParts();
        playback.playStretch(12, START_2);
        el.finish(16.6);
        expect([playback.playing, playback.fileIndex]).toEqual([false, 0]);
        // Also when the clock got there just before the file ended.
        playback.playStretch(12, 16);
        el.currentTime = el.duration = 16.6;
        el.ended = true;
        el.fire('timeupdate');
        el.fire('ended');
        expect([playback.playing, playback.fileIndex]).toEqual([false, 0]);
        expect(opened()).toEqual(['part1.mp3']);
      });

      it('forgets its end when play() is refused or the element goes', async () => {
        const { playback, el } = await withParts();
        el.play.mockImplementationOnce(() =>
          Promise.reject(new DOMException('', 'NotAllowedError')),
        );
        playback.playStretch(3, 6);
        await nextTick();
        await nextTick();
        void el.play();
        at(el, 9);
        expect(playback.playing).toBe(true);

        playback.playStretch(3, 6);
        const next = new FakeAudio();
        playback.registerAudioElement(asAudio(next));
        void next.play();
        at(next, 9);
        expect(playback.playing).toBe(true);
      });

      it('is not followed, and the next turn clicked is', async () => {
        const { playback } = await withParts();
        playback.playStretch(3, 6);
        expect(playback.followPaused).toBe(true);
        playback.playStretch(START_2 + 3, START_2 + 6);
        expect(playback.followPaused).toBe(true);
        playback.seekTo(3);
        expect(playback.followPaused).toBe(false);
      });

      it('is stopped before the player says it plays', async () => {
        const { playback, el } = await withParts();
        el.play.mockImplementationOnce(() => {
          el.paused = false; // its event comes later
          return Promise.resolve();
        });
        playback.playStretch(3, 6);
        playback.pause();
        expect(el.paused).toBe(true);
      });

      it('does nothing in a file that is not attached, and shows why for one that cannot be played', async () => {
        const { playback, el } = await withParts(1);
        playback.playStretch(START_2 + 3, START_2 + 6);
        expect(el.play).not.toHaveBeenCalled();
        el.fail();
        playback.playStretch(3, 6);
        expect(el.play).not.toHaveBeenCalled();
        expect(playback.playbackError).toBe(PLAYBACK_MESSAGES.unplayable);
      });
    });
  });
});
