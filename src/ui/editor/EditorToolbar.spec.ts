import { Editor } from '@tiptap/core';
import { UndoRedo } from '@tiptap/extensions';
import { TextSelection } from '@tiptap/pm/state';
import { flushPromises, mount, type VueWrapper } from '@vue/test-utils';
import { afterEach, describe, expect, it } from 'vitest';
import type { SessionSummary } from '../../domain/summary';
import EditorToolbar from './EditorToolbar.vue';
import { summaryToDoc } from './summaryDoc';
import { QuoteDrafts } from './quoteDrafts';
import { SummaryFormat } from './summaryFormat';
import { summaryNodes } from './summarySchema';

const SUMMARY: SessionSummary = {
  title: 'P07',
  synopsis: 'She charges her aids.',
  overview: 'First:\n- by bed',
  respondents: [{ speakerId: 'A', label: 'Anna', attributes: [] }],
  researchQuestions: [],
  themes: [
    {
      name: 'Charging',
      description: 'Overnight.',
      turnIds: [],
      isNew: false,
      quotes: [{ turnId: 't1', text: 'by the bed' }],
    },
  ],
};

const NAMES = ['Bold', 'Italic', 'Bulleted list', 'Numbered list', 'Undo', 'Redo', 'Add quote'];

let editor: Editor | undefined;
let wrapper: VueWrapper | undefined;
afterEach(() => {
  wrapper?.unmount();
  editor?.destroy();
  wrapper = editor = undefined;
  document.body.replaceChildren();
});

async function open() {
  const element = document.body.appendChild(document.createElement('div'));
  editor = new Editor({
    element,
    extensions: [...summaryNodes, UndoRedo, SummaryFormat, QuoteDrafts],
    content: summaryToDoc(SUMMARY),
  });
  wrapper = mount(EditorToolbar, { props: { editor }, attachTo: document.body });
  await flushPromises();
  return editor;
}

const button = (name: string) => wrapper!.get<HTMLButtonElement>(`button[aria-label="${name}"]`);
const pressed = () => NAMES.filter((name) => button(name).attributes('aria-pressed') === 'true');
const enabled = () =>
  NAMES.filter((name) => button(name).attributes('aria-disabled') === undefined);

/** The caret in the document, `offset` characters into the first `text`, or `text` selected. */
async function caretAt(text: string, offset?: number): Promise<void> {
  const { view } = editor!;
  let from = -1;
  view.state.doc.descendants((node, pos) => {
    const i = from < 0 && node.isText ? node.text!.indexOf(text) : -1;
    if (i >= 0) from = pos + i;
  });
  const selection =
    offset === undefined
      ? TextSelection.create(view.state.doc, from, from + text.length)
      : TextSelection.create(view.state.doc, from + offset);
  view.dispatch(view.state.tr.setSelection(selection));
  view.focus();
  await flushPromises();
}

