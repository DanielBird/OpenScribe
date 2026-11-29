// GBNF grammars for Gemma's replies (Phase 40, decisions 8 and 9), for llama.cpp's grammar sampler:
// - `jsonGrammar`: a reply that is JSON matching a schema (translation batches and summaries);
// - `toolCallGrammar`: a tool call in the template's own syntax, started lazily at the call's opening marker.
//
// Each covers exactly the JSON Schema the app sends (`grammar.spec.ts` runs every schema through it) and throws for
// anything else, so a new schema fails a spec rather than a colleague's request. The reply is still checked with zod.
import { declarationSchema, MARKERS, type JsonObject, type ToolDeclaration } from './format';

/** The trigger of the tool-call grammar: the call's opening marker, one special token. */
/** A literal, not `MARKERS.callStart`: a property read at import would keep format.ts in the web build. */
export const TOOL_CALL_TRIGGERS: readonly string[] = ['<|tool_call>'];

type Schema = Readonly<Record<string, unknown>>;

const isObject = (value: unknown): value is Schema =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

/** A GBNF string literal: `text` exactly, with `"`, `\` and control characters escaped. */
export function literal(text: string): string {
  let out = '"';
  for (const ch of text) {
    const code = ch.codePointAt(0) ?? 0;
    if (ch === '"' || ch === '\\') out += `\\${ch}`;
    else if (ch === '\n') out += '\\n';
    else if (ch === '\r') out += '\\r';
    else if (ch === '\t') out += '\\t';
    else if (code < 0x20 || code === 0x7f) out += `\\x${code.toString(16).padStart(2, '0')}`;
    else out += ch;
  }
  return `${out}"`;
}

/** A token terminal: the one special token with this text (llama.cpp tokenises it with special tokens on). */
const token = (text: string) => text;

