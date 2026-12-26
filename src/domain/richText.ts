// Text a model wrote, as blocks the app shows: the project chat's answers (PROJECTS.md §5.5) and a session's summary
// (DECISIONS.md D75). A small Markdown subset: paragraphs, headings, lists (nested by indentation), bold and italic, and
// a line break: two spaces and a newline. Any other single newline is a space. `formatText` writes the blocks back.
// Everything else stays plain text. Nothing here ever becomes HTML, because the CSP allows inline script.
//
// Models also write a list on one line ("We need: - Cost - Time"). It is broken out where it can't be a sentence with
// dashes in it: after a colon, or on a line that starts with •.
//
// The text can come from a file in a shared folder, so no pattern here may take much longer than the text is long
// (security audit SEC-2): `(?<!\s)\s+` tries a run of spaces once, not again from each space in it.

/** A line break is `\n` in the text. */
export type Inline = { kind: 'text' | 'bold' | 'italic' | 'boldItalic'; text: string };

export interface ListItem {
  inlines: Inline[];
  /** The lists inside the item. */
  lists: ListBlock[];
}

export interface ListBlock {
  kind: 'list';
  ordered: boolean;
  /** A numbered list's first number: a list goes on after a quote or a paragraph. 1 for bullets. */
  start: number;
  items: ListItem[];
}

export type TextBlock =
  | { kind: 'paragraph'; inlines: Inline[] }
  | { kind: 'heading'; /** 1 to 6. */ level: number; inlines: Inline[] }
  | ListBlock;

// --- inline -------------------------------------------------------------------------------------------------

interface InlineRule {
  kind: Exclude<Inline['kind'], 'text'>;
  /** The markers with the text between them, from where they open. */
  pattern: RegExp;
  /** Where they can close. */
  end: RegExp;
}

/** In the order they are tried. Bold italic is first, and never across a `**`: "***a** b" isn't bold italic. */
const INLINE_RULES: readonly InlineRule[] = [
  {
    kind: 'boldItalic',
    pattern: /\*\*\*(?=[^\s*])((?:(?!\*\*)[\s\S])+?)(?<=[^\s*])\*\*\*/y,
    end: /(?<=[^\s*])\*\*\*/g,
  },
  // Two of three asterisks can close it, so the ends found can overlap.
  { kind: 'bold', pattern: /\*\*(?=\S)([\s\S]+?)(?<=\S)\*\*/y, end: /(?<=\S)(?=\*\*)/g },
  { kind: 'italic', pattern: /\*(?=[^\s*])([\s\S]+?)(?<=[^\s*])\*/y, end: /(?<=[^\s*])\*/g },
  {
    kind: 'italic',
    pattern: /(?<![\p{L}\p{N}_])_(?=\S)([\s\S]+?)(?<=\S)_(?![\p{L}\p{N}_])/uy,
    end: /(?<=\S)_(?![\p{L}\p{N}_])/gu,
  },
];

function pushInline(inlines: Inline[], kind: Inline['kind'], text: string): void {
  if (!text) return;
  const last = inlines[inlines.length - 1];
  if (last && last.kind === kind) last.text += text;
  else inlines.push({ kind, text });
}

/** Where the pattern (with the flag `g`) last matches, or -1. */
function lastMatch(text: string, pattern: RegExp): number {
  let last = -1;
  for (const match of text.matchAll(pattern)) last = match.index;
  return last;
}

/** `**bold**`, `*italic*`, `_italic_` and `***bold italic***`; any other character, `<` included, is text. */
export function parseInlines(text: string): Inline[] {
  const inlines: Inline[] = [];
  // A marker with no end after it isn't tried: each one would be looked for to the end of the text.
  const rules = INLINE_RULES.map((rule) => ({ ...rule, lastEnd: lastMatch(text, rule.end) }));
  const markers = /[*_]/g;
  let at = 0;
  for (let marker = markers.exec(text); marker; marker = markers.exec(text)) {
    const { index } = marker;
    for (const { kind, pattern, lastEnd } of rules) {
      if (lastEnd <= index) continue;
      pattern.lastIndex = index;
      const match = pattern.exec(text);
      if (!match) continue;
      pushInline(inlines, 'text', text.slice(at, index));
      pushInline(inlines, kind, match[1] ?? '');
      at = index + match[0].length;
      markers.lastIndex = at;
      break;
    }
  }
  pushInline(inlines, 'text', text.slice(at));
  return inlines;
}

// --- lines --------------------------------------------------------------------------------------------------

