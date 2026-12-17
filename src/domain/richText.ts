// Text a model wrote, as blocks the app shows: the project chat's answers (PROJECTS.md §5.5) and a session's summary
// (DECISIONS.md D75). A small Markdown subset: paragraphs, headings, lists (nested by indentation), bold and italic.
// Everything else stays plain text. Nothing here ever becomes HTML, because the CSP allows inline script.
//
// Models also write a list on one line ("We need: - Cost - Time"). It is broken out where it can't be a sentence with
// dashes in it: after a colon, or on a line that starts with •.

export type Inline = { kind: 'text' | 'bold' | 'italic'; text: string };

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
  { kind: 'paragraph'; inlines: Inline[] } | { kind: 'heading'; inlines: Inline[] } | ListBlock;

// --- inline -------------------------------------------------------------------------------------------------

const INLINE =
  /\*\*(?=\S)([\s\S]+?)(?<=\S)\*\*|\*(?=[^\s*])([\s\S]+?)(?<=[^\s*])\*|(?<![\p{L}\p{N}_])_(?=\S)([\s\S]+?)(?<=\S)_(?![\p{L}\p{N}_])/gu;

function pushInline(inlines: Inline[], kind: Inline['kind'], text: string): void {
  if (!text) return;
  const last = inlines[inlines.length - 1];
  if (last && last.kind === kind) last.text += text;
  else inlines.push({ kind, text });
}

/** `**bold**`, `*italic*` and `_italic_`; any other character, `<` included, is text. */
export function parseInlines(text: string): Inline[] {
  const inlines: Inline[] = [];
  let at = 0;
  for (const match of text.matchAll(INLINE)) {
    pushInline(inlines, 'text', text.slice(at, match.index));
    if (match[1] !== undefined) pushInline(inlines, 'bold', match[1]);
    else pushInline(inlines, 'italic', match[2] ?? match[3] ?? '');
    at = match.index + match[0].length;
  }
  pushInline(inlines, 'text', text.slice(at));
  return inlines;
}

// --- lines --------------------------------------------------------------------------------------------------

const LINE_BREAK = /\r\n?|\n/;
const HEADING = /^#{1,6}\s+(.*?)\s*#*\s*$/;
/** A bullet's indentation and text. A bullet with nothing after it is an empty item. */
const BULLET = /^(\s*)(?:[-*+–](?:\s+|$)|[•◦▪‣]\s*)(.*)$/;
/** A numbered item's indentation, number and text. "71." alone on a line is the end of a sentence. */
const NUMBERED = /^(\s*)(\d{1,3})[.)]\s+(.*)$/;
const EMPTY_ITEM = /^\s*(?:[-*+–•◦▪‣]|\d{1,3}[.)])\s*$/;

const isItem = (line: string) => BULLET.test(line) || NUMBERED.test(line);

/** Whether the text starts with a list item. */
export const startsWithItem = (text: string) => isItem(text.split(LINE_BREAK, 1)[0] ?? '');

/** Trimmed, but a list item at the start keeps its indentation, which says what list it is in. */
export function trimLines(text: string): string {
  const lines = text.replace(/^(?:[^\S\n]*\r?\n)+/, '').trimEnd();
  return startsWithItem(lines) ? lines : lines.trimStart();
}

/** A colon, with the end of bold or italic after it, then a list's first marker. */
const RUN_ON = /:(?:\*{1,2}|_)?\s+(?=(?:[-*+–]\s|[•◦▪‣]|1[.)]\s)\s*\S)/;
const STARTS_WITH_DOT = /^\s*[•◦▪‣]/;
/** An item that starts with a capital, or with bold or a quotation mark before it. */
const CAPITAL = String.raw`[*_"'“‘(]*\p{Lu}`;

