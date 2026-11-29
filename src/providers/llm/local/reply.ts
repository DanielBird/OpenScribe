// Reads Gemma's streamed reply (Phase 40, decisions 7 and 9): its answer, its thought and its tool calls. Only special
// tokens open a thought or a call. Marker text that came as ordinary tokens (a quote from a transcript) stays text, so
// a recording can't make a tool call. Thought text never reaches the answer.
import { MARKERS, type JsonObject, type JsonValue } from './format';

export interface ReplyToken {
  text: string;
  special: boolean;
}

export interface ReadCall {
  name: string;
  input: JsonObject;
}

export interface ReadReply {
  /** The answer, without thought or calls. */
  text: string;
  /** The thought, without its label, or null if there was none. */
  thought: string | null;
  calls: ReadCall[];
  /** Why a call couldn't be read, or null. */
  malformed: string | null;
  /** The reply ended inside a call (the reply cap). */
  unfinishedCall: boolean;
}

/** A call's body: characters, and the quote token that bounds a string. */
const QUOTE = { quote: true } as const;
type Item = string | typeof QUOTE;

class CallParser {
  private i = 0;
  constructor(private readonly items: readonly Item[]) {}

  private peek(): Item | undefined {
    return this.items[this.i];
  }

  private expect(text: string): void {
    for (const ch of text) {
      if (this.items[this.i] !== ch) throw new Error(`expected "${text}"`);
      this.i++;
    }
  }

  private word(pattern: RegExp): string {
    let out = '';
    for (;;) {
      const c = this.peek();
      if (typeof c !== 'string' || !pattern.test(c)) return out;
      out += c;
      this.i++;
    }
  }

  call(): ReadCall {
    this.expect('call:');
    const name = this.word(/[A-Za-z0-9_-]/);
    if (name === '') throw new Error('a call without a name');
    const input = this.object();
    if (this.i !== this.items.length) throw new Error('text after the arguments');
    return { name, input };
  }

  private object(): JsonObject {
    this.expect('{');
    const out: JsonObject = {};
    if (this.peek() === '}') {
      this.i++;
      return out;
    }
    for (;;) {
      const key = this.word(/[A-Za-z0-9_]/);
      if (key === '') throw new Error('an argument without a name');
      if (Object.hasOwn(out, key)) throw new Error(`the argument ${key} twice`);
      this.expect(':');
      out[key] = this.value();
      const next = this.peek();
      this.i++;
      if (next === '}') return out;
      if (next !== ',') throw new Error('expected , or }');
    }
  }

  private value(): JsonValue {
    const c = this.peek();
    if (c === QUOTE) {
      this.i++;
      let text = '';
      for (;;) {
        const ch = this.peek();
        if (ch === undefined) throw new Error('an unfinished string');
        this.i++;
        if (ch === QUOTE) return text;
        text += ch;
      }
    }
    if (c === '{') return this.object();
    if (c === '[') {
      this.i++;
      const out: JsonValue[] = [];
      if (this.peek() === ']') {
        this.i++;
        return out;
      }
      for (;;) {
        out.push(this.value());
        const next = this.peek();
        this.i++;
        if (next === ']') return out;
        if (next !== ',') throw new Error('expected , or ]');
      }
    }
    const word = this.word(/[A-Za-z0-9.+-]/);
    if (word === 'true') return true;
    if (word === 'false') return false;
    if (word === 'null') return null;
    if (/^-?\d+(\.\d+)?([eE][-+]?\d+)?$/.test(word)) return Number(word);
    throw new Error(word ? `an unreadable value "${word.slice(0, 20)}"` : 'a missing value');
  }
}

/** Parses one call's body (what came between the call markers). */
function parseCall(items: readonly Item[]): ReadCall {
  return new CallParser(items).call();
}

/**
 * Reads a reply token by token. `onText` gets the answer's text as it comes. With `startsInThought`, the prompt
 * opened the thought (thinking on, after tool results), so the reply starts with its text and has no label.
 */
export class ReplyReader {
  private state: 'text' | 'thought' | 'call';
  private text = '';
  private thoughts: string[] = [];
  private thought = '';
  private labelled = false;
  private items: Item[] = [];
  private callBroken: string | null = null;
  private readonly calls: ReadCall[] = [];
  private malformed: string | null = null;

  constructor(
    private readonly onText: (delta: string) => void,
    startsInThought = false,
  ) {
    this.state = startsInThought ? 'thought' : 'text';
  }

  push(token: ReplyToken): void {
    if (token.special) this.special(token.text);
    else if (this.state === 'text') {
      this.text += token.text;
      this.onText(token.text);
    } else if (this.state === 'thought') this.thought += token.text;
    else this.items.push(...token.text);
  }

  private special(marker: string): void {
    if (this.state === 'call') {
      if (marker === MARKERS.quote) this.items.push(QUOTE);
      else if (marker === MARKERS.callEnd) this.endCall();
      else this.callBroken ??= `the special token ${marker} inside a call`;
      return;
    }
    if (marker === MARKERS.callStart) {
      this.endThought();
      this.state = 'call';
      this.items = [];
      this.callBroken = null;
    } else if (marker === MARKERS.channelStart && this.state === 'text') {
      this.state = 'thought';
      this.labelled = true;
    } else if (marker === MARKERS.channelEnd && this.state === 'thought') {
      this.endThought();
      this.state = 'text';
    }
    // Any other special token (the end of a turn, a stray marker) is dropped: never streamed as text.
  }

  private endThought(): void {
    if (this.state !== 'thought') return;
    const text = this.labelled ? this.thought.replace(/^thought\n?/, '') : this.thought;
    if (text.trim() !== '') this.thoughts.push(text.trim());
    this.thought = '';
    this.labelled = false;
  }

  private endCall(): void {
    this.state = 'text';
    if (this.callBroken) {
      this.malformed ??= this.callBroken;
      return;
    }
    try {
      this.calls.push(parseCall(this.items));
    } catch (err) {
      this.malformed ??= `a call that couldn't be read: ${err instanceof Error ? err.message : String(err)}`;
    }
  }

  finish(): ReadReply {
    const unfinishedCall = this.state === 'call';
    this.endThought();
    return {
      text: this.text,
      thought: this.thoughts.length ? this.thoughts.join('\n\n') : null,
      calls: this.calls,
      malformed: this.malformed,
      unfinishedCall,
    };
  }
}
