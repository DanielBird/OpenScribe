// Test only: a small GBNF reader and matcher, so `grammar.spec.ts` can check what a grammar accepts without
// llama.cpp. It covers the subset `grammar.ts` writes: literals, character classes, rule names, groups, `|`, `?`, `*`,
// `+`, `{m,n}`, and token terminals (`<...>`), which match only a special token with that text, never characters.

type Node =
  | { t: 'lit'; text: string }
  | { t: 'class'; negate: boolean; ranges: [number, number][] }
  | { t: 'ref'; name: string }
  | { t: 'token'; text: string }
  | { t: 'seq'; items: Node[] }
  | { t: 'alt'; options: Node[] }
  | { t: 'rep'; node: Node; min: number; max: number };

/** What a reply is, for matching: characters, and special tokens, which are one unit each. */
export type Unit = { ch: string } | { token: string };

export function units(parts: readonly (string | { token: string })[]): Unit[] {
  return parts.flatMap((p): Unit[] => (typeof p === 'string' ? [...p].map((ch) => ({ ch })) : [p]));
}

class Parser {
  private i = 0;
  constructor(private readonly src: string) {}

  private peek(): string {
    return this.src[this.i] ?? '';
  }

  private space(newlines: boolean): void {
    while (this.i < this.src.length) {
      const c = this.peek();
      if (c === ' ' || c === '\t' || (newlines && (c === '\n' || c === '\r'))) this.i++;
      else if (c === '#') while (this.i < this.src.length && this.peek() !== '\n') this.i++;
      else break;
    }
  }

  private escape(): number {
    const c = this.src[this.i++];
    switch (c) {
      case 'n':
        return 10;
      case 'r':
        return 13;
      case 't':
        return 9;
      case 'x': {
        const hex = this.src.slice(this.i, this.i + 2);
        this.i += 2;
        return parseInt(hex, 16);
      }
      default:
        return (c ?? '').codePointAt(0) ?? 0;
    }
  }

  private char(): number {
    if (this.peek() === '\\') {
      this.i++;
      return this.escape();
    }
    const cp = this.src.codePointAt(this.i) ?? 0;
    this.i += cp > 0xffff ? 2 : 1;
    return cp;
  }

  rules(): Map<string, Node> {
    const rules = new Map<string, Node>();
    this.space(true);
    while (this.i < this.src.length) {
      const name = /^[A-Za-z0-9-]+/.exec(this.src.slice(this.i))?.[0];
      if (!name) throw new Error(`gbnf: expected a rule name at ${this.i}`);
      this.i += name.length;
      this.space(false);
      if (this.src.slice(this.i, this.i + 3) !== '::=')
        throw new Error(`gbnf: expected ::= after ${name}`);
      this.i += 3;
      if (rules.has(name)) throw new Error(`gbnf: rule ${name} defined twice`);
      rules.set(name, this.alternatives(false));
      this.space(true);
    }
    return rules;
  }

  private alternatives(nested: boolean): Node {
    const options = [this.sequence(nested)];
    while (this.peek() === '|') {
      this.i++;
      options.push(this.sequence(nested));
    }
    return options.length === 1 ? (options[0] as Node) : { t: 'alt', options };
  }

  private sequence(nested: boolean): Node {
    const items: Node[] = [];
    for (;;) {
      this.space(nested);
      const c = this.peek();
      let node: Node;
      if (c === '"') {
        this.i++;
        let text = '';
        while (this.peek() !== '"') {
          if (this.i >= this.src.length) throw new Error('gbnf: unterminated literal');
          text += String.fromCodePoint(this.char());
        }
        this.i++;
        node = { t: 'lit', text };
      } else if (c === '[') {
        this.i++;
        const negate = this.peek() === '^';
        if (negate) this.i++;
        const ranges: [number, number][] = [];
        while (this.peek() !== ']') {
          const lo = this.char();
          let hi = lo;
          if (this.peek() === '-' && this.src[this.i + 1] !== ']') {
            this.i++;
            hi = this.char();
          }
          ranges.push([lo, hi]);
        }
        this.i++;
        node = { t: 'class', negate, ranges };
      } else if (c === '<') {
        const end = this.src.indexOf('>', this.i);
        node = { t: 'token', text: this.src.slice(this.i, end + 1) };
        this.i = end + 1;
      } else if (c === '(') {
        this.i++;
        node = this.alternatives(true);
        this.space(true);
        if (this.peek() !== ')') throw new Error(`gbnf: expected ) at ${this.i}`);
        this.i++;
      } else if (/[A-Za-z0-9-]/.test(c)) {
        const name = /^[A-Za-z0-9-]+/.exec(this.src.slice(this.i))?.[0] ?? '';
        // A name followed by ::= starts the next rule.
        const rest = this.src.slice(this.i + name.length).replace(/^[ \t]*/, '');
        if (rest.startsWith('::=')) break;
        this.i += name.length;
        node = { t: 'ref', name };
      } else {
        break;
      }
      node = this.repeat(node);
      items.push(node);
    }
    return items.length === 1 ? (items[0] as Node) : { t: 'seq', items };
  }

