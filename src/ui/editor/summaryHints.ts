// The hints in empty texts (Phase 46 decision 11). A hint is drawn by CSS from the `data-placeholder` attribute put on
// an empty line, so nothing changes under the caret and nothing is saved, except that an
// empty finding is saved as the words it shows (summaryDoc.ts).
import { Extension } from '@tiptap/core';
import type { Node as ProseMirrorNode, ResolvedPos } from '@tiptap/pm/model';
import { Plugin, PluginKey } from '@tiptap/pm/state';
import { Decoration, DecorationSet } from '@tiptap/pm/view';
import { NOT_DISCUSSED } from '../../domain/summary';
import { isField } from './nodeKinds';

/** Each field's hint. None where a heading or the question already says what goes there (D13). */
const HINTS: Readonly<Record<string, string>> = {
  synopsis: 'Synopsis',
  finding: NOT_DISCUSSED,
  respondentName: 'Name',
  field: 'Detail',
  value: 'Value',
  themeName: 'Theme',
  themeDescription: 'Description',
  quoteDraft: 'Quote',
};

/**
 * The hint for an empty line at `$pos`, or `''`. A line of one-line text is its field; a text with paragraphs shows its
 * hint only while it is one empty paragraph, not in each empty line or list item.
 */
export function hintAt(line: ProseMirrorNode, $pos: ResolvedPos): string {
  const field = isField(line) ? line : $pos.parent;
  if (!isField(field)) return '';
  if (field !== line && field.childCount > 1) return '';
  return HINTS[field.type.name] ?? '';
}

/** Puts the hints on the empty lines. Worked out from the state being drawn, never from the editor's older one. */
export const SummaryHints = Extension.create({
  name: 'summaryHints',

  addProseMirrorPlugins() {
    return [
      new Plugin({
        key: new PluginKey('summaryHints'),
        props: {
          decorations(state) {
            const hints: Decoration[] = [];
            state.doc.descendants((node, pos) => {
              if (!node.isTextblock) return true;
              const hint = node.content.size === 0 ? hintAt(node, state.doc.resolve(pos)) : '';
              if (hint) {
                hints.push(
                  Decoration.node(pos, pos + node.nodeSize, {
                    class: 'is-empty',
                    'data-placeholder': hint,
                  }),
                );
              }
              return false;
            });
            return DecorationSet.create(state.doc, hints);
          },
        },
      }),
    ];
  },
});
