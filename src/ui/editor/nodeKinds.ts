// What each node of a summary's document is for (Phase 46 decisions 3 and 5). The schema says it with groups
// (summarySchema.ts), and the rest asks the node, never its name: a new node is put in its groups once, and the guard,
// the keys, paste and **Add quote** treat it as its groups say.
import type { Node as ProseMirrorNode } from '@tiptap/pm/model';

/**
 * The groups. A content expression takes a node's name before a group's, so no expression names a group, and no new
 * group has a node's name. `field` is also a detail's field, as it was before the groups.
 */
export const GROUP = {
  /** A text that is typed in: one of the summary's strings (fields.ts). */
  field: 'field',
  /** The summary's own nodes, not text: sections, entries, fields and quotes. Pasted or dropped, they become their text. */
  own: 'summaryNode',
  /** An entry the user can't remove: a research question, a respondent. The guard keeps them (acrossFields.ts). */
  fixed: 'fixedEntry',
  /**
   * What goes whole when all its text is selected and deleted, or when Backspace is pressed in it with nothing in it: a
   * theme, a detail row, a line for a quote.
   */
  removable: 'removable',
  /** An entry that holds quotes: a research question, a theme. */
  quoted: 'quotedEntry',
} as const;

const inGroup = (group: string) => (node: ProseMirrorNode) => node.type.isInGroup(group);

export const isField = inGroup(GROUP.field);
export const isOwn = inGroup(GROUP.own);
export const isFixed = inGroup(GROUP.fixed);
export const isRemovable = inGroup(GROUP.removable);
export const holdsQuotes = inGroup(GROUP.quoted);
