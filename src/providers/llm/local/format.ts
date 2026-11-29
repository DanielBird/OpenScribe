// Gemma's prompt as segments (Phase 40, decision 7): what the chat template inside the pinned file renders, written
// out here so no template engine runs in the app. `format.spec.ts` checks it against prompts the template itself
// rendered (`scripts/make-gemma-fixtures.mjs`, `fixtures/local-llm/golden/`).
//
// Only the template's own markers are `special`. Everything else, and above all transcript text, is tokenised with
// special tokens off, so a recording that contains `<|tool_call>` can't open a call or a thought.
import { z } from '../../../lib/zod';
import type { AgentTool } from '../types';
import type { LlmSegment } from './bridge';

/** The template's markers: each is one special token in the vocabulary. */
export const MARKERS = {
  bos: '<bos>',
  turnStart: '<|turn>',
  turnEnd: '<turn|>',
  think: '<|think|>',
  channelStart: '<|channel>',
  channelEnd: '<channel|>',
  toolStart: '<|tool>',
  toolEnd: '<tool|>',
  callStart: '<|tool_call>',
  callEnd: '<tool_call|>',
  responseStart: '<|tool_response>',
  responseEnd: '<tool_response|>',
  quote: '<|"|>',
} as const;

/** Whether `text` is one of the template's markers. */
export function isMarker(text: string): boolean {
  return (Object.values(MARKERS) as string[]).includes(text);
}

/** A JSON value, as a call's arguments and a declaration's schema hold them. */
export type JsonValue =
  null | boolean | number | string | JsonValue[] | { [key: string]: JsonValue };
export type JsonObject = { [key: string]: JsonValue };

export interface GemmaCall {
  name: string;
  args: JsonObject;
}

export interface GemmaResult {
  name: string;
  content: string;
  isError: boolean;
}

/** One turn of a conversation, as the provider keeps it. A model turn's calls are answered by the tool turn after it. */
export type GemmaTurn =
  | { role: 'user'; text: string }
  | { role: 'model'; thought: string | null; text: string; calls: readonly GemmaCall[] }
  | { role: 'tool'; results: readonly GemmaResult[] };

/** A tool as the template declares it: `parameters` is JSON Schema as `toolDeclaration` prepares it. */
export interface ToolDeclaration {
  name: string;
  description: string;
  parameters: JsonObject;
}

/** Collects segments, joining neighbouring text so it tokenises as llama.cpp's own rendering would. */
class Prompt {
  readonly segments: LlmSegment[] = [];

  special(text: string): this {
    this.segments.push({ text, special: true });
    return this;
  }

  text(text: string): this {
    if (text === '') return this;
    const last = this.segments.at(-1);
    if (last && !last.special) last.text += text;
    else this.segments.push({ text });
    return this;
  }

  quoted(text: string): this {
    return this.special(MARKERS.quote).text(text).special(MARKERS.quote);
  }
}

const isObject = (value: unknown): value is JsonObject =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

/** Jinja's `dictsort`: by key, ignoring case. */
function sortedEntries<V>(obj: Readonly<Record<string, V>>): [string, V][] {
  return Object.entries(obj).sort(([a], [b]) => {
    const [x, y] = [a.toLowerCase(), b.toLowerCase()];
    return x < y ? -1 : x > y ? 1 : 0;
  });
}

/** Jinja's truthiness, for the template's `{% if value %}`. */
function truthy(value: unknown): boolean {
  if (value === undefined || value === null || value === false || value === 0 || value === '')
    return false;
  if (Array.isArray(value)) return value.length > 0;
  if (isObject(value)) return Object.keys(value).length > 0;
  return true;
}

