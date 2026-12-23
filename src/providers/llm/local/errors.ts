// Gemma's failures as ProviderErrors (Phase 40, decision 13). The worker's and Rust's kinds aren't ProviderErrorKinds,
// so each maps to one, with the reason in `opts.local` for `/compact` and the worker's detail for Technical details
// (D41). The messages are drafts (D13).
import { ProviderError, type LocalLlmReason } from '../../errors';
import { LocalLlmError, toLocalLlmError, type LocalLlmErrorKind } from './bridge';

export const LOCAL_LLM_MESSAGES = {
  notReady:
    "Gemma isn't downloaded on this computer. Download it in Settings, or choose another model.",
  noCard:
    "Gemma needs a graphics card, and DeScribe didn't find one. Choose Claude or Gemini for this.",
  memory:
    "Gemma doesn't fit in this computer's memory now. Close other programs, or wait for a transcription to finish, " +
    'then try again.',
  tooLong: 'This is too long for Gemma on this computer. Choose Claude or Gemini for it.',
  tooLongChat:
    'This chat is too long for Gemma on this computer. Use /compact, or start a new chat, which can use Claude or Gemini.',
  tooLongFirstQuestion:
    'This is too long for Gemma on this computer. Ask a shorter question, or start a new chat with Claude or Gemini.',
  gpu: (card: string | null) =>
    card
      ? `The graphics card (${card}) stopped while Gemma was working.`
      : 'The graphics card stopped while Gemma was working.',
  engine: 'Gemma had a problem on this computer. Try again.',
  badOutput: "Gemma sent a reply that DeScribe couldn't read. Try again.",
  aborted: 'Cancelled.',
} as const;

export interface LocalErrorContext {
  /**
   * What `too-long` suggests: /compact in a chat, unless it's the first question, which leaves nothing to compact. A
   * chat keeps its model, so another one needs a new chat (audit BUG-4). Translation and summaries can just choose one.
   */
  where: 'task' | 'chat' | 'first-question';
  /** The card Gemma was asked to run on, if known, for the `gpu` message when the failure doesn't name one. */
  card: string | null;
}

/**
 * Each kind's `ProviderError` kind, message and options, but `cancelled`, which is `aborted`. The next request would meet
 * the lasting ones too, perhaps after another minute's load. `too-long` is about its own request only.
 */
function mapped(
  kind: Exclude<LocalLlmErrorKind, 'cancelled'>,
  ctx: LocalErrorContext,
): {
  kind: ProviderError['kind'];
  message: string;
  retryable?: boolean;
  lasting?: boolean;
  fixIn?: 'settings';
} {
  switch (kind) {
    case 'not-ready':
      return { kind: 'validation', message: LOCAL_LLM_MESSAGES.notReady, fixIn: 'settings' };
    case 'no-card':
      return { kind: 'validation', message: LOCAL_LLM_MESSAGES.noCard, lasting: true };
    // Not retried: an automatic retry would load 14 GB again into a computer that just ran out of memory.
    case 'memory':
      return {
        kind: 'server',
        message: LOCAL_LLM_MESSAGES.memory,
        retryable: false,
        lasting: true,
      };
    case 'too-long':
      return {
        kind: 'validation',
        message: {
          task: LOCAL_LLM_MESSAGES.tooLong,
          chat: LOCAL_LLM_MESSAGES.tooLongChat,
          'first-question': LOCAL_LLM_MESSAGES.tooLongFirstQuestion,
        }[ctx.where],
      };
    case 'gpu':
      return {
        kind: 'server',
        message: LOCAL_LLM_MESSAGES.gpu(ctx.card),
        retryable: false,
        lasting: true,
      };
    case 'engine':
      return { kind: 'unknown', message: LOCAL_LLM_MESSAGES.engine };
  }
}

/** Anything a Gemma request threw, as the `ProviderError` the provider throws. A ProviderError passes through. */
export function toLocalProviderError(err: unknown, ctx: LocalErrorContext): ProviderError {
  if (err instanceof ProviderError) return err;
  const local = err instanceof LocalLlmError ? err : toLocalLlmError(err);
  const detail = `${local.kind}: ${local.detail}`;
  if (local.kind === 'cancelled') return new ProviderError('aborted', LOCAL_LLM_MESSAGES.aborted);
  // The card Gemma ran on, as Rust reports it, names the card better than the saved one (which may be gone).
  const { kind, message, retryable, lasting, fixIn } = mapped(local.kind, {
    ...ctx,
    card: local.card?.name ?? ctx.card,
  });
  const reason: LocalLlmReason = local.kind;
  return new ProviderError(kind, message, {
    detail,
    local: reason,
    ...(retryable !== undefined ? { retryable } : {}),
    ...(lasting ? { lasting } : {}),
    ...(fixIn ? { fixIn } : {}),
  });
}

/** A reply that couldn't be read or checked. */
export function badOutput(detail: string): ProviderError {
  return new ProviderError('bad_output', LOCAL_LLM_MESSAGES.badOutput, {
    detail: detail.slice(0, 300),
  });
}
