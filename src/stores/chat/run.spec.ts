import { describe, expect, it, vi } from 'vitest';
import { ProviderError } from '../../providers/errors';
import { CHAT_MESSAGES } from './messages';
import { createChatRun, type RunContext } from './run';

/** A run whose request ends when the test says so, and the steps called, in order. */
function make() {
  const calls: string[] = [];
  let context: RunContext | undefined;
  let resolve!: (result: string) => void;
  let reject!: (err: unknown) => void;
  const promise = new Promise<string>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  const failed = vi.fn((error: ProviderError) => void calls.push(`failed ${error.kind}`));
  const steps = {
    request: (given: RunContext) => {
      context = given;
      return promise;
    },
    ended: () => void calls.push('ended'),
    done: (result: string) => void calls.push(`done ${result}`),
    failed,
    stopped: () => void calls.push('stopped'),
  };
  return { steps, calls, failed, resolve, reject, context: () => context! };
}

describe('createChatRun', () => {
  it('ends with the result', async () => {
    const run = createChatRun();
    const a = make();
    const started = run.start(a.steps);
    a.resolve('A');
    await started;
    expect(a.calls).toEqual(['ended', 'done A']);
    run.stop();
    expect(a.calls).toHaveLength(2);
  });

  it('fails with a provider error, whatever was thrown', async () => {
    const run = createChatRun();
    const a = make();
    const started = run.start(a.steps);
    a.reject(new Error('boom'));
    await started;
    expect(a.calls).toEqual(['ended', 'failed unknown']);
    expect(a.failed.mock.calls[0]![0].message).toBe(CHAT_MESSAGES.unexpected);
  });

  it('fails when the request throws before it waits', async () => {
    const run = createChatRun();
    const a = make();
    await run.start({
      ...a.steps,
      request: () => {
        throw new ProviderError('validation', 'No key.');
      },
    });
    expect(a.calls).toEqual(['ended', 'failed validation']);
  });

  it.each(['resolve', 'reject'] as const)(
    'Stop ends it at once, and ignores a late %s',
    async (how) => {
      const run = createChatRun();
      const a = make();
      const started = run.start(a.steps);
      run.stop();
      expect(a.context().signal.aborted).toBe(true);
      expect(a.calls).toEqual(['ended', 'stopped']);
      (how === 'resolve' ? a.resolve : a.reject)('late');
      await started;
      expect(a.calls).toEqual(['ended', 'stopped']);
    },
  );

  it('cancelling only ends it', async () => {
    const run = createChatRun();
    const a = make();
    const started = run.start(a.steps);
    run.cancel();
    a.resolve('late');
    await started;
    expect(a.context().signal.aborted).toBe(true);
    expect(a.calls).toEqual(['ended']);
  });

  it('a stopped run that settles late leaves the next one alone', async () => {
    const run = createChatRun();
    const a = make();
    const b = make();
    const first = run.start(a.steps);
    run.stop();
    const second = run.start(b.steps);
    b.context().onGemma('loading');
    a.context().onGemma('waiting');
    a.reject(new Error('late'));
    await first;
    expect(run.gemma.value).toBe('loading');

    b.resolve('B');
    await second;
    expect(b.calls).toEqual(['ended', 'done B']);
    expect(run.gemma.value).toBeNull();
  });
});