const LINE_BREAK = /\r\n?|\n/;
/** Two spaces or more at the end of a line keep the newline after it. A blank line has none. */
const HARD_BREAK = /\S {2,}$/;
/** A heading's marks, and its words with any closing marks (`headingWords`). */
const HEADING = /^(#{1,6})\s+(.*)$/s;
/** A bullet's indentation and text. A bullet with nothing after it is an empty item. */
const BULLET = /^(\s*)(?:[-*+–](?:\s+|$)|[•◦▪‣]\s*)(.*)$/s;
/** A numbered item's indentation, number and text. "71." alone on a line is the end of a sentence. */
const NUMBERED = /^(\s*)(\d{1,3})[.)]\s+(.*)$/s;
const EMPTY_ITEM = /^\s*(?:[-*+–•◦▪‣]|\d{1,3}[.)])\s*$/;

/** A heading's words, without the marks that close it: "Cost" for "Cost ##". */
function headingWords(text: string): string {
  const words = text.trimEnd();
  let end = words.length;
  while (words[end - 1] === '#') end--;
  return words.slice(0, end).trimEnd();
}

const isItem = (line: string) => BULLET.test(line) || NUMBERED.test(line);

/** Whether the text starts with a list item. */
const startsWithItem = (text: string) => isItem(text.split(LINE_BREAK, 1)[0] ?? '');

/** Trimmed, but a list item at the start keeps its indentation, which says what list it is in. */
export function trimLines(text: string): string {
  const lines = text.replace(/^(?:[^\S\n]*\r?\n)+/, '').trimEnd();
  return startsWithItem(lines) ? lines : lines.trimStart();
}

/** A colon, with the end of bold or italic after it, then a list's first marker. */
const RUN_ON = /:(?:\*{1,3}|_)?\s+(?=(?:[-*+–]\s|[•◦▪‣]|1[.)]\s)\s*\S)/;
const STARTS_WITH_DOT = /^\s*[•◦▪‣]/;
/** An item that starts with a capital, or with bold or a quotation mark before it. */
const CAPITAL = String.raw`[*_"'“‘(]*\p{Lu}`;

/** The items of a list written on one line, which starts at its first marker. */
function runOnItems(list: string): string[] {
  if (/^\d/.test(list)) {
    const items: string[] = [];
    let rest = list;
    for (let n = 2; ; n++) {
      const next = new RegExp(String.raw`(?<!\s)\s+(?=${n}[.)]\s+\S)`).exec(rest);
      if (!next) break;
      items.push(rest.slice(0, next.index));
      rest = rest.slice(next.index + next[0].length);
    }
    return [...items, rest];
  }
  const marker = list.charAt(0);
  if (STARTS_WITH_DOT.test(list)) {
    const texts = list.split(marker).map((t) => t.trim());
    return texts.filter(Boolean).map((t) => `${marker} ${t}`);
  }
  // A dash can be inside an item too ("- Cost - the main one"): when the first item starts with a capital, so do all.
  const first = list.slice(1).trimStart();
  const start = new RegExp(`^${CAPITAL}`, 'u').test(first) ? CAPITAL : String.raw`\S`;
  return list.split(new RegExp(String.raw`(?<!\s)\s+(?=[${marker}]\s+${start})`, 'u'));
}

/**
 * The most spaces kept at the start of a line. Each item of a list on one line gets the line's own, so without a limit
 * many spaces before many items would fill the memory (security audit SEC-2). No real list is this deep.
 */
const MAX_INDENT = 100;
const DEEP_INDENT = new RegExp(String.raw`^(\s{${MAX_INDENT}})\s+(?=\S)`);

/** A line with its list broken out, if it has one: the words before it, then one line per item. */
function breakOut(line: string): string[] {
  const intro = RUN_ON.exec(line);
  if (!intro && !STARTS_WITH_DOT.test(line)) return [line];
  const at = intro ? intro.index + intro[0].length : line.search(/\S/);
  const items = runOnItems(line.slice(at));
  // "1. Cost" or "- 5 degrees" alone after a colon is part of the sentence.
  if (items.length < 2 && (!intro || /^(?:\d|\S\s+\d)/.test(items[0] ?? ''))) return [line];
  const before = intro ? [line.slice(0, at).trimEnd()] : [];
  const inside = /^\s*/.exec(line)![0] + (intro && isItem(line) ? '  ' : '');
  const indent = inside.slice(0, MAX_INDENT);
  return [...before, ...items.map((item) => indent + item.trimEnd())];
}

interface Line {
  text: string;
  /** Whether the newline after it is a line break, if its paragraph or item goes on. */
  breaks: boolean;
}