/** The template's `format_argument`: strings between quote tokens, keys sorted, and quoted only with `escapeKeys`. */
function formatArgument(p: Prompt, value: unknown, escapeKeys = true): void {
  if (value === null) p.text('null');
  else if (typeof value === 'string') p.quoted(value);
  else if (typeof value === 'boolean') p.text(value ? 'true' : 'false');
  else if (typeof value === 'number') {
    if (!Number.isFinite(value)) throw new Error('format: a number must be finite');
    p.text(String(value));
  } else if (isObject(value)) {
    p.text('{');
    sortedEntries(value).forEach(([key, v], i) => {
      if (i > 0) p.text(',');
      if (escapeKeys) p.quoted(key);
      else p.text(key);
      p.text(':');
      formatArgument(p, v, escapeKeys);
    });
    p.text('}');
  } else if (Array.isArray(value)) {
    p.text('[');
    value.forEach((item, i) => {
      if (i > 0) p.text(',');
      formatArgument(p, item, escapeKeys);
    });
    p.text(']');
  } else {
    throw new Error(`format: can't write a ${typeof value} argument`);
  }
}

const upper = (value: unknown) => (typeof value === 'string' ? value.toUpperCase() : '');

function formatRequired(p: Prompt, required: unknown): void {
  p.text('required:[');
  (Array.isArray(required) ? required : []).forEach((item, i) => {
    if (i > 0) p.text(',');
    p.quoted(String(item));
  });
  p.text(']');
}

/** The template's `format_parameters`, for the properties of a declaration's object. */
function formatParameters(p: Prompt, properties: JsonObject): void {
  sortedEntries(properties).forEach(([key, value], index) => {
    if (!isObject(value)) throw new Error(`format: property ${key} isn't a schema`);
    if (index > 0) p.text(',');
    p.text(`${key}:{`);
    let comma = false;
    const next = () => {
      if (comma) p.text(',');
      comma = true;
    };
    if (truthy(value.description)) {
      p.text('description:').quoted(String(value.description));
      comma = true;
    }
    const type = upper(value.type);
    if (type === 'STRING') {
      if (truthy(value.enum)) {
        next();
        p.text('enum:');
        formatArgument(p, value.enum);
      }
    } else if (type === 'ARRAY') {
      const items = value.items;
      if (isObject(items) && truthy(items)) {
        next();
        p.text('items:{');
        let first = true;
        for (const [itemKey, itemValue] of sortedEntries(items)) {
          if (itemValue === null) continue;
          if (!first) p.text(',');
          first = false;
          if (itemKey === 'properties') {
            p.text('properties:{');
            if (isObject(itemValue)) formatParameters(p, itemValue);
            p.text('}');
          } else if (itemKey === 'required') {
            formatRequired(p, itemValue);
          } else if (itemKey === 'type') {
            p.text('type:');
            formatArgument(p, Array.isArray(itemValue) ? itemValue.map(upper) : upper(itemValue));
          } else {
            p.text(`${itemKey}:`);
            formatArgument(p, itemValue);
          }
        }
        p.text('}');
      }
    }
    if (truthy(value.nullable)) {
      next();
      p.text('nullable:true');
    }
    if (type === 'OBJECT') {
      // The template has a second branch for an object without `properties`; `toolDeclaration` never makes one.
      if (!isObject(value.properties)) throw new Error(`format: object ${key} has no properties`);
      next();
      p.text('properties:{');
      formatParameters(p, value.properties);
      p.text('}');
      if (truthy(value.required)) {
        next();
        formatRequired(p, value.required);
      }
    }
    next();
    p.text('type:').quoted(type).text('}');
  });
}

/** The template's `format_function_declaration`. */
function formatDeclaration(p: Prompt, tool: ToolDeclaration): void {
  p.text(`declaration:${tool.name}{description:`).quoted(tool.description);
  const params = tool.parameters;
  if (truthy(params)) {
    p.text(',parameters:{');
    if (truthy(params.properties) && isObject(params.properties)) {
      p.text('properties:{');
      formatParameters(p, params.properties);
      p.text('},');
    }
    if (truthy(params.required)) {
      formatRequired(p, params.required);
      p.text(',');
    }
    if (truthy(params.type)) p.text('type:').quoted(upper(params.type)).text('}');
  }
  p.text('}');
}

