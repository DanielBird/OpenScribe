// Gemma on this computer as an LlmProvider (Phase 40, decision 8): translation batches and session summaries, as
// structured output held by a grammar, with thinking off. The reply is still parsed and checked with zod, as for
// Claude and Gemini. Nothing is sent anywhere: the request goes to the desktop app's worker (`bridge.ts`).
import type { LlmProviderId } from '../../../domain/transcript';
import { z } from '../../../lib/zod';
import { ProviderError } from '../../errors';
import type { GpuChoice } from '../../transcription/types';
import { LOCAL_MODEL } from '../models';
import { DEFAULT_MAX_OUTPUT_TOKENS, type LlmProvider, type StructuredRequest } from '../types';
import type { LocalLlmBridge, LocalLlmEvent, LocalLlmRequest, LocalLlmResult } from './bridge';
import {
  badOutput,
  LOCAL_LLM_MESSAGES,
  toLocalProviderError,
  type LocalErrorContext,
} from './errors';
import { structuredPrompt } from './format';
import { jsonGrammar } from './grammar';
import type { ReplyToken } from './reply';

/** What a Gemma request is doing, for "Waiting for Gemma…" and "Loading Gemma…" (decision 13). */
export type LocalLlmActivity =
  | { state: 'waiting' }
  | { state: 'loading' }
  | { state: 'reading'; done: number; total: number }
  | { state: 'writing' };

export interface LocalLlmOptions {
  /** The saved card (`llmDevice`); null or left out is the default card (decision 5). */
  device?: GpuChoice | null;
  onActivity?: (activity: LocalLlmActivity) => void;
}

export interface LocalProviderOptions extends LocalLlmOptions {
  bridge: LocalLlmBridge;
  model: string;
}

/**
 * The card a failure names when Rust doesn't say which it ran on (a failure while loading): the one asked for, else
 * the one the last request ran on.
 */
export function cardName(opts: LocalProviderOptions): string | null {
  return opts.device?.name ?? opts.bridge.lastTimings()?.card.name ?? null;
}

/** One request, its events turned into activity and tokens. Rejects with what the bridge rejected with. */
export function runLocalRequest(
  opts: LocalProviderOptions,
  request: LocalLlmRequest,
  signal: AbortSignal,
  onToken: (token: ReplyToken) => void,
): Promise<LocalLlmResult> {
  let writing = false;
  const onEvent = (event: LocalLlmEvent) => {
    if (event.event === 'token') {
      if (!writing) {
        writing = true;
        opts.onActivity?.({ state: 'writing' });
      }
      onToken({ text: event.text, special: event.special });
    } else if (event.event === 'prompt') {
      opts.onActivity?.({ state: 'reading', done: event.done, total: event.total });
    } else {
      opts.onActivity?.({ state: event.event });
    }
  };
  return opts.bridge.generate(request, { device: opts.device ?? null, signal, onEvent });
}

/** Any error of a request, as the ProviderError it throws. A cancelled signal is always `aborted`. */
export function localError(
  err: unknown,
  signal: AbortSignal | undefined,
  ctx: LocalErrorContext,
): ProviderError {
  if (signal?.aborted) return new ProviderError('aborted', LOCAL_LLM_MESSAGES.aborted);
  return toLocalProviderError(err, ctx);
}

export function createLocalLlmProvider(opts: LocalProviderOptions): LlmProvider {
  const id: LlmProviderId = 'local';
  return {
    id,
    model: opts.model,

    async generateStructured<T>(req: StructuredRequest<T>): Promise<T> {
      const signal = req.signal ?? new AbortController().signal;
      try {
        if (signal.aborted) throw new ProviderError('aborted', LOCAL_LLM_MESSAGES.aborted);
        const grammar = jsonGrammar(z.toJSONSchema(req.schema));
        let text = '';
        let special: string | null = null;
        const result = await runLocalRequest(
          opts,
          {
            segments: structuredPrompt(req.system, req.input),
            grammar,
            maxTokens: Math.min(
              req.maxOutputTokens ?? DEFAULT_MAX_OUTPUT_TOKENS,
              LOCAL_MODEL.replyTokens.structured,
            ),
          },
          signal,
          (token) => {
            // The grammar allows no special token; one would mean the reply isn't what was asked for.
            if (token.special) special ??= token.text;
            else text += token.text;
          },
        );
        if (signal.aborted) throw new ProviderError('aborted', LOCAL_LLM_MESSAGES.aborted);
        if (result.stop === 'length') throw badOutput('stopped at the reply cap');
        if (special !== null) throw badOutput(`a special token in the reply: ${special}`);

        let json: unknown;
        try {
          json = JSON.parse(text);
        } catch {
          throw badOutput('reply is not JSON');
        }
        const parsed = req.schema.safeParse(json);
        if (!parsed.success) throw badOutput(parsed.error.message);
        return parsed.data;
      } catch (err) {
        throw localError(err, signal, { where: 'task', card: cardName(opts) });
      }
    },
  };
}
