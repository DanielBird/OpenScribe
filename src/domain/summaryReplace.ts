// Find and replace in a session summary (DECISIONS.md D74), with Phase 38's matching (`replace.ts`). It reaches the
// text **Edit** can change. Left out: a quote's words (the transcript's, D60), a research question's wording (the
// brief's), and `NOT_DISCUSSED`, which is the app's marker, not a finding.
import { findMatches, replaceInText, type TextMatch } from './replace';
import { tidyLines } from './richText';
import { NOT_DISCUSSED, type SessionSummary } from './summary';
import {
  cleanBlockText,
  keepsLines,
  overviewParagraphs,
  setBlockText,
  setOverviewParagraphs,
  type IsKnownTheme,
  type SummaryBlock,
} from './summaryEdit';

/** A piece of a summary's text, and where it is: "Overview", "Paragraph 2". The place holds no names. */
export interface SummaryText {
  id: string;
  text: string;
  label: string;
  detail: string;
}

type Piece = SummaryText & { block: SummaryBlock | { kind: 'overview'; index: number } };

/** The pieces in the order the summary shows them, each with the line breaks an edit keeps. */
function piecesOf(s: SessionSummary): Piece[] {
  const pieces: Piece[] = [];
  const add = (block: Piece['block'], text: string, label: string, detail = '') =>
    pieces.push({
      id: Object.values(block).join('-'),
      text: keepsLines(block) ? tidyLines(text) : cleanBlockText(text),
      label,
      detail,
      block,
    });

  add({ kind: 'title' }, s.title, 'Title');
  add({ kind: 'synopsis' }, s.synopsis, 'Synopsis');
  overviewParagraphs(s.overview).forEach((text, index) =>
    add({ kind: 'overview', index }, text, 'Overview', `Paragraph ${index + 1}`),
  );
  s.respondents.forEach((r, respondent) => {
    const label = `Respondent ${respondent + 1}`;
    add({ kind: 'respondent', index: respondent }, r.label, label);
    r.attributes.forEach((a, index) => {
      add({ kind: 'field', respondent, index }, a.field, label);
      add({ kind: 'value', respondent, index }, a.value, label);
    });
  });
  s.researchQuestions.forEach((q, index) => {
    if (q.finding !== NOT_DISCUSSED) {
      add({ kind: 'finding', index }, q.finding, `Research question ${index + 1}`);
    }
  });
  s.themes.forEach((t, index) => {
    add({ kind: 'themeName', index }, t.name, `Theme ${index + 1}`);
    add({ kind: 'themeDescription', index }, t.description, `Theme ${index + 1}`);
  });
  return pieces;
}

/** The texts find and replace searches, in the order the summary shows them. */
export function summaryTexts(s: SessionSummary): SummaryText[] {
  return piecesOf(s).map(({ id, text, label, detail }) => ({ id, text, label, detail }));
}

/**
 * The summary with `matches` (of `find`, in `summaryTexts`) replaced, and how many were: one that no longer points at
 * `find` is skipped, and one that already reads as the replacement counts. Returns `s` itself when nothing changes.
 */
export function replaceInSummary(
  s: SessionSummary,
  matches: readonly TextMatch[],
  replacement: string,
  find: string,
  isKnownTheme: IsKnownTheme,
): { summary: SessionSummary; replaced: number } {
  const paragraphs = overviewParagraphs(s.overview);
  let summary = s;
  let replaced = 0;
  for (const { id, text, block } of piecesOf(s)) {
    const wanted = matches.filter((m) => m.textId === id);
    if (wanted.length === 0) continue;
    const keep = findMatches([{ textId: id, text }], find).filter((now) =>
      wanted.some((w) => w.start === now.start && w.end === now.end),
    );
    replaced += keep.length;
    const next = replaceInText(text, keep, replacement);
    if (next === text) continue;
    if (block.kind === 'overview') {
      paragraphs[block.index] = next;
      summary = setOverviewParagraphs(summary, paragraphs);
    } else {
      summary = setBlockText(summary, block, next, isKnownTheme);
    }
  }
  return { summary, replaced };
}
