import { describe, expect, it } from 'vitest';
import type { CorpusReader } from '../../../features/agent/corpus';
import { createAgentTools, createBudget } from '../../../features/agent/tools';
import { SummaryOutputSchema } from '../../../features/summary/schema';
import { TranslationBatchSchema } from '../../../features/translation/prompt';
import { z } from '../../../lib/zod';
import { matches, parseGbnf, units } from '../../../testing/gbnf';
import { MARKERS, toolDeclaration } from './format';
import { jsonGrammar, literal, toolCallGrammar, TOOL_CALL_TRIGGERS } from './grammar';

const json = (value: unknown) => units([JSON.stringify(value)]);
const Q = { token: MARKERS.quote };
const START = { token: MARKERS.callStart };
const END = { token: MARKERS.callEnd };

/** The app's tools, as the chat declares them. Their schemas don't touch the corpus. */
const TOOLS = createAgentTools({} as CorpusReader, createBudget()).map(toolDeclaration);

describe('jsonGrammar on the schemas the app sends', () => {
  it('holds a translation batch', () => {
    const grammar = jsonGrammar(z.toJSONSchema(TranslationBatchSchema));
    const reply = { translations: [{ id: 't1', text: 'Good day, "Anna".\nWelcome.' }] };
    expect(matches(grammar, json(reply))).toBe(true);
    expect(matches(grammar, units([JSON.stringify(reply, null, 2)]))).toBe(true);
    expect(matches(grammar, json({ translations: [] }))).toBe(true);
    expect(matches(grammar, json({ translations: [{ id: 't1' }] }))).toBe(false);
    expect(matches(grammar, json({ translations: [{ text: 'x', id: 't1' }] }))).toBe(false);
    expect(matches(grammar, json({ translations: [], extra: 1 }))).toBe(false);
    expect(matches(grammar, units(['{"translations":[{"id":"t1","text":"a\u0001"}]}']))).toBe(
      false,
    );
  });

  it('holds a session summary, nullable and boolean fields included', () => {
    const grammar = jsonGrammar(z.toJSONSchema(SummaryOutputSchema));
    const quote = { turnId: 't2', text: 'We cut the budget.' };
    const reply = {
      title: 'Budget',
      synopsis: 'About money.',
      overview: 'A long overview.',
      respondents: [
        { speakerId: 'speaker_0', label: 'Anna', attributes: [] },
        {
          speakerId: null,
          label: 'Her boss',
          attributes: [{ field: 'Role', value: 'Boss', turnIds: ['t3'] }],
        },
      ],
      researchQuestions: [
        { question: 'Why?', finding: 'Money.', turnIds: ['t2'], quotes: [quote] },
      ],
      themes: [{ name: 'Cost', description: 'Costs.', turnIds: ['t2'], isNew: true, quotes: [] }],
    };
    expect(SummaryOutputSchema.safeParse(reply).success).toBe(true);
    expect(matches(grammar, json(reply))).toBe(true);
    const wrong = { ...reply, themes: [{ ...reply.themes[0], isNew: 'yes' }] };
    expect(matches(grammar, json(wrong))).toBe(false);
  });

  it('places commas around optional properties left out', () => {
    const grammar = jsonGrammar(
      z.toJSONSchema(
        z.object({ a: z.string().optional(), b: z.string(), c: z.string().optional() }),
      ),
    );
    for (const ok of [
      { b: 'x' },
      { a: 'x', b: 'y' },
      { b: 'x', c: 'y' },
      { a: '1', b: '2', c: '3' },
    ]) {
      expect(matches(grammar, json(ok)), JSON.stringify(ok)).toBe(true);
    }
    expect(matches(grammar, units(['{,"b":"x"}']))).toBe(false);
    expect(matches(grammar, units(['{"b":"x",}']))).toBe(false);
    expect(matches(grammar, json({ a: 'x' }))).toBe(false);
    const allOptional = jsonGrammar(
      z.toJSONSchema(z.object({ a: z.boolean().optional(), b: z.number().optional() })),
    );
    for (const ok of [{}, { a: true }, { b: -1.5e3 }, { a: false, b: 0 }]) {
      expect(matches(allOptional, json(ok)), JSON.stringify(ok)).toBe(true);
    }
  });

  it('bounds integers as zod does', () => {
    const grammar = jsonGrammar(
      z.toJSONSchema(
        z.object({
          p: z.number().int().positive(),
          n: z.number().int().nonnegative(),
          i: z.number().int(),
        }),
      ),
    );
    expect(matches(grammar, json({ p: 1, n: 0, i: -3 }))).toBe(true);
    expect(matches(grammar, json({ p: 0, n: 0, i: 0 }))).toBe(false);
    expect(matches(grammar, json({ p: 1, n: -1, i: 0 }))).toBe(false);
    expect(matches(grammar, json({ p: 1.5, n: 0, i: 0 }))).toBe(false);
  });

  it('holds string enums and the empty object', () => {
    const grammar = jsonGrammar(
      z.toJSONSchema(z.object({ in: z.enum(['english', 'both']), o: z.object({}) })),
    );
    expect(matches(grammar, json({ in: 'both', o: {} }))).toBe(true);
    expect(matches(grammar, json({ in: 'french', o: {} }))).toBe(false);
  });

  it.each([
    ['a string pattern', z.object({ a: z.string().regex(/x/) })],
    ['a length bound', z.object({ a: z.string().min(2) })],
    ['a union', z.object({ a: z.union([z.string(), z.number()]) })],
    ['a record', z.object({ a: z.record(z.string(), z.string()) })],
    ['a bounded array', z.object({ a: z.array(z.string()).max(3) })],
    ['a literal', z.object({ a: z.literal('x') })],
    ['a lower bound other than 0 or 1', z.object({ a: z.number().int().min(5) })],
    ['a tuple', z.object({ a: z.tuple([z.string()]) })],
    ['open objects', z.looseObject({ a: z.string() })],
  ])('throws for %s', (_name, schema) => {
    expect(() => jsonGrammar(z.toJSONSchema(schema))).toThrow(/grammar|format/);
  });

  it('throws for a reused schema written as $ref', () => {
    const turn = z.object({ id: z.string() });
    expect(() =>
      jsonGrammar(z.toJSONSchema(z.object({ a: turn, b: turn }), { reused: 'ref' })),
    ).toThrow();
  });
});