const linesOf = (text: string): Line[] =>
  text.split(LINE_BREAK).flatMap((line) => {
    const pieces = breakOut(line.replace(DEEP_INDENT, '$1'));
    return pieces.map((piece, i) => ({
      text: piece,
      breaks: i === pieces.length - 1 && HARD_BREAK.test(line),
    }));
  });

/**
 * The text with only the newlines that mean something: around list items and headings, blank lines between
 * paragraphs, and line breaks (two spaces before the newline). The others become spaces, and a list written on one line
 * gets a line per item. Not trimmed, so it can be used while the text is typed. Doing it twice changes nothing.
 */
export function tidyLines(text: string): string {
  /** Joined once, at the end: a long text can have very many lines. */
  const out: string[] = [];
  /** The first blank line, which is the text when there is nothing else. */
  let onlyBlank = '';
  let blank = false;
  let before = 'none' as 'none' | 'text' | 'item' | 'heading';
  /** What joins a line to the one above it, in one paragraph or item. */
  let joint = ' ';
  for (const { text: line, breaks } of linesOf(text)) {
    if (line.trim() === '') {
      if (before === 'none') onlyBlank ||= line;
      else blank = true;
      continue;
    }
    const kind = HEADING.test(line) ? 'heading' : isItem(line) ? 'item' : 'text';
    // An indented line under an item is still the item's, after a blank line too.
    const inItem = kind === 'text' && before === 'item' && /^\s/.test(line);
    if (before === 'none') out.push(line);
    else if (!blank && (inItem || (kind === 'text' && before === 'text'))) {
      // After a line break, the indentation says that the line is still the item's.
      out.push(out.pop()!.trimEnd(), joint, inItem && joint !== ' ' ? line : line.trimStart());
    } else out.push(blank ? '\n\n' : '\n', line);
    before = inItem ? 'item' : kind;
    blank = false;
    // An empty item has no line to break: its text starts below.
    joint = breaks && !(kind === 'item' && EMPTY_ITEM.test(line)) ? '  \n' : ' ';
  }
  return out.length > 0 ? out.join('') : onlyBlank;
}

/** The text as it is saved when its editing ends: tidied, without empty items, and trimmed. */
export function finishLines(text: string): string {
  let inItem = false;
  const lines = tidyLines(text)
    .split('\n')
    .filter((line) => {
      const empty = inItem && EMPTY_ITEM.test(line);
      // An item's text can go on below a line break, indented.
      inItem = isItem(line) || (inItem && /^\s+\S/.test(line));
      return !empty;
    });
  return trimLines(lines.join('\n'));
}

// --- blocks -------------------------------------------------------------------------------------------------

interface DraftItem {
  text: string;
  lists: DraftList[];
}

interface DraftList {
  ordered: boolean;
  start: number;
  indent: number;
  items: DraftItem[];
}

/** Indented by this much more than the item above, an item is inside it. */
const NESTED = 2;
const TAB = '    ';

/** The list, without the items that have nothing in them. */
function listBlock(list: DraftList): ListBlock {
  return {
    kind: 'list',
    ordered: list.ordered,
    start: list.start,
    items: list.items.flatMap((item) => {
      const lists = item.lists.map(listBlock).filter((l) => l.items.length > 0);
      const text = item.text.trim();
      return text || lists.length > 0 ? [{ inlines: parseInlines(text), lists }] : [];
    }),
  };
}

