import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createAnswerDraft } from './draft';

let frames: FrameRequestCallback[] = [];
const runFrames = () => frames.splice(0).forEach((f) => f(0));

beforeEach(() => {
  frames = [];
  vi.stubGlobal('requestAnimationFrame', (cb: FrameRequestCallback) => frames.push(cb));
  // Does nothing, so a frame that was asked for still runs: the draft mustn't rely on it.
  vi.stubGlobal('cancelAnimationFrame', () => undefined);
});
afterEach(() => vi.unstubAllGlobals());

describe('createAnswerDraft', () => {
  it('publishes what came in, once per frame', () => {
    const publish = vi.fn();
    const draft = createAnswerDraft(publish);
    draft.onEvent({ type: 'text', delta: 'One ' });
    draft.onEvent({ type: 'text', delta: 'two' });
    expect(publish).not.toHaveBeenCalled();
    runFrames();
    expect(publish).toHaveBeenCalledOnce();
    expect(publish.mock.lastCall![0]).toMatchObject({ text: 'One two' });

    draft.onEvent({ type: 'tool', name: 'read_transcript', activity: 'Read s1', isError: false });
    runFrames();
    expect(publish).toHaveBeenCalledTimes(2);
    expect(draft.soFar().activity).toEqual([
      { tool: 'read_transcript', line: 'Read s1', isError: false },
    ]);
  });

  it('takes back what a request that is sent again had streamed', () => {
    const draft = createAnswerDraft(() => undefined);
    draft.onEvent({ type: 'text', delta: 'Kept. Lost.' });
    draft.onEvent({ type: 'retry', discard: 6 });
    expect(draft.soFar().text).toBe('Kept.');
    draft.onEvent({ type: 'retry', discard: 100 });
    expect(draft.soFar().text).toBe('');
  });

  it('publishes and adds nothing after its end', () => {
    const publish = vi.fn();
    const draft = createAnswerDraft(publish);
    draft.onEvent({ type: 'text', delta: 'One' });
    draft.end();
    draft.onEvent({ type: 'text', delta: ' two' });
    runFrames();
    expect(publish).not.toHaveBeenCalled();
    expect(draft.soFar().text).toBe('One');
  });
});
