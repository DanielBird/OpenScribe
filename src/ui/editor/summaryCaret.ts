// Where the caret is in the summary's document (Phase 46 decisions 23 and 24). The field it is in is tinted (the CSS
// is in SummaryEditor.vue, and shows it only while the document has focus), and named when the caret enters another,
// since the document is one text box and its fields have no names of their own. A quote the arrow keys stopped on is
// named too. So is a quote taking the place of its line (**Add quote**), which happens as the caret leaves it.
import { Extension } from '@tiptap/core';
import type { Node as ProseMirrorNode, ResolvedPos } from '@tiptap/pm/model';
import {
  NodeSelection,
  Plugin,
  PluginKey,
  TextSelection,
  type EditorState,
  type Transaction,
} from '@tiptap/pm/state';
import { Decoration, DecorationSet } from '@tiptap/pm/view';
import type { ResearchQuestionFinding } from '../../domain/summary';
import { QUOTE_ADDED, type QuoteAdded } from './quoteDrafts';
import { fieldAt } from './summaryKeys';

/** How many words of a question or a quote a name has. */
const NAME_WORDS = 6;

function firstWords(text: string): string {
  const words = text.trim().split(/\s+/);
  return words.slice(0, NAME_WORDS).join(' ') + (words.length > NAME_WORDS ? '…' : '');
}

/** The field the caret is in, or the quote that is selected: where it starts, and its name. */
export interface CaretPlace {
  pos: number;
  name: string;
  /** A field, tinted; not a quote, which has its own outline. */
  isField: boolean;
}

/** A respondent's name, or their place in the list when it has been emptied. */
function respondentName($pos: ResolvedPos, depth: number): string {
  const name = $pos.node(depth).firstChild?.textContent.trim() ?? '';
  return name || `respondent ${$pos.index(depth - 1) + 1}`;
}

/** The name of the field `node` at `depth` around `$pos`: as the blocks had it before this editor (D60). */
function fieldName(node: ProseMirrorNode, $pos: ResolvedPos, depth: number): string {
  const entry = $pos.node(depth - 1);
  const themeNumber = () => `theme ${$pos.index(depth - 2) + 1}`;
  switch (node.type.name) {
    case 'synopsis':
      return 'Synopsis';
    case 'overview':
      return 'Overview';
    case 'respondentName':
      return 'Respondent';
    case 'field':
      return `Detail of ${respondentName($pos, depth - 2)}`;
    case 'value': {
      const field = entry.firstChild?.textContent.trim() || 'Detail';
      return `${field} of ${respondentName($pos, depth - 2)}`;
    }
    case 'finding': {
      const question = (entry.attrs.entry as ResearchQuestionFinding | null)?.question ?? '';
      return `Finding: ${firstWords(question)}`;
    }
    case 'themeName':
      return `Name of ${themeNumber()}`;
    case 'themeDescription':
      return `Description of ${entry.firstChild?.textContent.trim() || themeNumber()}`;
    case 'quoteDraft':
      return 'New quote';
    default:
      return '';
  }
}

/**
 * Where the caret is: the field its head is in, or a selected quote. `null` elsewhere, as for Ctrl+A, whose ends are in
 * no field.
 */
export function caretPlace(state: EditorState): CaretPlace | null {
  const { selection } = state;
  if (selection instanceof NodeSelection) {
    const { node } = selection;
    if (node.type.name !== 'quote') return null;
    const words = (node.attrs.entry as { text?: string } | null)?.text ?? '';
    return { pos: selection.from, name: `Quote: ${firstWords(words)}`, isField: false };
  }
  if (!(selection instanceof TextSelection)) return null;
  const field = fieldAt(selection.$head);
  if (!field) return null;
  const name = fieldName(field.node, selection.$head, field.depth);
  return { pos: field.pos, name, isField: true };
}

/** Something to say, numbered in the order it came. */
interface Message {
  n: number;
  text: string;
  /** Said before the others that come with it: a quote added comes before the place the caret went to. */
  first: boolean;
}

/** As many messages as are kept: a few changes can come between two draws, never many. */
const KEPT = 8;

interface CaretState {
  /** Where the caret is now. */
  place: CaretPlace | null;
  /** The document has focus (Tiptap's `focus` and `blur` transactions). */
  focused: boolean;
  /** Where the last place named starts, as the document has changed since. */
  named: number | null;
  /** The last few things to say; the view says those it hasn't drawn yet. */
  messages: readonly Message[];
}

const key = new PluginKey<CaretState>('summaryCaret');

const lastN = (messages: readonly Message[]) => messages.at(-1)?.n ?? 0;

/** What a transaction gives to say: a quote added, and the place the caret entered. */
function apply(tr: Transaction, before: CaretState, state: EditorState): CaretState {
  const focused =
    tr.getMeta('focus') !== undefined
      ? true
      : tr.getMeta('blur') !== undefined
        ? false
        : before.focused;
  const place = caretPlace(state);
  let named = before.named;
  if (named !== null && tr.docChanged) {
    const mapped = tr.mapping.mapResult(named);
    named = mapped.deleted ? null : mapped.pos;
  }

  const added: Omit<Message, 'n'>[] = [];
  const quote = tr.getMeta(QUOTE_ADDED) as QuoteAdded | undefined;
  if (quote) {
    const text = quote.found ? 'Quote added' : 'Quote added. Not found in the transcript';
    added.push({ text, first: true });
  }
  // Only while the document has focus: a caret placed from elsewhere is named once it is there. Not where a quote taking
  // its line's place puts it: the user didn't move it there, and as the document loses focus it goes on to the next field.
  if (focused && !quote && place && place.pos !== named) {
    if (place.name) added.push({ text: place.name, first: false });
    named = place.pos;
  }
  let { messages } = before;
  if (added.length > 0) {
    const n = lastN(messages);
    messages = [...messages, ...added.map((m, i) => ({ ...m, n: n + i + 1 }))].slice(-KEPT);
  }
  return { place, focused, named, messages };
}

export interface SummaryCaretOptions {
  /** Says `text` through the page's live region. */
  onAnnounce: (text: string) => void;
}

/** Tints the field the caret is in, and names a place the caret enters. */
export const SummaryCaret = Extension.create<SummaryCaretOptions>({
  name: 'summaryCaret',

  addOptions: () => ({ onAnnounce: () => {} }),

  addProseMirrorPlugins() {
    const { onAnnounce } = this.options;
    return [
      new Plugin<CaretState>({
        key,
        state: {
          init: (_, state) => ({
            place: caretPlace(state),
            focused: false,
            named: null,
            messages: [],
          }),
          apply: (tr, before, _old, state) => apply(tr, before, state),
        },
        view: () => ({
          update(view, prevState) {
            const drawn = lastN(key.getState(prevState)!.messages);
            const fresh = key.getState(view.state)!.messages.filter((m) => m.n > drawn);
            if (fresh.length === 0) return;
            const ordered = [...fresh.filter((m) => m.first), ...fresh.filter((m) => !m.first)];
            onAnnounce(ordered.map((m) => m.text).join('. '));
          },
        }),
        props: {
          decorations(state) {
            const place = key.getState(state)?.place;
            if (!place?.isField) return null;
            const node = state.doc.nodeAt(place.pos)!;
            return DecorationSet.create(state.doc, [
              Decoration.node(place.pos, place.pos + node.nodeSize, { class: 'has-caret' }),
            ]);
          },
        },
      }),
    ];
  },
});
