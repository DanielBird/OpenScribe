// Hand edits to a session summary (Phase 39, DECISIONS.md D60). Each edit is a function from a summary to a new one,
// which returns the same object when nothing changes and keeps the identity of the entries it doesn't touch. Entries
// are copied with spread, so fields this build doesn't know are kept (D38). Turn ids, the research questions' wording
// and respondents' speaker ids are never changed here: they are the model's, checked when it wrote them.
import { finishLines, tidyLines, trimLines } from './richText';
import {
  NOT_DISCUSSED,
  type RespondentAttribute,
  type SessionSummary,
  type SummaryTheme,
} from './summary';

/** A piece of a summary's text, as find and replace (summaryReplace.ts) and the title (useTitleField) change it. */
export type SummaryBlock =
  | { kind: 'title' }
  | { kind: 'synopsis' }
  | { kind: 'respondent'; index: number }
  | { kind: 'field'; respondent: number; index: number }
  | { kind: 'value'; respondent: number; index: number }
  | { kind: 'finding'; index: number }
  | { kind: 'themeName'; index: number }
  | { kind: 'themeDescription'; index: number };

/**
 * Whether a theme name is one the project's other sessions already use (compared as `themeKey` does). A renamed or
 * added theme is new unless it is (A3).
 */
export type IsKnownTheme = (name: string) => boolean;

/** The blocks whose text can have paragraphs and lists (D75). The others are one line. */
const LINED: ReadonlySet<string> = new Set(['synopsis', 'overview', 'finding', 'themeDescription']);

export const keepsLines = (block: { kind: string }) => LINED.has(block.kind);

/** Text as a one-line block keeps it. Line breaks (from a paste or a drop) become spaces. */
export function cleanBlockText(text: string): string {
  return text.replace(/(?<!\s)\s*[\r\n]+\s*/g, ' ');
}

/** The overview's paragraphs, as they are edited: a list is part of the paragraph it follows. */
export function overviewParagraphs(overview: string): string[] {
  return overview
    .split(/\n\s*\n/)
    .map(trimLines)
    .filter(Boolean);
}

/** The overview made from its paragraphs: one string, paragraphs separated by a blank line. Empty ones are left out. */
export function setOverviewParagraphs(
  s: SessionSummary,
  paragraphs: readonly string[],
): SessionSummary {
  const overview = paragraphs.map(finishLines).filter(Boolean).join('\n\n');
  return overview === s.overview ? s : { ...s, overview };
}

function replaceAt<T>(list: readonly T[], index: number, item: T): T[] {
  const next = list.slice();
  next[index] = item;
  return next;
}

/** The text a block shows, or `null` if the summary has no such block. */
export function blockText(s: SessionSummary, block: SummaryBlock): string | null {
  switch (block.kind) {
    case 'title':
      return s.title;
    case 'synopsis':
      return s.synopsis;
    case 'respondent':
      return s.respondents[block.index]?.label ?? null;
    case 'field':
      return s.respondents[block.respondent]?.attributes[block.index]?.field ?? null;
    case 'value':
      return s.respondents[block.respondent]?.attributes[block.index]?.value ?? null;
    case 'finding':
      return s.researchQuestions[block.index]?.finding ?? null;
    case 'themeName':
      return s.themes[block.index]?.name ?? null;
    case 'themeDescription':
      return s.themes[block.index]?.description ?? null;
  }
}

function setAttribute(
  s: SessionSummary,
  respondent: number,
  index: number,
  patch: Partial<RespondentAttribute>,
): SessionSummary {
  const r = s.respondents[respondent];
  const a = r?.attributes[index];
  if (!r || !a) return s;
  const attributes = replaceAt(r.attributes, index, { ...a, ...patch });
  return { ...s, respondents: replaceAt(s.respondents, respondent, { ...r, attributes }) };
}

function setTheme(s: SessionSummary, index: number, patch: Partial<SummaryTheme>): SessionSummary {
  const t = s.themes[index];
  if (!t) return s;
  return { ...s, themes: replaceAt(s.themes, index, { ...t, ...patch }) };
}

