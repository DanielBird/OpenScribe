// The fields of a summary's document (Phase 46 decision 3): the texts that are typed in, each one of the summary's
// strings, in the schema's group of them (nodeKinds.ts). Where the field around a position is, and where its text
// starts and ends, is said here once, for the guard (acrossFields.ts), the keys, paste, the formatting and the caret.
import type { Node as ProseMirrorNode, ResolvedPos } from '@tiptap/pm/model';
import { isField } from './nodeKinds';

/** A field, where it starts, and its depth. */
export interface Field {
  node: ProseMirrorNode;
  pos: number;
  depth: number;
}

/** The field around a position, or `null` when it isn't in one. */
export function fieldAt($pos: ResolvedPos): Field | null {
  for (let depth = $pos.depth; depth > 0; depth--) {
    const node = $pos.node(depth);
    if (isField(node)) return { node, pos: $pos.before(depth), depth };
  }
  return null;
}

/** The first and the last place for a caret in a field that starts at `pos`. */
export function textRange({ node, pos }: Pick<Field, 'node' | 'pos'>): [number, number] {
  let start = pos + 1;
  for (let n = node; !n.inlineContent; n = n.firstChild!) start++;
  let end = pos + node.nodeSize - 1;
  for (let n = node; !n.inlineContent; n = n.lastChild!) end--;
  return [start, end];
}
