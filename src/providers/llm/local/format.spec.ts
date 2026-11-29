import { describe, expect, it } from 'vitest';
import { z } from '../../../lib/zod';
import {
  agentPrompt,
  declarationSchema,
  isMarker,
  structuredPrompt,
  toolDeclaration,
  type GemmaTurn,
  type ToolDeclaration,
} from './format';

/** The prompts Gemma's own template rendered (`node scripts/make-gemma-fixtures.mjs`). */
interface Golden {
  input: { system: string; tools: ToolDeclaration[]; thinking: boolean; turns: GemmaTurn[] };
  prompt: string;
}
const files = import.meta.glob<Golden>('../../../../fixtures/local-llm/golden/*.json', {
  eager: true,
  import: 'default',
});
const goldens = Object.entries(files).map(
  ([path, golden]) => [path.replace(/^.*\/|\.json$/g, ''), golden] as const,
);

const joined = (segments: readonly { text: string }[]) => segments.map((s) => s.text).join('');

describe('agentPrompt against the template', () => {
  it('has goldens', () => {
    expect(goldens.length).toBeGreaterThanOrEqual(10);
  });

  it.each(goldens)('%s renders as the template does', (_name, { input, prompt }) => {
    const { segments } = agentPrompt(input);
    expect(joined(segments)).toBe(prompt);
  });

  it.each(goldens)('%s marks only whole markers special', (_name, { input }) => {
    const { segments } = agentPrompt(input);
    for (const s of segments) if (s.special) expect(isMarker(s.text)).toBe(true);
    // Neighbouring text is one segment, so it tokenises as one piece.
    segments.forEach((s, i) => {
      if (i > 0 && !s.special) expect(segments[i - 1]?.special).toBe(true);
    });
  });
});

describe('marker text in content', () => {
  const golden = goldens.find(([name]) => name === 'marker-text-in-content')?.[1];

  it('stays in text segments, never special', () => {
    if (!golden) throw new Error('missing golden');
    const { segments } = agentPrompt(golden.input);
    const text = segments.filter((s) => !s.special).map((s) => s.text);
    expect(text.some((t) => t.includes('<|tool_call>call:search_transcripts'))).toBe(true);
    expect(text.some((t) => t.includes('<turn|> here'))).toBe(true);
    expect(text.some((t) => t.includes('<|tool_response> and <channel|>'))).toBe(true);
    // The real markers in that prompt: the template's, in their places.
    const specials = segments.filter((s) => s.special).map((s) => s.text);
    expect(specials.filter((t) => t === '<|tool_call>')).toHaveLength(1);
  });
});

describe('where the reply starts', () => {
  const turns: GemmaTurn[] = [
    { role: 'user', text: 'q' },
    { role: 'model', thought: 't', text: '', calls: [{ name: 'list_themes', args: {} }] },
    { role: 'tool', results: [{ name: 'list_themes', content: 'none', isError: false }] },
  ];

  it('inside a thought after tool results with thinking on', () => {
    const on = agentPrompt({ system: 's', tools: [], turns, thinking: true });
    expect(on.startsInThought).toBe(true);
    expect(joined(on.segments).endsWith('<|channel>thought\n')).toBe(true);
  });

  it('straight after the results with thinking off', () => {
    const off = agentPrompt({ system: 's', tools: [], turns, thinking: false });
    expect(off.startsInThought).toBe(false);
    expect(joined(off.segments).endsWith('<tool_response|>')).toBe(true);
  });

  it('after an empty thought for structured output', () => {
    const prompt = joined(structuredPrompt(' Sys ', ' {"a":1} '));
    expect(prompt).toBe(
      '<bos><|turn>system\nSys<turn|>\n<|turn>user\n{"a":1}<turn|>\n<|turn>model\n<|channel>thought\n<channel|>',
    );
  });

  it('refuses tool results without the call before them', () => {
    expect(() =>
      agentPrompt({
        system: 's',
        tools: [],
        turns: [{ role: 'tool', results: [] }],
        thinking: false,
      }),
    ).toThrow(/tool results/);
  });
});

describe('declarations', () => {
  it('read a tool’s zod schema as the template expects', () => {
    const declaration = toolDeclaration({
      name: 'read',
      description: 'Read.',
      input: z.object({
        session: z.string().describe('The key.'),
        speaker: z.string().nullable().optional(),
        page: z.number().int().positive().optional(),
      }),
      run: () => Promise.resolve({ content: '', activity: '' }),
    });
    expect(declaration.parameters).toEqual({
      type: 'object',
      properties: {
        session: { type: 'string', description: 'The key.' },
        speaker: { type: 'string', nullable: true },
        page: { type: 'integer', exclusiveMinimum: 0, maximum: Number.MAX_SAFE_INTEGER },
      },
      required: ['session'],
      additionalProperties: false,
    });
  });

  it('turn anyOf with null into nullable', () => {
    expect(
      declarationSchema({ anyOf: [{ type: 'string' }, { type: 'null' }], description: 'd' }),
    ).toEqual({
      type: 'string',
      description: 'd',
      nullable: true,
    });
  });

  it.each([
    [{ type: 'string', pattern: 'x' }, /pattern/],
    [{ type: 'string', format: 'date' }, /format/],
    [{ oneOf: [{ type: 'string' }] }, /oneOf/],
    [{ $ref: '#/x' }, /\$ref/],
    [{ anyOf: [{ type: 'string' }, { type: 'integer' }] }, /anyOf/],
    [{ type: ['string', 'integer'] }, /type list/],
    [{ description: 'no type' }, /no type/],
  ])('throw for %j', (schema, message) => {
    expect(() => declarationSchema(schema)).toThrow(message);
  });
});