/** The template's `format_tool_response_block`: a result as `value:`, an error as the mapping `{ error }`. */
function formatResult(p: Prompt, result: GemmaResult): void {
  p.special(MARKERS.responseStart);
  if (result.isError) {
    p.text(`response:${result.name}{error:`);
    formatArgument(p, result.content, false);
  } else {
    p.text(`response:${result.name}{value:`);
    formatArgument(p, result.content, false);
  }
  p.text('}').special(MARKERS.responseEnd);
}

function formatCall(p: Prompt, call: GemmaCall): void {
  p.special(MARKERS.callStart).text(`call:${call.name}{`);
  sortedEntries(call.args).forEach(([key, value], i) => {
    if (i > 0) p.text(',');
    p.text(`${key}:`);
    formatArgument(p, value, false);
  });
  p.text('}').special(MARKERS.callEnd);
}

/** The system turn: `<|think|>` first when thinking is on, the instructions, then the tools. */
function formatSystem(
  p: Prompt,
  system: string,
  tools: readonly ToolDeclaration[],
  thinking: boolean,
): void {
  p.special(MARKERS.turnStart).text('system\n');
  if (thinking) p.special(MARKERS.think).text('\n');
  p.text(system.trim());
  for (const tool of tools) {
    p.special(MARKERS.toolStart);
    formatDeclaration(p, tool);
    p.special(MARKERS.toolEnd);
  }
  p.special(MARKERS.turnEnd).text('\n');
}

export interface AgentPrompt {
  segments: LlmSegment[];
  /** The prompt ends inside a thought (thinking on, after tool results): the reply starts with the thought's text. */
  startsInThought: boolean;
}

/**
 * A conversation, then the model's turn to reply. As the template does:
 * - a model turn's thought is kept only after the last user turn (the run in progress);
 * - a model turn shows its thought, its calls, their results, then its text;
 * - a model turn whose results are followed by the model's next reply stays one turn;
 * - with thinking off, the reply starts after an empty thought.
 */
export function agentPrompt(opts: {
  system: string;
  tools: readonly ToolDeclaration[];
  turns: readonly GemmaTurn[];
  thinking: boolean;
}): AgentPrompt {
  const { turns, thinking } = opts;
  const p = new Prompt().special(MARKERS.bos);
  formatSystem(p, opts.system, opts.tools, thinking);

  let lastUser = -1;
  turns.forEach((turn, i) => {
    if (turn.role === 'user') lastUser = i;
  });

  let previousRole: 'user' | 'model' | null = null;
  let previousType: 'call' | 'response' | null = null;
  turns.forEach((turn, i) => {
    if (turn.role === 'tool') {
      const before = turns[i - 1];
      if (!before || before.role !== 'model' || before.calls.length === 0) {
        throw new Error('format: tool results must follow a model turn with calls');
      }
      return;
    }
    previousType = null;
    if (turn.role === 'user') {
      p.special(MARKERS.turnStart).text('user\n').text(turn.text.trim());
      p.special(MARKERS.turnEnd).text('\n');
      previousRole = 'user';
      return;
    }

    if (previousRole !== 'model') p.special(MARKERS.turnStart).text('model\n');
    if (turn.thought && i > lastUser) {
      p.special(MARKERS.channelStart)
        .text(`thought\n${turn.thought}\n`)
        .special(MARKERS.channelEnd);
    }
    for (const call of turn.calls) formatCall(p, call);
    if (turn.calls.length > 0) previousType = 'call';

    const answered = turns[i + 1]?.role === 'tool' && turn.calls.length > 0;
    const results = answered ? (turns[i + 1] as Extract<GemmaTurn, { role: 'tool' }>).results : [];
    for (const result of results) formatResult(p, result);
    if (answered) previousType = 'response';

    const text = turn.text.trim();
    p.text(text);

    const nextRole = turns.slice(i + 1).find((t) => t.role !== 'tool')?.role ?? null;
    const continues = nextRole === 'model' && (turn.calls.length === 0 || answered);
    if (previousType === 'call' && !answered) p.special(MARKERS.responseStart);
    else if (continues) {
      // The turn goes on in the next model turn.
    } else if (!(answered && text === '' && nextRole === null)) {
      p.special(MARKERS.turnEnd).text('\n');
    }
    previousRole = 'model';
  });

  let startsInThought = false;
  if (previousType !== 'response' && previousType !== 'call') {
    p.special(MARKERS.turnStart).text('model\n');
    if (!thinking) p.special(MARKERS.channelStart).text('thought\n').special(MARKERS.channelEnd);
  } else if (previousType === 'response' && thinking) {
    p.special(MARKERS.channelStart).text('thought\n');
    startsInThought = true;
  }
  return { segments: p.segments, startsInThought };
}

