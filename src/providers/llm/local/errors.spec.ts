import { describe, expect, it } from 'vitest';
import { ProviderError, technicalDetails } from '../../errors';
import { LocalLlmError, type LocalLlmErrorKind } from './bridge';
import { badOutput, toLocalProviderError, type LocalErrorContext } from './errors';

const task = { where: 'task', card: null } as const;

describe('toLocalProviderError (decision 13)', () => {
  it.each([
    ['not-ready', 'validation', false, 'settings', true],
    ['no-card', 'validation', false, undefined, true],
    ['memory', 'server', false, undefined, true],
    ['too-long', 'validation', false, undefined, false],
    ['gpu', 'server', false, undefined, true],
    ['engine', 'unknown', false, undefined, false],
  ] as const)('maps %s to %s', (kind, providerKind, retryable, fixIn, lasting) => {
    const err = toLocalProviderError(new LocalLlmError(kind, 'what happened'), task);
    expect(err.kind).toBe(providerKind);
    expect(err.retryable).toBe(retryable);
    expect(err.opts.fixIn).toBe(fixIn);
    expect(err.lasting).toBe(lasting);
    expect(err.opts.local).toBe(kind);
    expect(err.opts.detail).toBe(`${kind}: what happened`);
    expect(technicalDetails(err)).toBe(`${providerKind}\n${kind}: what happened`);
  });

  it('words each reason as drafted', () => {
    const message = (
      kind: LocalLlmErrorKind,
      where: LocalErrorContext['where'] = 'task',
      card: string | null = null,
    ) => toLocalProviderError(new LocalLlmError(kind, 'x'), { where, card }).userMessage;
    expect(message('not-ready')).toBe(
      "Gemma isn't downloaded on this computer. Download it in Settings, or choose another model.",
    );
    expect(message('no-card')).toBe(
      "Gemma needs a graphics card, and DeScribe didn't find one. Choose Claude or Gemini for this.",
    );
    expect(message('memory')).toBe(
      "Gemma doesn't fit in this computer's memory now. Close other programs, or wait for a transcription to " +
        'finish, then try again.',
    );
    expect(message('too-long')).toBe(
      'This is too long for Gemma on this computer. Choose Claude or Gemini for it.',
    );
    expect(message('too-long', 'chat')).toBe(
      'This chat is too long for Gemma on this computer. Use /compact, or start a new chat, which can use Claude or Gemini.',
    );
    // A new chat's first question: there is nothing to compact.
    expect(message('too-long', 'first-question')).toBe(
      'This is too long for Gemma on this computer. Ask a shorter question, or start a new chat with Claude or Gemini.',
    );
    expect(message('gpu', 'task', 'Radeon 740M')).toBe(
      'The graphics card (Radeon 740M) stopped while Gemma was working.',
    );
    expect(message('gpu')).toBe('The graphics card stopped while Gemma was working.');
    // The card Rust says Gemma ran on wins over the saved one, which may be gone.
    const ranOn = new LocalLlmError('gpu', 'x', { name: 'NVIDIA RTX A2000', nth: 0 });
    expect(toLocalProviderError(ranOn, { where: 'task', card: 'Radeon 740M' }).userMessage).toBe(
      'The graphics card (NVIDIA RTX A2000) stopped while Gemma was working.',
    );
    const fromRust = { kind: 'gpu', detail: 'x', card: { name: 'NVIDIA RTX A2000', nth: 0 } };
    expect(toLocalProviderError(fromRust, task).userMessage).toContain('(NVIDIA RTX A2000)');
    expect(message('engine')).toBe('Gemma had a problem on this computer. Try again.');
  });

  it('makes a cancel aborted, with no reason', () => {
    const err = toLocalProviderError(new LocalLlmError('cancelled', 'x'), task);
    expect(err.kind).toBe('aborted');
    expect(err.userMessage).toBe('Cancelled.');
    expect(err.opts.local).toBeUndefined();
  });

  it('passes a ProviderError through, and reads anything else as an engine failure', () => {
    const bad = badOutput('reply is not JSON');
    expect(toLocalProviderError(bad, task)).toBe(bad);
    const odd = toLocalProviderError({ kind: 'later-kind', detail: 'x' }, task);
    expect(odd.opts.local).toBe('engine');
    expect(toLocalProviderError({ kind: 'memory', detail: 'out' }, task).opts.local).toBe('memory');
    expect(toLocalProviderError(new Error('boom'), task).opts.detail).toBe('engine: boom');
  });

  it('says bad_output for an unreadable reply, which is retryable', () => {
    const err = badOutput('x'.repeat(400));
    expect(err).toBeInstanceOf(ProviderError);
    expect(err.kind).toBe('bad_output');
    expect(err.opts.detail).toHaveLength(300);
  });
});