  private repeat(node: Node): Node {
    const c = this.peek();
    if (c === '?') return (this.i++, { t: 'rep', node, min: 0, max: 1 });
    if (c === '*') return (this.i++, { t: 'rep', node, min: 0, max: Infinity });
    if (c === '+') return (this.i++, { t: 'rep', node, min: 1, max: Infinity });
    if (c === '{') {
      const m = /^\{(\d+)(,(\d*))?\}/.exec(this.src.slice(this.i));
      if (!m) throw new Error(`gbnf: bad repetition at ${this.i}`);
      this.i += m[0].length;
      const min = Number(m[1]);
      const max = m[2] === undefined ? min : m[3] === '' ? Infinity : Number(m[3]);
      return { t: 'rep', node, min, max };
    }
    return node;
  }
}

/** Parses `grammar`, checking every rule it names is defined. */
export function parseGbnf(grammar: string): Map<string, Node> {
  const rules = new Parser(grammar).rules();
  const check = (node: Node): void => {
    if (node.t === 'ref' && !rules.has(node.name))
      throw new Error(`gbnf: undefined rule ${node.name}`);
    if (node.t === 'seq') node.items.forEach(check);
    if (node.t === 'alt') node.options.forEach(check);
    if (node.t === 'rep') check(node.node);
  };
  rules.forEach(check);
  if (!rules.has('root')) throw new Error('gbnf: no root rule');
  return rules;
}

/** Whether the whole of `input` matches the grammar's root. */
export function matches(grammar: string, input: readonly Unit[]): boolean {
  const rules = parseGbnf(grammar);
  const ends = (node: Node, at: number): Set<number> => {
    const out = new Set<number>();
    switch (node.t) {
      case 'lit': {
        const chars = [...node.text];
        for (let k = 0; k < chars.length; k++) {
          const u = input[at + k];
          if (!u || !('ch' in u) || u.ch !== chars[k]) return out;
        }
        out.add(at + chars.length);
        return out;
      }
      case 'class': {
        const u = input[at];
        if (!u || !('ch' in u)) return out;
        const cp = u.ch.codePointAt(0) ?? 0;
        const inside = node.ranges.some(([lo, hi]) => cp >= lo && cp <= hi);
        if (inside !== node.negate) out.add(at + 1);
        return out;
      }
      case 'token': {
        const u = input[at];
        if (u && 'token' in u && u.token === node.text) out.add(at + 1);
        return out;
      }
      case 'ref':
        return ends(rules.get(node.name) as Node, at);
      case 'seq': {
        let positions = new Set([at]);
        for (const item of node.items) {
          const next = new Set<number>();
          for (const p of positions) for (const e of ends(item, p)) next.add(e);
          positions = next;
          if (positions.size === 0) break;
        }
        return positions;
      }
      case 'alt':
        for (const option of node.options) for (const e of ends(option, at)) out.add(e);
        return out;
      case 'rep': {
        let positions = new Set([at]);
        if (node.min === 0) out.add(at);
        for (let n = 1; n <= node.max && positions.size > 0; n++) {
          const next = new Set<number>();
          for (const p of positions) for (const e of ends(node.node, p)) if (e !== p) next.add(e);
          positions = next;
          if (n >= node.min) for (const p of positions) out.add(p);
        }
        return out;
      }
    }
  };
  return ends(rules.get('root') as Node, 0).has(input.length);
}