/**
 * Sets a block's text, tidied (`tidyLines`, or one line: `cleanBlockText`) but not trimmed: that is done when the
 * block is left (`leaveBlock`). A theme that is renamed is new unless `isKnownTheme` knows its name.
 */
export function setBlockText(
  s: SessionSummary,
  block: SummaryBlock,
  text: string,
  isKnownTheme: IsKnownTheme,
): SessionSummary {
  const value = keepsLines(block) ? tidyLines(text) : cleanBlockText(text);
  if (blockText(s, block) === value || blockText(s, block) === null) return s;
  switch (block.kind) {
    case 'title':
      return { ...s, title: value };
    case 'synopsis':
      return { ...s, synopsis: value };
    case 'respondent': {
      const r = s.respondents[block.index];
      return r
        ? { ...s, respondents: replaceAt(s.respondents, block.index, { ...r, label: value }) }
        : s;
    }
    case 'field':
      return setAttribute(s, block.respondent, block.index, { field: value });
    case 'value':
      return setAttribute(s, block.respondent, block.index, { value });
    case 'finding': {
      const q = s.researchQuestions[block.index];
      return q
        ? {
            ...s,
            researchQuestions: replaceAt(s.researchQuestions, block.index, {
              ...q,
              finding: value,
            }),
          }
        : s;
    }
    case 'themeName':
      return setTheme(s, block.index, { name: value, isNew: !isKnownTheme(value) });
    case 'themeDescription':
      return setTheme(s, block.index, { description: value });
  }
}

/**
 * What a block's text becomes when it is left (decision 7): trimmed; an empty title gets back `textOnFocus` (the
 * sessions list needs a title); an empty finding becomes `NOT_DISCUSSED`; an empty theme name gets back
 * `textOnFocus` while the theme has a description. An empty synopsis, label or detail is allowed.
 */
export function leaveBlock(
  s: SessionSummary,
  block: SummaryBlock,
  textOnFocus: string,
  isKnownTheme: IsKnownTheme,
): SessionSummary {
  const text = blockText(s, block);
  if (text === null) return s;
  let next = keepsLines(block) ? finishLines(text) : text.trim();
  if (next === '') {
    if (block.kind === 'title') next = textOnFocus.trim();
    else if (block.kind === 'finding') next = NOT_DISCUSSED;
    else if (
      block.kind === 'themeName' &&
      (s.themes[block.index]?.description.trim() ?? '') !== ''
    ) {
      next = textOnFocus.trim();
    }
  }
  return setBlockText(s, block, next, isKnownTheme);
}

/** Whether a theme has nothing in it: no name, no description and no quotes. */
function isEmptyTheme(theme: SummaryTheme): boolean {
  return theme.name.trim() === '' && theme.description.trim() === '' && theme.quotes.length === 0;
}

/** Whether a detail row has nothing in it. */
function isEmptyAttribute(a: RespondentAttribute): boolean {
  return a.field.trim() === '' && a.value.trim() === '';
}

/**
 * The summary as editing leaves it (**Done**): every block trimmed, and the themes and detail rows with nothing in
 * them removed, so the file has no empty entries.
 */
export function tidySummary(s: SessionSummary): SessionSummary {
  const trim = (text: string) => text.trim();
  let next = s;
  if (s.title.trim() !== s.title || s.synopsis.trim() !== s.synopsis) {
    next = { ...next, title: trim(s.title), synopsis: trim(s.synopsis) };
  }
  const themes = next.themes.filter((t) => !isEmptyTheme(t));
  if (themes.length !== next.themes.length) next = { ...next, themes };
  if (next.respondents.some((r) => r.attributes.some(isEmptyAttribute))) {
    next = {
      ...next,
      respondents: next.respondents.map((r) =>
        r.attributes.some(isEmptyAttribute)
          ? { ...r, attributes: r.attributes.filter((a) => !isEmptyAttribute(a)) }
          : r,
      ),
    };
  }
  return next;
}
