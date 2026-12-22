// The answer as it streams in: its text, tool calls and usage so far, published at most once per animation frame.
import { addUsage, NO_USAGE, type AgentEvent, type AgentUsage } from '../../providers/llm/types';
import type { ChatActivity } from './messages';

export interface AnswerSoFar {
  text: string;
  activity: ChatActivity[];
  usage: AgentUsage;
}

export function createAnswerDraft(publish: (soFar: AnswerSoFar) => void) {
  let soFar: AnswerSoFar = { text: '', activity: [], usage: NO_USAGE };
  let frame: number | null = null;
  let ended = false;

  function onEvent(event: AgentEvent): void {
    if (ended) return;
    const { text, activity, usage } = soFar;
    switch (event.type) {
      case 'text':
        soFar = { ...soFar, text: text + event.delta };
        break;
      case 'retry':
        // A request sent again: what its failed reply streamed goes, so Stop never saves it twice (audit BUG-5).
        soFar = { ...soFar, text: text.slice(0, Math.max(0, text.length - event.discard)) };
        break;
      case 'tool': {
        const call = { tool: event.name, line: event.activity, isError: event.isError };
        soFar = { ...soFar, activity: [...activity, call] };
        break;
      }
      case 'usage':
        soFar = { ...soFar, usage: addUsage(usage, event.usage) };
        break;
    }
    frame ??= requestAnimationFrame(() => {
      frame = null;
      if (!ended) publish(soFar);
    });
  }

  /** Nothing is published or added after this. */
  function end(): void {
    ended = true;
    if (frame !== null) cancelAnimationFrame(frame);
    frame = null;
  }

  return { soFar: () => soFar, onEvent, end };
}
