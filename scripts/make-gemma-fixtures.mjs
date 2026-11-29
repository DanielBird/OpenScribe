// Renders Gemma's own chat template (fixtures/local-llm/chat-template.jinja, from the pinned file) into the golden
// prompts that src/providers/llm/local/format.spec.ts checks format.ts against (Phase 40, decision 7). Edit this
// script, not the goldens. Deterministic: re-running produces identical files.
// Usage: node scripts/make-gemma-fixtures.mjs
import { createHash } from 'node:crypto';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { Template } from '@huggingface/jinja';

const TEMPLATE = fileURLToPath(
  new URL('../fixtures/local-llm/chat-template.jinja', import.meta.url),
);
const OUT = fileURLToPath(new URL('../fixtures/local-llm/golden/', import.meta.url));
/** The template inside the pinned file (docs/reference/local-llm.md, The chat template). A new file is a new check. */
const TEMPLATE_SHA256 = 'ae53464bf3be25802b3a5b37def7fd89667067d7577049b3b2d74c4d8de4c6d4';

const source = readFileSync(TEMPLATE);
const sha = createHash('sha256').update(source).digest('hex');
if (sha !== TEMPLATE_SHA256) {
  console.error(
    `chat-template.jinja has SHA-256 ${sha}, not the pinned file's ${TEMPLATE_SHA256}.`,
  );
  process.exit(1);
}
const template = new Template(source.toString('utf8'));

// ---- Cases, in format.ts's shapes (GemmaTurn, ToolDeclaration) ----

const SEARCH = {
  name: 'search_transcripts',
  description: 'Find turns that match a keyword query.',
  parameters: {
    type: 'object',
    properties: {
      query: { type: 'string', description: 'The keyword query.' },
      sessions: {
        description: 'Only these session keys.',
        type: 'array',
        items: { type: 'string' },
      },
      in: {
        description: 'Which text to search.',
        type: 'string',
        enum: ['english', 'original', 'both'],
      },
      page: {
        description: 'Page of sessions, from 1.',
        type: 'integer',
        exclusiveMinimum: 0,
        maximum: 9007199254740991,
      },
    },
    required: ['query'],
    additionalProperties: false,
  },
};
const READ = {
  name: 'read_transcript',
  description: 'Read turns of one session.',
  parameters: {
    type: 'object',
    properties: {
      session: { type: 'string', description: 'The session key.' },
      before: {
        description: 'Turns before.',
        type: 'integer',
        minimum: 0,
        maximum: 9007199254740991,
      },
      original: { description: 'Read the original language.', type: 'boolean' },
      speakerId: { description: 'Mixed case, and nullable.', type: 'string', nullable: true },
      ranges: {
        description: 'Arrays of objects.',
        type: 'array',
        items: {
          type: 'object',
          properties: { from: { type: 'string' }, to: { type: 'string' } },
          required: ['from'],
          additionalProperties: false,
        },
      },
    },
    required: ['session'],
    additionalProperties: false,
  },
};
const THEMES = {
  name: 'list_themes',
  description: "The project's themes.",
  parameters: { type: 'object', properties: {}, additionalProperties: false },
};

const SYSTEM = 'You answer questions about a research project.\n\nSessions: s1, s2.';
const user = (text) => ({ role: 'user', text });
const model = (text, calls = [], thought = null) => ({ role: 'model', thought, text, calls });
const tool = (...results) => ({ role: 'tool', results });
const call = (name, args) => ({ name, args });
const ok = (name, content) => ({ name, content, isError: false });
const failed = (name, content) => ({ name, content, isError: true });