/** The keys `jsonGrammar` reads; `description` is for the model only. */
const KNOWN: readonly string[] = [
  '$schema',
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

/** Rules by name, in the order they were made. */
class Rules {
  private readonly rules = new Map<string, string>();
  private count = 0;

  add(name: string, body: string): string {
    if (!this.rules.has(name)) this.rules.set(name, body);
    return name;
  }

  fresh(prefix: string): string {
    return `${prefix}-${this.count++}`;
  }

  toString(): string {
    return [...this.rules].map(([name, body]) => `${name} ::= ${body}`).join('\n') + '\n';
  }
}

/** How each syntax writes what differs between JSON and the template's call arguments. */
interface Syntax {
  /** A string value. */
  string(rules: Rules): string;
  /** One enum value. */
  enumValue(value: string): string;
  /** A property's key and the colon after it. */
  key(name: string): string;
  /** Between and around values (JSON allows some whitespace; calls none). */
  ws: string;
  /** The order of an object's properties: the schema's (JSON) or the template's sorted one (calls). */
  order(names: string[]): string[];
}

const JSON_SYNTAX: Syntax = {
  string: (rules) => {
    rules.add(
      'json-char',
      '[^"\\\\\\x7F\\x00-\\x1F] | "\\\\" (["\\\\/bfnrt] | "u" [0-9a-fA-F]{4})',
    );
    return rules.add('json-string', '"\\"" json-char* "\\""');
  },
  enumValue: (value) => literal(JSON.stringify(value)),
  key: (name) => `${literal(JSON.stringify(name))} ws ":" ws`,
  ws: ' ws ',
  order: (names) => names,
};

/** As `format.ts` sorts a call's arguments (Jinja's `dictsort`), so the model writes what its history shows. */
const sortKeys = (names: string[]) =>
  [...names].sort((a, b) => {
    const [x, y] = [a.toLowerCase(), b.toLowerCase()];
    return x < y ? -1 : x > y ? 1 : 0;
  });

const CALL_SYNTAX: Syntax = {
  // Between quote tokens. No `<`, so no special token (all start with `<`) can stand inside a string.
  string: (rules) => {
    rules.add('q', token(MARKERS.quote));
    return rules.add('call-string', 'q [^<]* q');
  },
  enumValue: (value) => `q ${literal(value)} q`,
  key: (name) => literal(`${name}:`),
  ws: ' ',
  order: sortKeys,
};

const INTEGER_DIGITS = '[1-9] [0-9]{0,15}';

function integerRule(rules: Rules, schema: Schema, path: string): string {
  const { exclusiveMinimum, maximum } = schema;
  // zod's `.int()` writes the safe integers' bounds; they bound nothing a reply would write.
  const minimum = schema.minimum === -Number.MAX_SAFE_INTEGER ? undefined : schema.minimum;
  if (maximum !== undefined && maximum !== Number.MAX_SAFE_INTEGER) {
    throw new Error(`grammar: ${path} has a maximum, which Gemma's grammars don't support`);
  }
  const positive =
    (exclusiveMinimum === 0 && minimum === undefined) ||
    (minimum === 1 && exclusiveMinimum === undefined);
  const natural = minimum === 0 && exclusiveMinimum === undefined;
  if (positive) return rules.add('positive-integer', INTEGER_DIGITS);
  if (natural) return rules.add('natural-integer', `"0" | ${INTEGER_DIGITS}`);
  if (minimum !== undefined || exclusiveMinimum !== undefined) {
    throw new Error(`grammar: ${path} has a lower bound other than 0 or 1`);
  }
  return rules.add('integer', `"-"? ("0" | ${INTEGER_DIGITS})`);
}

/**
 * An object's properties, each `key: value`, in `order`, with the required ones present. `first-k` is what may come
 * when nothing has been written yet from property k on; `after-k` what may follow once something has, each with
 * its comma.
 */
function objectRule(rules: Rules, schema: Schema, syntax: Syntax, path: string): string {
  const additional = schema.additionalProperties;
  if (additional !== undefined && additional !== false) {
    throw new Error(`grammar: ${path} allows additional properties`);
  }
  const properties = schema.properties ?? {};
  if (!isObject(properties)) throw new Error(`grammar: ${path}'s properties aren't an object`);
  const required = Array.isArray(schema.required) ? schema.required : [];
  for (const name of required) {
    if (typeof name !== 'string' || !(name in properties)) {
      throw new Error(`grammar: ${path} requires "${String(name)}", which it doesn't define`);
    }
  }
  const names = syntax.order(Object.keys(properties));
  const base = rules.fresh('obj');
  const pairs = names.map((name) => {
    const value = valueRule(rules, properties[name], syntax, `${path}.${name}`);
    return rules.add(`${base}-kv-${names.indexOf(name)}`, `${syntax.key(name)} ${value}`);
  });
  const isRequired = (i: number) => required.includes(names[i] as string);
  const comma = syntax === JSON_SYNTAX ? 'ws "," ws' : '","';

  // From the last property back, so each rule names only rules already made.
  let first = '';
  let after = '';
  for (let i = names.length - 1; i >= 0; i--) {
    const kv = pairs[i] as string;
    const nextAfter = after ? ` ${after}` : '';
    const afterBody = isRequired(i)
      ? `${comma} ${kv}${nextAfter}`
      : `(${comma} ${kv})?${nextAfter}`;
    const afterName = rules.add(`${base}-after-${i}`, afterBody);
    const firstBody = isRequired(i)
      ? `${kv}${nextAfter}`
      : first
        ? `${kv}${nextAfter} | ${first}`
        : `(${kv})?`;
    first = rules.add(`${base}-first-${i}`, firstBody);
    after = afterName;
  }
  const open = syntax === JSON_SYNTAX ? '"{" ws' : '"{"';
  const close = syntax === JSON_SYNTAX ? 'ws "}"' : '"}"';
  return rules.add(base, first ? `${open} ${first} ${close}` : `${open} ${close}`);
}

function valueRule(rules: Rules, raw: unknown, syntax: Syntax, path: string): string {
  if (!isObject(raw)) throw new Error(`grammar: ${path} isn't a schema`);
  for (const key of Object.keys(raw)) {
    if (!KNOWN.includes(key))
      throw new Error(`grammar: ${path} uses "${key}", which Gemma's grammars don't support`);
  }
  // The same normalising `format.ts` does for declarations: one nullable shape, or a throw.
  const schema = declarationSchema(raw, path);
  const nullable = schema.nullable === true;
  const plain = plainRule(rules, schema, syntax, path);
  return nullable ? rules.add(`${plain}-or-null`, `${plain} | "null"`) : plain;
}

function plainRule(rules: Rules, schema: JsonObject, syntax: Syntax, path: string): string {
  if (schema.enum !== undefined) {
    if (schema.type !== 'string' || !Array.isArray(schema.enum) || schema.enum.length === 0) {
      throw new Error(`grammar: ${path} has an enum that isn't of strings`);
    }
    const values = schema.enum.map((v) => {
      if (typeof v !== 'string')
        throw new Error(`grammar: ${path} has an enum that isn't of strings`);
      return syntax.enumValue(v);
    });
    return rules.add(rules.fresh('enum'), values.join(' | '));
  }
  switch (schema.type) {
    case 'string':
      return syntax.string(rules);
    case 'boolean':
      return rules.add('boolean', '"true" | "false"');
    case 'integer':
      return integerRule(rules, schema, path);
    case 'number':
      if (schema.minimum !== undefined || schema.exclusiveMinimum !== undefined) {
        throw new Error(`grammar: ${path} bounds a number, which Gemma's grammars don't support`);
      }
      return rules.add(
        'number',
        `"-"? ("0" | ${INTEGER_DIGITS}) ("." [0-9]{1,16})? ([eE] [-+]? [0-9]{1,3})?`,
      );
    case 'array': {
      const item = valueRule(rules, schema.items, syntax, `${path}[]`);
      const w = syntax === JSON_SYNTAX ? ' ws ' : ' ';
      return rules.add(`${item}-array`, `"["${w}(${item}${w}(","${w}${item}${w})*)? "]"`);
    }
    case 'object':
      return objectRule(rules, schema, syntax, path);
    default:
      throw new Error(`grammar: ${path} has type ${JSON.stringify(schema.type)}`);
  }
}

/** A reply that is JSON matching `schema`, from its first character (the prompt ends at an empty thought). */
export function jsonGrammar(schema: unknown): string {
  const rules = new Rules();
  // Bounded, as llama.cpp's own JSON grammar: a model that loops on whitespace can't fill the reply with it.
  rules.add('ws', '| " " | "\\n" [ \\t]{0,20}');
  const value = valueRule(rules, schema, JSON_SYNTAX, 'reply');
  rules.add('root', value);
  return rules.toString();
}

/**
 * One or more calls to the listed tools, each `<|tool_call>call:NAME{key:value,…}<tool_call|>` as the template writes
 * them, with each tool's input schema. Lazy: it holds the reply only from the trigger (`TOOL_CALL_TRIGGERS`) on.
 */
export function toolCallGrammar(tools: readonly ToolDeclaration[]): string {
  if (tools.length === 0) throw new Error('grammar: no tools to call');
  const rules = new Rules();
  const names = tools.map((tool, i) => {
    const args = objectRule(rules, tool.parameters, CALL_SYNTAX, tool.name);
    return rules.add(`tool-${i}`, `${literal(tool.name)} ${args}`);
  });
  rules.add(
    'call',
    `${token(MARKERS.callStart)} "call:" (${names.join(' | ')}) ${token(MARKERS.callEnd)}`,
  );
  rules.add('root', 'call+');
  return rules.toString();
}
