import { getSchema } from '@tiptap/core';
import { describe, expect, it } from 'vitest';
import { GROUP, holdsQuotes, isField, isFixed, isOwn, isRemovable } from './nodeKinds';
import { summaryNodes } from './summarySchema';

const schema = getSchema(summaryNodes);

/** The nodes for which `is` is true, by name. */
function named(is: (node: ReturnType<typeof schema.node>) => boolean): string[] {
  return Object.values(schema.nodes)
    .filter((type) => type.name !== 'text' && is(type.createAndFill()!))
    .map((type) => type.name)
    .sort();
}

describe('the kinds of node', () => {
  it('puts each of the summary’s nodes in its groups', () => {
    expect(named(isField)).toEqual(
      [
        'synopsis',
        'overview',
        'respondentName',
        'field',
        'value',
        'finding',
        'themeName',
        'themeDescription',
        'quoteDraft',
      ].sort(),
    );
    expect(named(isFixed)).toEqual(['question', 'respondent']);
    expect(named(isRemovable)).toEqual(['attribute', 'quoteDraft', 'theme']);
    expect(named(holdsQuotes)).toEqual(['question', 'theme']);
  });

  it('counts every node of the summary as its own, and none that text is made of', () => {
    for (const name of ['paragraph', 'heading', 'bulletList', 'orderedList', 'listItem']) {
      expect(named(isOwn)).not.toContain(name);
    }
    for (const name of ['respondents', 'questions', 'themes', 'quote', 'theme', 'synopsis']) {
      expect(named(isOwn)).toContain(name);
    }
    expect(isOwn(schema.text('words'))).toBe(false);
    expect(isOwn(schema.nodes.hardBreak!.create())).toBe(false);
  });

  it('has no group with the name of a node, which a content expression would take instead', () => {
    for (const group of Object.values(GROUP)) {
      if (group === GROUP.field) continue; // A detail's field is a node, but no content expression names the group.
      expect(schema.nodes[group]).toBeUndefined();
    }
  });
});
