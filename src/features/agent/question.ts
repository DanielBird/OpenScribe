// A question as the agent gets it (Phase 49): the researcher's words, then a note with the keys of the sessions named
// with `@`. It goes in the user message, so the cached prefix (tools, instructions, context) doesn't change.
import type { ChatMention } from '../../domain/chat';
import { oneLine } from '../../domain/text';

/** The question itself when it names no session. The note only says where to start: evidence may be elsewhere. */
export function questionForAgent(question: string, mentions: readonly ChatMention[] = []): string {
  if (mentions.length === 0) return question;
  return [
    question,
    '',
    'Sessions named with @ in this question:',
    ...mentions.map(({ key, label }) => `- ${key}: ${oneLine(label)}`),
    'Start with these. Look at other sessions too if the question needs it.',
  ].join('\n');
}