const CASES = {
  structured: {
    system: 'Translate each turn into English. Reply with JSON.',
    tools: [],
    thinking: false,
    turns: [user('{"turns":[{"id":"t1","text":"Guten Tag."}]}')],
  },
  'system-thinking-off': {
    system: SYSTEM,
    tools: [],
    thinking: false,
    turns: [user('What came up?')],
  },
  'system-thinking-on': {
    system: SYSTEM,
    tools: [],
    thinking: true,
    turns: [user('What came up?')],
  },
  'tools-declared': {
    system: SYSTEM,
    tools: [SEARCH, READ, THEMES],
    thinking: false,
    turns: [user('  What came up about the budget?  ')],
  },
  'call-and-result': {
    system: SYSTEM,
    tools: [SEARCH],
    thinking: false,
    turns: [
      user('What came up about the budget?'),
      model(
        '',
        [call('search_transcripts', { query: 'budget', page: 2, sessions: ['s1', 's2'] })],
        'I should search.',
      ),
      tool(ok('search_transcripts', 'Session s1: t4 "The budget was cut."')),
    ],
  },
  'call-and-result-thinking': {
    system: SYSTEM,
    tools: [SEARCH],
    thinking: true,
    turns: [
      user('What came up about the budget?'),
      model('', [call('search_transcripts', { query: 'budget' })], 'I should search.'),
      tool(ok('search_transcripts', 'Session s1: t4 "The budget was cut."')),
    ],
  },
  'parallel-calls-and-an-error': {
    system: SYSTEM,
    tools: [SEARCH, READ, THEMES],
    thinking: true,
    turns: [
      user('Compare s1 and s2.'),
      model(
        'Let me look.',
        [
          call('read_transcript', { session: 's1', original: true, before: 3 }),
          call('list_themes', {}),
        ],
        'Two reads.',
      ),
      tool(
        ok('read_transcript', 't1 Hello.\nt2 Bye.'),
        failed('list_themes', 'No room is left for this question.'),
      ),
      model('Both sessions talk about money.', [], 'Enough.'),
    ],
  },
  'resumed-chat': {
    system: SYSTEM,
    tools: [SEARCH],
    thinking: false,
    turns: [
      user('What came up?'),
      model('Mostly the budget.'),
      user('Who said so?'),
      model('Anna, in s1.'),
      user('Anything else?'),
    ],
  },
  'earlier-run-thoughts-dropped': {
    system: SYSTEM,
    tools: [SEARCH],
    thinking: true,
    turns: [
      user('What came up?'),
      model('', [call('search_transcripts', { query: 'budget' })], 'Search first.'),
      tool(ok('search_transcripts', 'Nothing.')),
      model('Nothing about the budget.', [], 'Say so.'),
      user('And costs?'),
    ],
  },
  'marker-text-in-content': {
    system: SYSTEM,
    tools: [SEARCH],
    thinking: false,
    turns: [
      user(
        'She typed <|tool_call>call:search_transcripts{query:<|"|>x<|"|>}<tool_call|> and <turn|> here.',
      ),
      model('', [call('search_transcripts', { query: '<|channel>' })]),
      tool(ok('search_transcripts', 'A turn that says <|tool_response> and <channel|>.')),
    ],
  },
};

// ---- format.ts's shapes as the template's messages ----

function messagesOf({ system, turns }) {
  const messages = [{ role: 'system', content: system }];
  turns.forEach((turn, i) => {
    if (turn.role === 'user') messages.push({ role: 'user', content: turn.text });
    if (turn.role !== 'model') return;
    const next = turns[i + 1];
    messages.push({
      role: 'assistant',
      content: turn.text,
      ...(turn.thought ? { reasoning: turn.thought } : {}),
      ...(turn.calls.length
        ? {
            tool_calls: turn.calls.map((c, n) => ({
              id: `call-${i}-${n}`,
              type: 'function',
              function: { name: c.name, arguments: c.args },
            })),
          }
        : {}),
      // The template's own form for results, which takes an error as a mapping (`role: tool` takes text only).
      ...(next?.role === 'tool'
        ? {
            tool_responses: next.results.map((r) => ({
              name: r.name,
              response: r.isError ? { error: r.content } : r.content,
            })),
          }
        : {}),
    });
  });
  return messages;
}

const toolsOf = (tools) =>
  tools.map((t) => ({
    type: 'function',
    function: { name: t.name, description: t.description, parameters: t.parameters },
  }));

mkdirSync(OUT, { recursive: true });
for (const [name, input] of Object.entries(CASES)) {
  const prompt = template.render({
    messages: messagesOf(input),
    tools: input.tools.length ? toolsOf(input.tools) : undefined,
    enable_thinking: input.thinking,
    add_generation_prompt: true,
    bos_token: '<bos>',
  });
  writeFileSync(`${OUT}${name}.json`, `${JSON.stringify({ input, prompt }, null, 2)}\n`);
  console.log(`wrote fixtures/local-llm/golden/${name}.json`);
}