/** A request for structured output: no thinking, so the reply (held by a grammar) starts at the JSON. */
export function structuredPrompt(system: string, input: string): LlmSegment[] {
  return agentPrompt({
    system,
    tools: [],
    turns: [{ role: 'user', text: input }],
    thinking: false,
  }).segments;
}

/** The JSON Schema keys a declaration (and `grammar.ts`) understands. */
const SCHEMA_KEYS: readonly string[] = [
  'type',
  'description',
  'properties',
  'required',
  'additionalProperties',
  'items',
  'enum',
  'minimum',
  'exclusiveMinimum',
  'maximum',
  'anyOf',
  'nullable',
];

/**
 * A schema as the template reads it: no `$schema`, and a nullable type (`type: ['string', 'null']`, or `anyOf` with
 * null) as `nullable: true`. Throws for a keyword `grammar.ts` couldn't hold either.
 */
export function declarationSchema(schema: unknown, path = 'input'): JsonObject {
  if (!isObject(schema)) throw new Error(`format: ${path} isn't a schema`);
  const out: JsonObject = {};
  for (const [key, value] of Object.entries(schema)) {
    if (key === '$schema') continue;
    if (!SCHEMA_KEYS.includes(key))
      throw new Error(`format: ${path} uses "${key}", which Gemma's tools don't support`);
    out[key] = value;
  }
  if (Array.isArray(out.anyOf)) {
    const options = out.anyOf;
    const other = options.filter((o) => !(isObject(o) && o.type === 'null'));
    if (options.length !== 2 || other.length !== 1) {
      throw new Error(`format: ${path} uses anyOf other than a nullable type`);
    }
    const { anyOf: _anyOf, ...rest } = out;
    return { ...declarationSchema(other[0], path), ...rest, nullable: true };
  }
  if (Array.isArray(out.type)) {
    const types = out.type.filter((t) => t !== 'null');
    if (types.length !== 1 || out.type.length !== 2) {
      throw new Error(`format: ${path} has a type list other than a nullable type`);
    }
    out.type = types[0] ?? null;
    out.nullable = true;
  }
  if (typeof out.type !== 'string') throw new Error(`format: ${path} has no type`);
  if (isObject(out.properties)) {
    out.properties = Object.fromEntries(
      Object.entries(out.properties).map(([k, v]) => [k, declarationSchema(v, `${path}.${k}`)]),
    );
  }
  if (out.items !== undefined) out.items = declarationSchema(out.items, `${path}[]`);
  return out;
}

/** A tool's declaration, from its zod input schema. */
export function toolDeclaration(tool: AgentTool): ToolDeclaration {
  const parameters = declarationSchema(z.toJSONSchema(tool.input), tool.name);
  if (parameters.type !== 'object') throw new Error(`format: ${tool.name}'s input isn't an object`);
  return { name: tool.name, description: tool.description, parameters };
}