describe('EditorToolbar', () => {
  it('is a toolbar of the formatting, then undo and redo, with their keys, then Add quote', async () => {
    await open();
    const bar = wrapper!.get('[role="toolbar"]');
    expect(bar.attributes('aria-label')).toBe('Formatting');
    expect(bar.findAll('button').map((b) => b.attributes('aria-label'))).toEqual(NAMES);
    expect(bar.findAll('.icon-tip').map((t) => t.text())).toEqual(NAMES);
    expect(button('Bold').attributes('aria-keyshortcuts')).toBe('Control+B');
    expect(button('Redo').attributes('aria-keyshortcuts')).toBe('Control+Y Control+Shift+Z');
    expect(button('Undo').attributes('aria-pressed')).toBeUndefined();
    expect(button('Add quote').attributes('aria-pressed')).toBeUndefined();
    expect(button('Add quote').attributes('aria-keyshortcuts')).toBeUndefined();
  });

  it('formats nothing until the caret is in the document, and nothing is to be undone', async () => {
    await open();
    expect(enabled()).toEqual([]);
    expect(pressed()).toEqual([]);
    await caretAt('charges', 2);
    expect(enabled()).toEqual(['Bold', 'Italic', 'Bulleted list', 'Numbered list']);
  });

  it('shows what the caret is in, and formats the selection', async () => {
    await open();
    await caretAt('by bed', 2);
    expect(pressed()).toEqual(['Bulleted list']);
    await caretAt('charges');
    await button('Bold').trigger('click');
    expect(editor!.state.doc.child(0).toString()).toBe(
      'synopsis(paragraph("She ", bold("charges"), " her aids."))',
    );
    await flushPromises();
    expect(pressed()).toEqual(['Bold']);
    expect(enabled()).toContain('Undo');
    expect(document.activeElement).toBe(editor!.view.dom);
  });

  it('undoes and redoes', async () => {
    await open();
    await caretAt('charges');
    await button('Italic').trigger('click');
    await button('Undo').trigger('click');
    await flushPromises();
    expect(editor!.state.doc.child(0).toString()).toBe(
      'synopsis(paragraph("She charges her aids."))',
    );
    expect(enabled()).toContain('Redo');
    expect(enabled()).not.toContain('Undo');
    await button('Redo').trigger('click');
    await flushPromises();
    expect(editor!.state.doc.child(0).toString()).toContain('italic("charges")');
  });

  it('disables the formatting in a one-line field and in another text, and does nothing when pressed then', async () => {
    await open();
    await caretAt('Anna', 2);
    expect(enabled()).toEqual([]);
    await caretAt('charges', 2);
    expect(enabled()).toHaveLength(4);

    // Another text, as the title is: the caret is there now.
    const title = document.body.appendChild(document.createElement('h2'));
    title.contentEditable = 'plaintext-only';
    title.focus();
    await flushPromises();
    expect(enabled()).toEqual([]);
    const before = editor!.state.doc;
    await button('Bold').trigger('click');
    expect(editor!.state.doc.eq(before)).toBe(true);

    // A button, or this bar, leaves it where it was.
    await caretAt('charges', 2);
    button('Italic').element.focus();
    await flushPromises();
    expect(enabled()).toHaveLength(4);
  });

  it('keeps the caret where it is when pressed with the mouse', async () => {
    await open();
    const event = new MouseEvent('mousedown', { bubbles: true, cancelable: true });
    button('Bold').element.dispatchEvent(event);
    expect(event.defaultPrevented).toBe(true);
  });

  it('is one tab stop, with the arrow keys, Home and End between the buttons', async () => {
    await open();
    const tabStops = () => NAMES.filter((name) => button(name).attributes('tabindex') === '0');
    expect(tabStops()).toEqual(['Bold']);
    button('Bold').element.focus();
    const key = async (k: string) => {
      await wrapper!.get('[role="toolbar"]').trigger('keydown', { key: k });
      return document.activeElement?.getAttribute('aria-label');
    };
    expect(await key('ArrowRight')).toBe('Italic');
    expect(tabStops()).toEqual(['Italic']);
    expect(await key('ArrowLeft')).toBe('Bold');
    expect(await key('ArrowLeft')).toBe('Add quote');
    expect(await key('ArrowRight')).toBe('Bold');
    expect(await key('End')).toBe('Add quote');
    expect(await key('Home')).toBe('Bold');
    expect(tabStops()).toEqual(['Bold']);
  });

  it('adds a quote to the theme the caret is in, and not elsewhere, at 3 quotes or with a line open', async () => {
    await open();
    await caretAt('charges', 2);
    expect(enabled()).not.toContain('Add quote');
    await caretAt('Overnight', 2);
    expect(enabled()).toContain('Add quote');
    await button('Add quote').trigger('click');
    await flushPromises();
    const theme = editor!.state.doc.child(4).child(0);
    expect(theme.lastChild!.type.name).toBe('quoteDraft');
    expect(editor!.state.selection.$head.parent.type.name).toBe('quoteDraft');
    expect(document.activeElement).toBe(editor!.view.dom);
    expect(enabled()).not.toContain('Add quote');
    // Opening the line isn't something to undo.
    expect(enabled()).not.toContain('Undo');
  });
});
