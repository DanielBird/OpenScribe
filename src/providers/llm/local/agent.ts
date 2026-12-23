// The project agent with Gemma on this computer (Phase 40, decision 9): the same contract and the same loop as
// `claudeAgent.ts` and `geminiAgent.ts` (`agentLoop.ts`). Tools are declared, called and answered in the chat
// template's own syntax (`format.ts`), a lazy grammar holds each call to a listed tool (`grammar.ts`), and calls and
// thoughts are read only from special tokens (`reply.ts`).
import { createConversations, runAgentLoop, type ConversationRegistry } from '../agentLoop';
import { LOCAL_MODEL, LOCAL_THINKING_FOR } from '../models';
import type {
  AgentConversation,
  AgentExchange,
  AgentProvider,
  AgentRunRequest,
  AgentRunResult,
  AgentTool,
  AgentUsage,
} from '../types';
import type { LocalLlmResult } from './bridge';
import { badOutput, LOCAL_LLM_MESSAGES } from './errors';
import {
  agentPrompt,
  toolDeclaration,
  type GemmaCall,
  type GemmaResult,
  type GemmaTurn,
} from './format';
import { toolCallGrammar, TOOL_CALL_TRIGGERS } from './grammar';
import { cardName, localError, runLocalRequest, type LocalProviderOptions } from './provider';
import { ReplyReader } from './reply';

/** A call that couldn't be read is sent again once, as Gemini's malformed calls are. */
const MALFORMED_RETRIES = 1;

/**
 * The room guard's answer (decision 6): the only wording this provider adds. The loop gives it back to the model as
 * the tool's error result, so the model answers with what it has.
 */
export const NO_ROOM = 'No room is left for this question. Answer with what you have.';

/** Room kept for one more tool result: a full page of search hits (60 hits), estimated high. */
export const LARGEST_RESULT_TOKENS = 6_000;

/** The template's markup around one call and its result. */
const CALL_OVERHEAD_TOKENS = 64;

const CJK = /[\u3040-\u30ff\u3400-\u4dbf\u4e00-\u9fff\uac00-\ud7af\uf900-\ufaff]/gu;

/**
 * A deliberately high estimate of `text`'s tokens: one per CJK character, one per 3 other characters. The worker
 * counts the real ones; this only has to err on the side of room.
 */
export function roughTokens(text: string): number {
  const cjk = text.match(CJK)?.length ?? 0;
  return cjk + Math.ceil((text.length - cjk) / 3);
}

// Made when first used: a module only the desktop build uses does no work at import (AGENTS.md rule 1).
let registry: ConversationRegistry<GemmaTurn> | null = null;
const conversations = () => (registry ??= createConversations<GemmaTurn>('localAgent'));

function usageOf(usage: LocalLlmResult['usage']): AgentUsage {
  return {
    inputTokens: usage.promptTokens - usage.cachedTokens,
    outputTokens: usage.outputTokens,
    cacheReadTokens: usage.cachedTokens,
    cacheWriteTokens: 0,
  };
}

/**
 * Keeps a question inside Gemma's context (decision 6). The reading budgets don't count search hits or the calls'
 * own text, so once what's left after the last request, its reply cap and the results since is less than one more
 * large result, each call answers as spent. A result too large for what's left answers so too.
 */
class RoomGuard {
  private used = 0;
  private pending = 0;

  /** After each request: what its prompt and reply took. */
  measured(usage: LocalLlmResult['usage']): void {
    this.used = usage.promptTokens + usage.outputTokens;
    this.pending = 0;
  }

  private left(): number {
    return LOCAL_MODEL.contextTokens - this.used - LOCAL_MODEL.replyTokens.chat - this.pending;
  }

  wrap(tool: AgentTool): AgentTool {
    return {
      ...tool,
      run: async (input, signal) => {
        if (this.left() < LARGEST_RESULT_TOKENS) throw new Error(NO_ROOM);
        const result = await tool.run(input, signal);
        const cost = roughTokens(result.content) + CALL_OVERHEAD_TOKENS;
        if (cost > this.left()) throw new Error(NO_ROOM);
        this.pending += cost;
        return result;
      },
    };
  }
}

export function createLocalAgent(opts: LocalProviderOptions): AgentProvider {
  async function run(req: AgentRunRequest): Promise<AgentRunResult> {
    // Built once, so every request of the run starts with the same text and the worker reuses its prefix.
    const declarations = req.tools.map(toolDeclaration);
    const lazyGrammar = declarations.length
      ? { grammar: toolCallGrammar(declarations), triggers: TOOL_CALL_TRIGGERS }
      : undefined;
    const system = [req.instructions, req.context].filter((text) => text !== '').join('\n\n');
    const thinking = LOCAL_THINKING_FOR[req.effort];
    const guard = new RoomGuard();

    return runAgentLoop<GemmaTurn, GemmaCall, GemmaResult>(
      { ...req, tools: req.tools.map((tool) => guard.wrap(tool)) },
      {
        model: opts.model,
        conversations: conversations(),
        resends: MALFORMED_RETRIES,
        messages: { aborted: LOCAL_LLM_MESSAGES.aborted, badOutput: LOCAL_LLM_MESSAGES.badOutput },
        userTurn: (text) => ({ role: 'user', text }),

        async send(turns, output) {
          const prompt = agentPrompt({ system, tools: declarations, turns, thinking });
          const reader = new ReplyReader((delta) => output.text(delta), prompt.startsInThought);
          const result = await runLocalRequest(
            opts,
            {
              segments: prompt.segments,
              ...(lazyGrammar ? { lazyGrammar } : {}),
              maxTokens: LOCAL_MODEL.replyTokens.chat,
            },
            req.signal,
            (token) => reader.push(token),
          );
          output.usage(usageOf(result.usage));
          guard.measured(result.usage);

          const reply = reader.finish();
          if (reply.unfinishedCall && result.stop === 'length') {
            throw badOutput('a tool call cut off at the reply cap');
          }
          if (reply.malformed) return { resend: reply.malformed };
          if (reply.unfinishedCall) return { resend: "a tool call wasn't finished" };

          const calls = reply.calls.map((c) => ({ name: c.name, args: c.input }));
          return {
            turn: { role: 'model', thought: reply.thought, text: reply.text, calls },
            text: reply.text,
            calls,
            next: calls.length > 0 ? 'tools' : result.stop === 'length' ? 'limit' : 'done',
          };
        },

        callOf: (call) => ({ name: call.name, input: call.args }),
        result: (call, { content, isError }) => ({ name: call.name, content, isError }),
        resultsTurn: (results) => ({ role: 'tool', results }),
        toError: (err) =>
          localError(err, req.signal, {
            where: req.conversation ? 'chat' : 'first-question',
            card: cardName(opts),
          }),
      },
    );
  }

  /** Earlier questions and answers as text: no thoughts and no calls, as for the other providers (D29). */
  function resume(history: readonly AgentExchange[]): AgentConversation {
    const turns: GemmaTurn[] = history.flatMap(({ question, answer }) => [
      { role: 'user', text: question },
      { role: 'model', thought: null, text: answer, calls: [] },
    ]);
    return conversations().make(opts.model, turns);
  }

  return { model: opts.model, run, resume };
}