/** The items of a list written on one line, which starts at its first marker. */
function runOnItems(list: string): string[] {
  if (/^\d/.test(list)) {
    const items: string[] = [];
    let rest = list;
    for (let n = 2; ; n++) {
      const next = new RegExp(String.raw`\s+(?=${n}[.)]\s+\S)`).exec(rest);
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
  return list.split(new RegExp(String.raw`\s+(?=[${marker}]\s+${start})`, 'u'));
}

/** A line with its list broken out, if it has one: the words before it, then one line per item. */
function breakOut(line: string): string[] {
  const intro = RUN_ON.exec(line);
  if (!intro && !STARTS_WITH_DOT.test(line)) return [line];
  const at = intro ? intro.index + intro[0].length : line.search(/\S/);
  const items = runOnItems(line.slice(at));
  // "1. Cost" or "- 5 degrees" alone after a colon is part of the sentence.
  if (items.length < 2 && (!intro || /^(?:\d|\S\s+\d)/.test(items[0] ?? ''))) return [line];
  const before = intro ? [line.slice(0, at).trimEnd()] : [];
  const indent = /^\s*/.exec(line)![0] + (intro && isItem(line) ? '  ' : '');
  return [...before, ...items.map((item) => indent + item.trimEnd())];
}

const linesOf = (text: string) => text.split(LINE_BREAK).flatMap(breakOut);

/**
 * The text with only the line breaks that mean something: around list items and headings, and blank lines between
 * paragraphs. The others become spaces, and a list written on one line gets a line per item. Not trimmed, so it can be
 * used while the text is typed. Doing it twice changes nothing.
 */
export function tidyLines(text: string): string {
  let out = '';
  let blank = false;
  let before = 'none' as 'none' | 'text' | 'item' | 'heading';
  for (const line of linesOf(text)) {
    if (line.trim() === '') {
      if (before === 'none') out ||= line;
      else blank = true;
      continue;
    }
    const kind = HEADING.test(line) ? 'heading' : isItem(line) ? 'item' : 'text';
    // An indented line under an item is still the item's, after a blank line too.
    const inItem = kind === 'text' && before === 'item' && /^\s/.test(line);
    if (before === 'none') out = line;
    else if (!blank && (inItem || (kind === 'text' && before === 'text')))
      out = `${out.trimEnd()} ${line.trimStart()}`;
    else out += (blank ? '\n\n' : '\n') + line;
    before = inItem ? 'item' : kind;
    blank = false;
  }
  return out;
}

/** The text as it is saved when its editing ends: tidied, without empty items, and trimmed. */
export function finishLines(text: string): string {
  const lines = tidyLines(text).split('\n');
  return trimLines(
    lines
      .filter((line, i) => i === 0 || !EMPTY_ITEM.test(line) || !isItem(lines[i - 1] ?? ''))
      .join('\n'),
  );
}

/**
 * Enter in a list's item: the text with a new item after the caret (`at`), and the caret in it. `null` when the caret
 * isn't in an item's text, or the item is empty.
 */
export function continueList(text: string, at: number): { text: string; at: number } | null {
  const lineStart = text.lastIndexOf('\n', at - 1) + 1;
  const lineEnd = text.indexOf('\n', at);
  const line = text.slice(lineStart, lineEnd === -1 ? text.length : lineEnd);
  const marker = /^(\s*)([-*+–•◦▪‣]|(\d{1,3})([.)]))\s+/.exec(line);
  if (!marker || EMPTY_ITEM.test(line) || at < lineStart + marker[0].length) return null;
  const [, indent = '', bullet = '', number, end = ''] = marker;
  const next = `\n${indent}${number === undefined ? bullet : `${Number(number) + 1}${end}`} `;
  const above = text.slice(0, at).trimEnd();
  return {
    text: above + next + text.slice(at).replace(/^[^\S\n]+/, ''),
    at: above.length + next.length,
  };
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
  let paragraph: string[] = [];
  /** The list being read, and the lists inside its last items that are still open, outermost first. */
  let open: DraftList[] = [];

  const endParagraph = () => {
    const joined = paragraph.join(' ').trim();
    if (joined) blocks.push({ kind: 'paragraph', inlines: parseInlines(joined) });
    paragraph = [];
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

  for (const raw of linesOf(text)) {
    const line = raw.trimEnd();
    if (line === '') {
      // A list goes on after a blank line.
      endParagraph();
      continue;
    }
    const heading = HEADING.exec(line);
    if (heading) {
      endParagraph();
      open = [];
      if (heading[1]) blocks.push({ kind: 'heading', inlines: parseInlines(heading[1]) });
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
      above.text += ` ${line.trim()}`;
      continue;
    }
    open = [];
    paragraph.push(line.trim());
  }
  endParagraph();

  return blocks
    .map((b) => ('kind' in b ? b : listBlock(b)))
    .filter((b) => b.kind !== 'list' || b.items.length > 0);
}