describe('toolCallGrammar on the app’s tools', () => {
  const grammar = toolCallGrammar(TOOLS);

  it('parses as GBNF, with every rule defined', () => {
    expect(() => parseGbnf(grammar)).not.toThrow();
    expect(TOOL_CALL_TRIGGERS).toEqual([MARKERS.callStart]);
  });

  it('declares every tool the chat sends', () => {
    expect(TOOLS.map((t) => t.name)).toEqual([
      'search_transcripts',
      'get_summaries',
      'read_transcript',
      'list_themes',
    ]);
  });

  it('holds calls as the template writes them', () => {
    const call = (...parts: (string | { token: string })[]) => units([START, ...parts, END]);
    expect(matches(grammar, call('call:search_transcripts{query:', Q, 'budget', Q, '}'))).toBe(
      true,
    );
    expect(
      matches(
        grammar,
        call(
          'call:search_transcripts{in:',
          Q,
          'both',
          Q,
          ',page:2,query:',
          Q,
          'x y',
          Q,
          ',sessions:[',
          Q,
          's1',
          Q,
          ',',
          Q,
          's2',
          Q,
          ']}',
        ),
      ),
    ).toBe(true);
    expect(
      matches(
        grammar,
        call('call:read_transcript{after:0,original:true,session:', Q, 's3', Q, '}'),
      ),
    ).toBe(true);
    expect(matches(grammar, call('call:list_themes{}'))).toBe(true);
    expect(matches(grammar, call('call:get_summaries{sessions:[]}'))).toBe(true);
    // Parallel calls.
    expect(
      matches(
        grammar,
        units([START, 'call:list_themes{}', END, START, 'call:get_summaries{sessions:[]}', END]),
      ),
    ).toBe(true);
  });

  it('refuses what isn’t a call to a listed tool', () => {
    const call = (...parts: (string | { token: string })[]) => units([START, ...parts, END]);
    expect(matches(grammar, call('call:write_file{}'))).toBe(false);
    // The required query, an unknown key, an out-of-order key, page 0, a quote written as text.
    expect(matches(grammar, call('call:search_transcripts{}'))).toBe(false);
    expect(matches(grammar, call('call:search_transcripts{query:', Q, 'x', Q, ',limit:3}'))).toBe(
      false,
    );
    expect(
      matches(
        grammar,
        call('call:search_transcripts{query:', Q, 'x', Q, ',in:', Q, 'both', Q, '}'),
      ),
    ).toBe(false);
    expect(matches(grammar, call('call:search_transcripts{page:0,query:', Q, 'x', Q, '}'))).toBe(
      false,
    );
    expect(matches(grammar, call('call:search_transcripts{query:<|"|>x<|"|>}'))).toBe(false);
    // No special token inside a string: they all start with `<`.
    expect(
      matches(
        grammar,
        call('call:search_transcripts{query:', Q, 'a', { token: '<turn|>' }, Q, '}'),
      ),
    ).toBe(false);
    expect(matches(grammar, units(['call:list_themes{}', END]))).toBe(false);
  });

  it('throws with no tools', () => {
    expect(() => toolCallGrammar([])).toThrow(/no tools/);
  });
});

/**
 * The grammars as files, so the opt-in cargo test `the_pages_grammars_parse_on_the_real_file` can check that
 * llama.cpp parses them with the real vocabulary. `UPDATE_GEMMA_GRAMMARS=1 npx vitest run grammar` rewrites them.
 */
describe('the committed grammars', () => {
  const current: Record<string, string> = {
    'translation.gbnf': jsonGrammar(z.toJSONSchema(TranslationBatchSchema)),
    'summary.gbnf': jsonGrammar(z.toJSONSchema(SummaryOutputSchema)),
    'tools.gbnf': toolCallGrammar(TOOLS),
  };

  it.each(Object.keys(current))('%s is what grammar.ts writes', async (name) => {
    const { existsSync, mkdirSync, readFileSync, writeFileSync } = await import('node:fs');
    const { join } = await import('node:path');
    const dir = join(process.cwd(), 'fixtures', 'local-llm', 'grammars');
    if (process.env.UPDATE_GEMMA_GRAMMARS === '1') {
      mkdirSync(dir, { recursive: true });
      writeFileSync(join(dir, name), current[name] ?? '');
      return;
    }
    const file = existsSync(join(dir, name)) ? readFileSync(join(dir, name), 'utf8') : undefined;
    expect(file, `${name}: run UPDATE_GEMMA_GRAMMARS=1 npx vitest run grammar`).toBe(current[name]);
  });
});

describe('literal', () => {
  it('escapes what GBNF would read', () => {
    expect(literal('a"b\\c\nd\x01')).toBe('"a\\"b\\\\c\\nd\\x01"');
    expect(matches(`root ::= ${literal('a"b\\c\nd\x01ü')}`, units(['a"b\\c\nd\x01ü']))).toBe(true);
  });
});
