import { createPinia, setActivePinia } from 'pinia';
import { effectScope, type EffectScope } from 'vue';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { makeJoinedDoc, TEST_SOURCE } from '../../testing/transcriptDoc';
import { usePlaybackStore } from '../playback';
import { useTranscriptStore } from '../transcript';
import { createPlayer, TO_END } from './player';

// What playback.spec.ts, which sees the player through the store, doesn't cover.

vi.mock('../../storage/idb', () => ({
  saveLastTranscript: vi.fn(() => Promise.resolve(true)),
  loadLastTranscript: vi.fn(() => Promise.resolve(null)),
  clearLastTranscript: vi.fn(() => Promise.resolve()),
}));

/** Just enough of an <audio> element. A test fires the events of a file's end itself. */
class FakeAudio extends EventTarget {
  src = '';
  currentTime = 0;
  duration = NaN;
  paused = true;
  ended = false;
  error = null;

  play = vi.fn(() => {
    this.paused = this.ended = false;
    this.fire('play');
    return Promise.resolve();
  });

  pause = vi.fn(() => {
    this.paused = true;
    this.fire('pause');
  });

  fire(type: string): void {
    this.dispatchEvent(new Event(type));
  }

  /** At the end of a file of `duration` seconds, before the browser says so. */
  reachEnd(duration: number): void {
    this.currentTime = this.duration = duration;
    this.paused = this.ended = true;
  }
}

const asAudio = (el: FakeAudio) => el as unknown as HTMLAudioElement;

beforeEach(() => {
  let urls = 0;
  vi.spyOn(URL, 'createObjectURL').mockImplementation(() => `blob:${++urls}`);
  vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => undefined);
});
afterEach(() => vi.restoreAllMocks());

describe('createPlayer', () => {
  let scope: EffectScope;
  /** Frames asked for and not cancelled. */
  let frames: Set<number>;

  beforeEach(() => {
    scope = effectScope();
    frames = new Set();
    let last = 0;
    vi.spyOn(window, 'requestAnimationFrame').mockImplementation(() => {
      frames.add(++last);
      return last;
    });
    vi.spyOn(window, 'cancelAnimationFrame').mockImplementation((id) => void frames.delete(id));
  });
  afterEach(() => scope.stop());

  /** A player that plays a file. */
  function playing() {
    const events = {
      started: vi.fn(),
      moved: vi.fn(),
      ended: vi.fn(() => false),
      unplayable: vi.fn(),
    };
    const player = scope.run(() => createPlayer(events))!;
    const el = new FakeAudio();
    player.setElement(asAudio(el));
    player.load(new File(['x'], 'a.mp3'), 0, TO_END);
    expect(player.playing.value).toBe(true);
    expect(frames.size).toBe(1);
    return { player, el, events };
  }

  it('still plays between the `pause` and the `ended` of a file, and stops if no other follows', () => {
    const { player, el, events } = playing();
    el.reachEnd(5);
    el.fire('pause');
    expect(player.playing.value).toBe(true);
    expect(events.ended).not.toHaveBeenCalled();
    el.fire('ended');
    expect(events.ended).toHaveBeenCalledOnce();
    expect(player.playing.value).toBe(false);
    expect(events.moved).toHaveBeenLastCalledWith(5);
  });

  it('plays on without a break when another file follows', () => {
    const { player, el, events } = playing();
    events.ended.mockImplementation(() => {
      player.load(new File(['x'], 'b.mp3'), 0, TO_END);
      return true;
    });
    el.reachEnd(5);
    el.fire('pause');
    el.fire('ended');
    expect(player.playing.value).toBe(true);
    expect(frames.size).toBe(1);
    expect(events.started).toHaveBeenCalledOnce();
  });

  it.each<[string, (made: ReturnType<typeof playing>) => void]>([
    ['paused', ({ player }) => player.pause()],
    ['paused with its own button', ({ el }) => el.pause()],
    ['given another file to show', ({ player }) => player.load(new File(['x'], 'b.mp3'), 0)],
    ['emptied', ({ player }) => player.unload()],
    ['without its element', ({ player }) => player.setElement(null)],
    ['disposed of', () => scope.stop()],
  ])('reads no more frames once it is %s', (_, stop) => {
    const made = playing();
    stop(made);
    expect(made.player.playing.value).toBe(false);
    expect(frames.size).toBe(0);
  });
});

describe('a stretch in a file whose length differs from its length on the clock', () => {
  const joined = makeJoinedDoc();
  const START_2 = joined.source.files![1]!.start;

  afterEach(() => {
    usePlaybackStore().$dispose();
    useTranscriptStore().$dispose();
  });

  async function withParts() {
    localStorage.clear();
    setActivePinia(createPinia());
    await useTranscriptStore().setDoc(joined);
    const playback = usePlaybackStore();
    playback.attachFromRun([1, 2].map((n) => new File(['x'], `part${n}.mp3`)));
    const el = new FakeAudio();
    playback.registerAudioElement(asAudio(el));
    return { playback, el };
  }

  it('stops at the break when the file is longer', async () => {
    const { playback, el } = await withParts();
    playback.playStretch(12, START_2);
    el.currentTime = START_2 - 0.1;
    el.fire('timeupdate');
    expect(playback.playing).toBe(true);
    el.currentTime = START_2 + 0.1;
    el.fire('timeupdate');
    expect(playback.playing).toBe(false);
    expect(el.paused).toBe(true);
  });

  it('plays nothing past the end of a shorter file that has ended', async () => {
    const { playback, el } = await withParts();
    playback.playStretch(2, 6);
    el.reachEnd(5);
    el.fire('pause');
    el.fire('ended');
    el.play.mockClear();
    playback.playStretch(9, 12);
    expect(el.play).not.toHaveBeenCalled();
    expect(playback.fileIndex).toBe(0);
    expect(playback.playing).toBe(false);
  });
});

it('keeps what plays when a run hands over no files', async () => {
  setActivePinia(createPinia());
  await useTranscriptStore().setDoc(makeJoinedDoc());
  const playback = usePlaybackStore();
  playback.attachMatching([new File([new Uint8Array(TEST_SOURCE.fileSize)], 'part2.mp3')]);
  playback.registerAudioElement(asAudio(new FakeAudio()));
  playback.togglePlay();
  const { currentTime } = playback;
  playback.attachFromRun([]);
  expect(playback.playing).toBe(true);
  expect(playback.currentTime).toBe(currentTime);
  playback.$dispose();
  useTranscriptStore().$dispose();
});