/** The text as blocks. */
export function parseText(text: string): TextBlock[] {
  const blocks: (Exclude<TextBlock, ListBlock> | DraftList)[] = [];
  let paragraph = '';
  /** What joins a line to the one above it, in one paragraph or item. */
  let joint = ' ';
  /** The list being read, and the lists inside its last items that are still open, outermost first. */
  let open: DraftList[] = [];

  const endParagraph = () => {
    if (paragraph) blocks.push({ kind: 'paragraph', inlines: parseInlines(paragraph) });
    paragraph = '';
  };
  const lastItem = () => open.at(-1)?.items.at(-1);

  const addItem = (indent: number, number: number | null, itemText: string) => {
    while (open.length > 1 && indent < open.at(-2)!.indent + NESTED) open.pop();
    const ordered = number !== null;
    const list = open.at(-1);
    const nested = list !== undefined && indent >= list.indent + NESTED;
    if (!list || nested || list.ordered !== ordered) {
      // A list of the other kind, at the same depth, takes the place of the one above.
      if (list && !nested) open.pop();
      const next: DraftList = { ordered, start: number ?? 1, indent, items: [] };
      (lastItem()?.lists ?? blocks).push(next);
      open.push(next);
    }
    open.at(-1)!.items.push({ text: itemText, lists: [] });
  };

  for (const { text: raw, breaks } of linesOf(text)) {
    const line = raw.trimEnd();
    const before = joint;
    joint = breaks ? '\n' : ' ';
    if (line === '') {
      // A list goes on after a blank line.
      endParagraph();
      continue;
    }
    const heading = HEADING.exec(line);
    if (heading) {
      endParagraph();
      open = [];
      const [, marks = '', rest = ''] = heading;
      const words = headingWords(rest);
      if (words) {
        blocks.push({ kind: 'heading', level: marks.length, inlines: parseInlines(words) });
      }
      continue;
    }
    const bullet = BULLET.exec(line);
    const numbered = bullet ? null : NUMBERED.exec(line);
    const item = bullet ?? numbered;
    if (item) {
      endParagraph();
      const indent = (item[1] ?? '').replaceAll('\t', TAB).length;
      addItem(
        indent,
        numbered ? Number(numbered[2]) : null,
        (numbered ? numbered[3] : bullet?.[2]) ?? '',
      );
      continue;
    }
    const above = lastItem();
    if (above && /^\s/.test(line)) {
      // An indented line goes on with the last item.
      above.text += before + line.trim();
      continue;
    }
    open = [];
    paragraph += (paragraph && before) + line.trim();
  }
  endParagraph();

  return blocks
    .map((b) => ('kind' in b ? b : listBlock(b)))
    .filter((b) => b.kind !== 'list' || b.items.length > 0);
}

// --- blocks as text -----------------------------------------------------------------------------------------

const MARKERS: Record<Inline['kind'], string> = {
  text: '',
  bold: '**',
  italic: '*',
  boldItalic: '***',
};

/** The spaces at a text's edges, and the empty lines in it: markers can't be next to one, or go across the other. */
const GAPS = /((?<!\s)\s*\n\s*\n\s*|^\s+|(?<!\s)\s+$)/;

/** Inlines as text, with `lineBreak` for their line breaks, and `emptyLine` for two or more in a row. */
function formatInlines(
  inlines: readonly Inline[],
  lineBreak: string,
  emptyLine = lineBreak,
): string {
  const merged: Inline[] = [];
  for (const { kind, text } of inlines) pushInline(merged, kind, text);
  return merged
    .map(({ kind, text }) => {
      const marker = MARKERS[kind];
      // Every second part is a gap.
      const parts = marker ? text.split(GAPS) : [text];
      return parts.map((part, i) => (i % 2 || !part ? part : marker + part + marker)).join('');
    })
    .join('')
    .trim()
    .replace(/(?<!\s)\s*\n\s*/g, (gap) => (/\n\s*\n/.test(gap) ? emptyLine : lineBreak));
}

/** A list's lines. The lists in an item with no text of its own take its place: an empty item isn't saved. */
function formatList(list: ListBlock, indent: string): string[] {
  const inside = `${indent}  `;
  let number = list.start;
  return list.items.flatMap(({ inlines, lists }) => {
    const text = formatInlines(inlines, `  \n${inside}`);
    if (!text) return lists.flatMap((l) => formatList(l, indent));
    const marker = list.ordered ? `${number++}.` : '-';
    return [`${indent}${marker} ${text}`, ...lists.flatMap((l) => formatList(l, inside))];
  });
}

function formatBlock(block: TextBlock): string {
  if (block.kind === 'list') return formatList(block, '').join('\n');
  if (block.kind === 'paragraph') return formatInlines(block.inlines, '  \n', '\n\n');
  const text = formatInlines(block.inlines, ' ');
  return text && `${'#'.repeat(block.level)} ${text}`;
}

/**
 * The blocks as text. `parseText(formatText(b))` gives `b` back, except for text that looks like markup, which becomes
 * it ("We need: - Cost - Time"). What has no text is left out, an empty line in a paragraph starts a new one, and two
 * lists of a kind in a row become one.
 */
export function formatText(blocks: readonly TextBlock[]): string {
  let out = '';
  let above: TextBlock['kind'] | null = null;
  for (const block of blocks) {
    const text = formatBlock(block);
    if (!text) continue;
    // A list is part of the paragraph it follows, as `overviewParagraphs` reads it.
    if (above) out += block.kind === 'list' && above !== 'list' ? '\n' : '\n\n';
    out += text;
    above = block.kind;
  }
  return out;
}
