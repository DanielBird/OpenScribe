import { flushPromises, mount, type VueWrapper } from '@vue/test-utils';
import { defineComponent, h } from 'vue';
import { createPinia, setActivePinia } from 'pinia';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { SessionText } from '../../domain/corpus/sessionText';
import { NOT_DISCUSSED, type SessionSummaryFile } from '../../domain/summary';
import { ProviderError } from '../../providers/errors';
import { FolderError } from '../../storage/folder';
import { useNavStore } from '../../stores/nav';
import { usePipelineStore, type PipelineFailure } from '../../stores/pipeline';
import { useProjectStore, type FileSummaryStatus } from '../../stores/project';
import { useSettingsStore } from '../../stores/settings';
import { useSummaryEditStore } from '../../stores/summaryEdit';
import { useTranscriptStore } from '../../stores/transcript';
import { makeProjectFile, SAVED_MODEL } from '../../testing/projectSeed';
import { makeProjectSession, makeSessionText, openForTest } from '../../testing/projectSessions';
import { makeSummaryReply } from '../../testing/summary';
import { makeDoc } from '../../testing/transcriptDoc';
import { DEFAULT_GEMINI } from '../../testing/modelRoles';
import { useOpenTranscript } from '../composables/useOpenTranscript';
import ConfirmDialog from './ConfirmDialog.vue';
import QuoteCard from './QuoteCard.vue';
import ReplaceDialog from './ReplaceDialog.vue';
import SummaryEditor from '../editor/SummaryEditor.vue';
import { placeEditorCaret, selectEditorText, startNewUndo } from '../editor/testing';
import SessionSummary from './SessionSummary.vue';

vi.mock('../../storage/idb', () => ({
  saveLastTranscript: vi.fn(() => Promise.resolve(true)),
  loadLastTranscript: vi.fn(() => Promise.resolve(null)),
}));

/** A German session with an English translation: "Anna" says two things. */
function sessionText(): SessionText {
  return makeSessionText(7, {
    languageCode: 'deu',
    turns: [
      {
        id: 't1',
        speakerId: 'speaker_0',
        start: 3,
        text: 'Wie laden Sie sie?',
        en: 'How do you charge them?',
      },
      {
        id: 't2',
        speakerId: 'speaker_1',
        start: 2472,
        text: 'Ich lege sie abends neben das Bett.',
        en: 'I put them on the charger by the bed, every night.',
      },
      {
        id: 't3',
        speakerId: 'speaker_1',
        start: 2500,
        text: 'Meine Tochter hilft.',
        en: 'My daughter helps me with it.',
      },
    ],
  });
}

function summaryFile(
  text: SessionText,
  overrides: Partial<SessionSummaryFile> = {},
): SessionSummaryFile {
  const reply = makeSummaryReply(text, {
    title: 'P07 – home visit, Hamburg',
    synopsis: 'Anna charges her aids every night.',
    overview: 'First paragraph.\n\nSecond paragraph.',
    respondents: [
      {
        speakerId: 'speaker_1',
        label: 'Anna',
        attributes: [
          { field: 'Age', value: '71', turnIds: ['t2'] },
          { field: 'Country', value: 'Germany', turnIds: [] },
        ],
      },
    ],
    researchQuestions: [
      {
        question: 'How do people charge?',
        finding: 'By the bed.',
        turnIds: ['t2'],
        quotes: [{ turnId: 't2', text: 'i put them on the charger by the bed' }],
      },
      { question: 'Who helps?', finding: NOT_DISCUSSED, turnIds: [], quotes: [] },
    ],
    themes: [
      {
        name: 'charging routines',
        description: 'Part of bedtime.',
        turnIds: ['t2'],
        isNew: false,
        quotes: [{ turnId: 't3', text: 'My daughter helps me' }],
      },
    ],
  });
  return {
    kind: 'describe.summary',
    schemaVersion: 1,
    sessionId: text.sessionId,
    createdAt: '2026-10-15T10:00:00.000Z',
    model: SAVED_MODEL.id,
    transcriptHash: text.transcriptHash,
    briefHash: 'brief',
    droppedQuotes: 2,
    summary: reply,
    ...overrides,
  };
}

describe('SessionSummary', () => {
  let wrapper: VueWrapper | null = null;
  const writeText = vi.fn(async (_text: string) => undefined);

  beforeEach(() => {
    localStorage.clear();
    sessionStorage.clear();
    setActivePinia(createPinia());
    writeText.mockReset();
    writeText.mockResolvedValue(undefined);
    // With what the editor reads (Tiptap: the platform, for its keys).
    const { userAgent, platform } = navigator;
    vi.stubGlobal('navigator', { userAgent, platform, clipboard: { writeText } });
  });

  afterEach(() => {
    wrapper?.unmount();
    wrapper = null;
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  function show(
    options: {
      status?: FileSummaryStatus;
      summary?: boolean;
      text?: SessionText;
      copies?: string[];
    } = {},
  ) {
    const text = options.text ?? sessionText();
    const project = useProjectStore();
    if (!project.project) openForTest(project, makeProjectFile());
    const withSummary = options.summary ?? true;
    project.sessions = [
      makeProjectSession(
        text,
        options.copies ?? [],
        withSummary ? { file: summaryFile(text), status: options.status ?? 'ok' } : null,
      ),
    ];
    project.corpus = [text];
    // With the confirmation that ProjectView shows for every Open.
    const { openDialog } = useOpenTranscript();
    const host = defineComponent({
      setup: () => () => [
        h(SessionSummary, { sessionId: text.sessionId }),
        h(ConfirmDialog, openDialog.value),
      ],
    });
    wrapper = mount(host, { attachTo: document.body });
    return { project, text };
  }

  const button = (name: string) => wrapper!.findAll('button').find((b) => b.text() === name);

  it('takes focus when the session was picked in the list, and not otherwise', async () => {
    const list = document.createElement('ul');
    list.setAttribute('role', 'listbox');
    const option = document.createElement('li');
    option.tabIndex = 0;
    list.append(option);
    document.body.append(list);
    option.focus();
    show();
    await flushPromises();
    expect(document.activeElement).toBe(wrapper!.get('h2').element);
    list.remove();

    wrapper!.unmount();
    (document.activeElement as HTMLElement | null)?.blur();
    show();
    await flushPromises();
    expect(document.activeElement).not.toBe(wrapper!.get('h2').element);
  });

  it('takes focus when the session was picked in the chat, which the summary hides', async () => {
    const chat = document.createElement('section');
    const mention = document.createElement('button');
    chat.append(mention);
    document.body.append(chat);

    // A button elsewhere, e.g. Open summary, keeps focus.
    mention.focus();
    show();
    await flushPromises();
    expect(document.activeElement).toBe(mention);
    wrapper!.unmount();

    chat.className = 'chat-pane';
    mention.focus();
    show();
    // The browser takes focus from an element that is hidden.
    mention.blur();
    await flushPromises();
    expect(document.activeElement).toBe(wrapper!.get('h2').element);
    chat.remove();
  });

  it('takes focus when another session is picked in the list', async () => {
    const { project, text } = show();
    wrapper!.unmount();
    const other = makeSessionText(8);
    project.sessions = [...project.sessions, makeProjectSession(other)];
    project.corpus = [text, other];
    const list = document.createElement('ul');
    list.setAttribute('role', 'listbox');
    list.tabIndex = 0;
    document.body.append(list);
    wrapper = mount(SessionSummary, {
      props: { sessionId: text.sessionId },
      attachTo: document.body,
    });
    await flushPromises();
    list.focus();
    await wrapper.setProps({ sessionId: other.sessionId });
    await flushPromises();
    expect(document.activeElement).toBe(wrapper.get('h2').element);
    list.remove();
  });

  it('leaves a language that is not known out of the line under the name', async () => {
    show({ text: { ...sessionText(), languageCode: '' } });
    await flushPromises();
    expect(wrapper!.get('.meta').text()).toBe('7 Sept 2026 · 01:02:05 · Translated');

    wrapper!.unmount();
    const untranslated = sessionText();
    show({
      text: {
        ...untranslated,
        languageCode: '',
        turns: untranslated.turns.map((t) => ({ ...t, en: null })),
      },
    });
    await flushPromises();
    expect(wrapper!.get('.meta').text()).toBe('7 Sept 2026 · 01:02:05');
  });

  it('shows every section', async () => {
    show({ copies: ['P07--x.summary-LAPTOP.json'] });
    await flushPromises();
    const heading = wrapper!.get('h2');
    expect(heading.text()).toBe('P07 – home visit, Hamburg');
    expect(wrapper!.get('.meta').text()).toBe('7 Sept 2026 · 01:02:05 · German, translated');
    expect(wrapper!.get('.synopsis').text()).toBe('Anna charges her aids every night.');
    expect(wrapper!.findAll('h3').map((h) => h.text())).toEqual([
      'Overview',
      'Respondents',
      'Research questions',
      'Themes',
    ]);
    expect(
      wrapper!
        .findAll('.section')[0]!
        .findAll('p')
        .map((p) => p.text()),
    ).toEqual(['First paragraph.', 'Second paragraph.']);
    expect(wrapper!.get('h4').text()).toBe('Anna');
    expect(wrapper!.findAll('.attributes dt').map((d) => d.text())).toEqual(['Age', 'Country']);
    expect(wrapper!.find('.questions .muted').text()).toBe(NOT_DISCUSSED);
    expect(wrapper!.get('.themes dt').text()).toBe('charging routines');
    const details = wrapper!.get('details').text();
    expect(details).toContain(`Made with ${SAVED_MODEL.label} on 15 Oct 2026`);
    expect(details).toContain(
      "2 quotes couldn't be verified against the transcript and were left out.",
    );
    expect(details).toContain('P07--x.summary-LAPTOP.json');
    expect(wrapper!.get('details').find('button').text()).toBe('Regenerate');
    // Up to date: no status notice.
    expect(wrapper!.find('.status').exists()).toBe(false);
  });

  it('shows the lists in the model’s text as lists (D75)', () => {
    const list = 'We need to improve:\n- How we talk to customers\n- Our landing page';
    const { project, text } = show();
    const file = summaryFile(text);
    const { summary } = file;
    project.sessions = [
      makeProjectSession(text, [], {
        file: {
          ...file,
          summary: {
            ...summary,
            synopsis: list,
            overview: `First **paragraph**.\n\n${list}`,
            researchQuestions: [{ ...summary.researchQuestions[0]!, finding: list }],
            themes: [{ ...summary.themes[0]!, description: list.replaceAll('\n', ' ') }],
          },
        },
        status: 'ok',
      }),
    ];
    wrapper!.unmount();
    wrapper = mount(SessionSummary, { props: { sessionId: text.sessionId } });
    const items = (within: string) =>
      wrapper!.findAll(`${within} .formatted-text li`).map((li) => li.text());
    const expected = ['How we talk to customers', 'Our landing page'];
    expect(wrapper!.findAll('.synopsis li').map((li) => li.text())).toEqual(expected);
    expect(items('.section:first-of-type')).toEqual(expected);
    expect(wrapper!.get('.section strong').text()).toBe('paragraph');
    expect(items('.questions')).toEqual(expected);
    expect(items('.themes')).toEqual(expected);
  });

  it("shows each quote under its finding or theme, in the transcript's own words, with its citation", () => {
    show();
    const cards = wrapper!.findAllComponents(QuoteCard);
    expect(
      cards.map((c) => [c.element.closest('.questions li, .themes dd')?.tagName, c.props('text')]),
    ).toEqual([
      ['LI', 'I put them on the charger by the bed'],
      ['DD', 'My daughter helps me'],
    ]);
    expect(cards.map((c) => c.props('check'))).toEqual(['verified', 'verified']);
    expect(cards[0]!.props('text')).toBe('I put them on the charger by the bed');
    expect(cards[0]!.props('translatedFrom')).toBe('deu');
    expect(cards[0]!.props('citation')).toBe(
      '"I put them on the charger by the bed" — Anna, 00:41:12, P07 – home visit, Hamburg (translated from German)',
    );
    expect(cards.map((c) => c.props('at'))).toEqual([
      { sessionId: 'session-7', turnId: 't2' },
      { sessionId: 'session-7', turnId: 't3' },
    ]);
  });

  it("opens a quote's turn on Output, in English", async () => {
    show();
    const transcript = useTranscriptStore();
    const open = vi.spyOn(transcript, 'openFromProject').mockResolvedValue(undefined);
    const showTurn = vi.spyOn(transcript, 'showTurn');
    const goTo = vi.spyOn(useNavStore(), 'goTo').mockReturnValue(true);
    await wrapper!.find('button[aria-label^="Open in transcript: I put them"]').trigger('click');
    await flushPromises();
    expect(open).toHaveBeenCalledWith('session-7');
    expect(showTurn).toHaveBeenCalledWith('t2', true);
    expect(goTo).toHaveBeenCalledWith('output');
  });

  it.each([
    [DEFAULT_GEMINI.id, DEFAULT_GEMINI.label],
    // Retired models keep their names (D65).
    ['gemini-3.8-flash', 'Gemini 3.8 Flash'],
    ['gemini-4-argon', 'Gemini 4 Argon'],
  ])('names the Gemini model %s in the details', async (model, label) => {
    const { project, text } = show();
    project.sessions = [
      makeProjectSession(text, [], {
        file: { ...summaryFile(text), model, provider: 'gemini' },
        status: 'ok',
      }),
    ];
    await flushPromises();
    expect(wrapper!.get('details').text()).toContain(`Made with ${label} on 15 Oct 2026`);
  });

  it('marks a quote that no longer matches its turn', async () => {
    const text = sessionText();
    const edited = {
      ...text,
      turns: text.turns.map((t) => (t.id === 't3' ? { ...t, en: 'Nobody helps.' } : t)),
    };
    const project = useProjectStore();
    project.sessions = [
      makeProjectSession(edited, [], { file: summaryFile(text), status: 'stale' }),
    ];
    project.corpus = [edited];
    wrapper = mount(SessionSummary, { props: { sessionId: text.sessionId } });
    const cards = wrapper.findAllComponents(QuoteCard);
    expect(cards.map((c) => c.props('check'))).toEqual(['verified', 'not_found']);
    expect(cards[1]!.props('citation')).toBeNull();
    // Still in its turn, which can be read to see what changed.
    expect(cards[1]!.props('at')).toEqual({ sessionId: 'session-7', turnId: 't3' });
  });

  it('marks a saved quote whose left-out words could change it (D44)', () => {
    const text = sessionText();
    const file = summaryFile(text);
    const themes = file.summary.themes.map((t) => ({
      ...t,
      quotes: [{ turnId: 't2', text: 'I put … every night' }],
    }));
    const project = useProjectStore();
    project.sessions = [
      makeProjectSession(text, [], { file: { ...file, summary: { ...file.summary, themes } } }),
    ];
    project.corpus = [text];
    wrapper = mount(SessionSummary, { props: { sessionId: text.sessionId } });
    const cards = wrapper.findAllComponents(QuoteCard);
    expect(cards.map((c) => c.props('check'))).toEqual(['verified', 'unsafe_omission']);
    expect(cards[1]!.text()).toContain('Left-out words may change the meaning');
    expect(cards[1]!.props('citation')).toBeNull();
  });

  it('out of date: says so, with Regenerate', async () => {
    useSettingsStore().claudeKey = 'test-key';
    show({ status: 'stale' });
    const summarise = vi.spyOn(usePipelineStore(), 'summarise').mockResolvedValue(undefined);
    expect(wrapper!.get('.status').text()).toContain('Out of date');
    await wrapper!.get('.status button').trigger('click');
    expect(summarise).toHaveBeenCalledWith(['session-7']);
  });

  it('out of date: Dismiss hides the notice until the next edit, and Regenerate moves to the details', async () => {
    const { project, text } = show({ status: 'stale' });
    openForTest(project, makeProjectFile());
    await button('Dismiss')!.trigger('click');
    expect(wrapper!.find('.status').exists()).toBe(false);
    expect(document.activeElement).toBe(wrapper!.get('h2').element);
    expect(wrapper!.get('details').find('button').text()).toBe('Regenerate');

    project.sessions = [
      makeProjectSession({ ...text, transcriptHash: 'edited again' }, [], {
        file: summaryFile(text),
        status: 'stale',
      }),
    ];
    await flushPromises();
    expect(wrapper!.get('.status').text()).toContain('Out of date');
    expect(wrapper!.get('details').find('button').exists()).toBe(false);
  });

  it('no summary: offers Summarise', async () => {
    useSettingsStore().claudeKey = 'test-key';
    show({ summary: false });
    const summarise = vi.spyOn(usePipelineStore(), 'summarise').mockResolvedValue(undefined);
    expect(wrapper!.get('.status').text()).toContain('No summary yet.');
    expect(wrapper!.findAll('h3')).toHaveLength(0);
    await button('Summarise')!.trigger('click');
    expect(summarise).toHaveBeenCalledWith(['session-7']);
  });

  it("a summary that can't be read: says so, and doesn't offer Summarise", async () => {
    const { project } = show({ summary: false });
    project.sessions = [{ ...project.sessions[0]!, status: 'unreadable' }];
    await flushPromises();
    expect(wrapper!.get('.status').text()).toContain("couldn't read it");
    expect(wrapper!.get('.status').find('button').exists()).toBe(false);
  });

  it('failed: shows the error, with Try again', async () => {
    useSettingsStore().claudeKey = 'test-key';
    const pipeline = usePipelineStore();
    const failure: PipelineFailure = {
      sessionId: 'session-7',
      title: 'P07',
      kind: 'summarise',
      steps: ['summarise'],
      step: 'summarise',
      error: new ProviderError('server', 'Claude is busy. Try again.', {
        status: 500,
        detail: 'api_error: Internal server error',
      }),
      provider: 'claude',
      reconnect: false,
      partial: null,
      summaryBefore: null,
    };
    vi.spyOn(pipeline, 'statusOf').mockReturnValue('failed');
    vi.spyOn(pipeline, 'failureFor').mockReturnValue(failure);
    const summarise = vi.spyOn(pipeline, 'summarise').mockResolvedValue(undefined);
    show({ summary: false });
    expect(wrapper!.get('[role="alert"]').text()).toBe('Claude is busy. Try again.');
    expect(wrapper!.get('.status-failed details pre').text()).toContain(
      'server · HTTP 500\napi_error: Internal server error',
    );
    await button('Try again')!.trigger('click');
    expect(summarise).toHaveBeenCalledWith(['session-7']);
  });

  it('running: shows the progress, and Open transcript waits', () => {
    const pipeline = usePipelineStore();
    vi.spyOn(pipeline, 'statusOf').mockReturnValue('running');
    vi.spyOn(pipeline, 'jobFor').mockReturnValue({
      sessionId: 'session-7',
      title: 'P07',
      kind: 'summarise',
      steps: ['translate', 'summarise'],
      current: 'translate',
      progress: { batch: 3, totalBatches: 12 },
      gemma: null,
      status: 'running',
    });
    show({ status: 'stale' });
    expect(wrapper!.get('.status-line').text()).toBe('Translating, batch 3 of 12');
    expect(button('Open transcript')!.attributes('disabled')).toBeDefined();
  });

  it('asks for the Claude key before summarising without one', async () => {
    show({ summary: false });
    const summarise = vi.spyOn(usePipelineStore(), 'summarise').mockResolvedValue(undefined);
    await button('Summarise')!.trigger('click');
    await flushPromises();
    expect(summarise).not.toHaveBeenCalled();
    const dialog = wrapper!.findAll('dialog').find((d) => (d.element as HTMLDialogElement).open)!;
    expect(dialog.get('h2').text()).toBe('Summarise');
    await dialog.get('input').setValue('test-key');
    await dialog
      .findAll('button')
      .find((b) => b.text() === 'Summarise')!
      .trigger('click');
    expect(summarise).toHaveBeenCalledWith(['session-7']);
  });

  it('says it translates first when a turn changed since the translation (D39)', async () => {
    const text = sessionText();
    const stale = {
      ...text,
      turns: text.turns.map((t) => (t.id === 't3' ? { ...t, en: null } : t)),
    };
    show({ summary: false, text: stale });
    await button('Summarise')!.trigger('click');
    await flushPromises();
    const dialog = wrapper!.findAll('dialog').find((d) => (d.element as HTMLDialogElement).open)!;
    expect(dialog.text()).toContain('to translate and summarise');
  });

  describe('Open transcript', () => {
    it('opens it on Output, linked', async () => {
      show();
      const transcript = useTranscriptStore();
      const open = vi.spyOn(transcript, 'openFromProject').mockResolvedValue(undefined);
      const goTo = vi.spyOn(useNavStore(), 'goTo').mockReturnValue(true);
      await button('Open transcript')!.trigger('click');
      await flushPromises();
      expect(open).toHaveBeenCalledWith('session-7');
      expect(goTo).toHaveBeenCalledWith('output');
    });

    it('asks first when it would replace a transcript that is in no project', async () => {
      show();
      const transcript = useTranscriptStore();
      await transcript.setDoc(makeDoc({ id: 'unlinked' }));
      const open = vi.spyOn(transcript, 'openFromProject').mockResolvedValue(undefined);
      await button('Open transcript')!.trigger('click');
      await flushPromises();
      const dialog = wrapper!.findAll('dialog').find((d) => (d.element as HTMLDialogElement).open)!;
      expect(dialog.text()).toContain("It isn't in a project, and is saved only in this browser.");
      await dialog
        .findAll('button')
        .find((b) => b.text() === 'Cancel')!
        .trigger('click');
      await flushPromises();
      expect(open).not.toHaveBeenCalled();

      await button('Open transcript')!.trigger('click');
      await flushPromises();
      await wrapper!
        .findAll('dialog')
        .find((d) => (d.element as HTMLDialogElement).open)!
        .findAll('button')
        .find((b) => b.text() === 'Replace')!
        .trigger('click');
      await flushPromises();
      expect(open).toHaveBeenCalledWith('session-7');
    });

    it("says so when the file can't be read", async () => {
      show();
      vi.spyOn(useTranscriptStore(), 'openFromProject').mockRejectedValue(
        Object.assign(new Error('offline'), { userMessage: 'This file is only in OneDrive.' }),
      );
      await button('Open transcript')!.trigger('click');
      await flushPromises();
      expect(wrapper!.get('.head-actions [role="alert"]').text()).toBe(
        'This file is only in OneDrive.',
      );
    });
  });

  it('Summaries goes back (narrow windows)', async () => {
    show();
    await button('Summaries')!.trigger('click');
    expect(wrapper!.getComponent(SessionSummary).emitted('back')).toHaveLength(1);
  });

  describe('Edit (Phase 46)', () => {
    /** Shows the summary and turns Edit on, with saves to the folder resolved. */
    async function editing(options: Parameters<typeof show>[0] = {}) {
      const shown = show(options);
      vi.spyOn(shown.project, 'saveEditedSummary').mockResolvedValue({ size: 1, lastModified: 2 });
      await button('Edit')!.trigger('click');
      await flushPromises();
      // happy-dom has no layout: every line is a field's first and last.
      vi.spyOn(view(), 'endOfTextblock').mockReturnValue(true);
      return { ...shown, edit: useSummaryEditStore() };
    }

    const editor = () => wrapper!.getComponent(SummaryEditor).vm.editor;
    const view = () => editor().view;
    const title = () => wrapper!.get('h2').element as HTMLElement;
    const focused = () => document.activeElement;

    const caretAt = (text: string, offset = 0) => placeEditorCaret(editor(), text, offset);

    /** The text of the field the caret is in, up to the caret. */
    function caretText(): string {
      const { $head } = view().state.selection;
      return $head.parent.textBetween(0, $head.parentOffset);
    }

    async function press(key: string, init: KeyboardEventInit = {}, on?: HTMLElement) {
      const target = on ?? view().dom;
      const event = new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true, ...init });
      target.dispatchEvent(event);
      await flushPromises();
      return event;
    }

    async function typeText(text: string): Promise<void> {
      view().dispatch(view().state.tr.insertText(text));
      await flushPromises();
    }

    it('makes the title a field, and the rest one document in its place; Done ends it', async () => {
      await editing();
      expect(wrapper!.get('h2').attributes()).toMatchObject({
        contenteditable: 'plaintext-only',
        role: 'textbox',
        'aria-label': 'Title',
      });
      const doc = wrapper!.get('[role="textbox"][aria-label="Summary"]');
      expect(doc.attributes()).toMatchObject({ contenteditable: 'true', 'aria-multiline': 'true' });
      expect(doc.get('.synopsis').text()).toBe('Anna charges her aids every night.');
      expect(doc.findAll('h3').map((h) => h.text())).toEqual([
        'Overview',
        'Respondents',
        'Research questions',
        'Themes',
      ]);
      expect(wrapper!.get('.head > [aria-live="polite"]').text()).toBe('Editing');
      // The headings, a question's wording and a quote's words can't be typed in.
      for (const fixed of doc.findAll('h3, .question')) {
        expect(fixed.attributes('contenteditable')).toBe('false');
      }
      expect(doc.get('.quote-node').attributes('contenteditable')).toBe('false');
      // A quote is its card, as when read. Each is a Vue tree of its own, so it is found by its element.
      expect(doc.findAll('.quote-node .quote-card').map((c) => c.get('.text').text())).toEqual([
        '“I put them on the charger by the bed”',
        '“My daughter helps me”',
      ]);

      await button('Done')!.trigger('click');
      await flushPromises();
      expect(wrapper!.find('[contenteditable]').exists()).toBe(false);
      expect(button('Edit')).toBeDefined();
      expect(wrapper!.get('.head > [aria-live="polite"]').text()).toBe('Editing finished');
    });

    it('sends what is typed to the draft, and saves it', async () => {
      const { edit, project } = await editing();
      caretAt('every night.', 12);
      await typeText(' Always.');
      expect(edit.draft!.synopsis).toBe('Anna charges her aids every night. Always.');
      caretAt('charging routines', 17);
      await typeText(' at night');
      expect(edit.draft!.themes[0]).toMatchObject({
        name: 'charging routines at night',
        isNew: true,
      });
      // What wasn't changed keeps its own text.
      expect(edit.draft!.overview).toBe('First paragraph.\n\nSecond paragraph.');
      await edit.flush();
      expect(project.saveEditedSummary).toHaveBeenCalled();
    });

    it('takes the title as plain text, and gives an emptied one back the text it had', async () => {
      const { edit } = await editing();
      const h2 = wrapper!.get('h2');
      title().focus();
      await h2.trigger('focus');
      title().textContent = 'P07';
      await h2.trigger('input');
      expect(edit.draft!.title).toBe('P07');
      title().textContent = '';
      await h2.trigger('input');
      await h2.trigger('blur');
      expect(edit.draft!.title).toBe('P07 – home visit, Hamburg');
      expect(title().textContent).toBe('P07 – home visit, Hamburg');
    });

    it('goes from the title into the document and back, and Escape goes to Done', async () => {
      await editing();
      title().focus();
      await press('Enter', {}, title());
      expect(focused()).toBe(view().dom);
      expect(caretText()).toBe('');
      expect(view().state.selection.$head.parent.textContent).toBe(
        'Anna charges her aids every night.',
      );
      await press('ArrowUp');
      expect(focused()).toBe(title());
      await press('ArrowDown', {}, title());
      expect(focused()).toBe(view().dom);
      await press('Escape');
      expect(focused()).toBe(button('Done')!.element);
      title().focus();
      await press('Escape', {}, title());
      expect(focused()).toBe(button('Done')!.element);
    });

    it('says the name of the field the caret enters, and tints it', async () => {
      await editing();
      const live = () => wrapper!.get('.summary-editor > [aria-live="polite"]').text();
      const tinted = () => wrapper!.findAll('.has-caret').map((el) => el.classes());
      expect(live()).toBe('');
      title().focus();
      await press('Enter', {}, title());
      expect(live()).toBe('Synopsis');
      expect(tinted()).toEqual([['synopsis', 'formatted-text', 'field', 'has-caret']]);
      caretAt('71');
      await flushPromises();
      expect(live()).toBe('Age of Anna');
      caretAt('By the bed.');
      await flushPromises();
      expect(live()).toBe('Finding: How do people charge?');
      caretAt('Part of bedtime.');
      await flushPromises();
      expect(live()).toBe('Description of charging routines');
      expect(tinted()).toEqual([['formatted-text', 'field', 'has-caret']]);
    });

    it('keeps Return in its field: a new paragraph in a text, the next field from a line', async () => {
      const { edit } = await editing();
      caretAt('First paragraph.', 5);
      await press('Enter');
      expect(edit.draft!.overview).toBe('First\n\nparagraph.\n\nSecond paragraph.');
      caretAt('Age', 3);
      expect(await press('Enter')).toHaveProperty('defaultPrevented', true);
      expect(view().state.selection.$head.parent.type.name).toBe('value');
      caretAt('71', 2);
      await press('Enter');
      expect(edit.draft!.respondents[0]!.attributes.map((a) => a.field)).toEqual([
        'Age',
        '',
        'Country',
      ]);
      expect(view().state.selection.$head.parent.type.name).toBe('field');
    });

    it('crosses fields with the arrows and Backspace, joining nothing', async () => {
      const { edit } = await editing();
      caretAt('Part of bedtime.');
      await press('Backspace');
      expect(caretText()).toBe('charging routines');
      await press('ArrowDown');
      expect(caretText()).toBe('');
      expect(view().state.selection.$head.parent.textContent).toBe('Part of bedtime.');
      expect(edit.draft!.themes[0]).toMatchObject({
        name: 'charging routines',
        description: 'Part of bedtime.',
      });
    });

    it('shows a hint in an empty field', async () => {
      await editing();
      caretAt('Anna charges');
      const { state } = view();
      const synopsis = state.selection.$head;
      view().dispatch(state.tr.delete(synopsis.start(), synopsis.end()));
      await flushPromises();
      expect(wrapper!.get('.synopsis p').attributes('data-placeholder')).toBe('Synopsis');
    });

    it('Remove quote removes a quote, and puts the caret at the end of its text', async () => {
      const { edit } = await editing();
      await wrapper!.findAll('.quote-node button[aria-label^="Remove quote"]')[0]!.trigger('click');
      await flushPromises();
      expect(edit.draft!.researchQuestions[0]!.quotes).toEqual([]);
      expect(edit.draft!.researchQuestions[0]!.turnIds).toEqual(['t2']);
      expect(focused()).toBe(view().dom);
      expect(caretText()).toBe('By the bed.');

      // Backspace on a selected quote (summaryKeys.spec.ts, and in Chromium: summary-edit.e2e.ts). happy-dom fires
      // `selectionchange` while ProseMirror is still selecting the quote, and ProseMirror then reads a caret back.
      await wrapper!.get('.quote-node button[aria-label^="Remove quote"]').trigger('click');
      await flushPromises();
      expect(edit.draft!.themes[0]!.quotes).toEqual([]);
      expect(caretText()).toBe('Part of bedtime.');
    });

    it('Add theme adds one to type in, Remove theme removes one, and each can be undone', async () => {
      const { edit } = await editing();
      await button('Add theme')!.trigger('click');
      await flushPromises();
      expect(edit.draft!.themes).toHaveLength(2);
      expect(focused()).toBe(view().dom);
      expect(view().state.selection.$head.parent.type.name).toBe('themeName');
      // Each its own undo, as when they are seconds apart.
      startNewUndo(editor());
      await wrapper!.get('button[aria-label="Remove theme: charging routines"]').trigger('click');
      await flushPromises();
      expect(edit.draft!.themes.map((t) => t.name)).toEqual(['']);
      expect(wrapper!.find('button[aria-label="Remove theme: theme 1"]').exists()).toBe(true);
      editor().commands.undo();
      await flushPromises();
      expect(edit.draft!.themes.map((t) => t.name)).toEqual(['charging routines', '']);
      editor().commands.undo();
      await flushPromises();
      expect(edit.draft!.themes.map((t) => t.name)).toEqual(['charging routines']);
    });

    it('puts the buttons after Done, which format the text, undo and redo; they go with Done', async () => {
      const { edit } = await editing();
      const toolbar = () => wrapper!.find('.head-actions > [role="toolbar"]');
      const tool = (name: string) => toolbar().get(`button[aria-label="${name}"]`);
      expect(toolbar().element.previousElementSibling).toBe(button('Done')!.element);
      expect(
        toolbar()
          .findAll('button')
          .map((b) => b.attributes('aria-label')),
      ).toEqual(['Bold', 'Italic', 'Bulleted list', 'Numbered list', 'Undo', 'Redo', 'Add quote']);

      selectEditorText(editor(), 'every night');
      await tool('Bold').trigger('click');
      await flushPromises();
      expect(edit.draft!.synopsis).toBe('Anna charges her aids **every night**.');
      expect(tool('Bold').attributes('aria-pressed')).toBe('true');
      // Only in a text with paragraphs.
      caretAt('Age', 1);
      await flushPromises();
      expect(tool('Bold').attributes('aria-disabled')).toBe('true');
      expect(tool('Bulleted list').attributes('aria-disabled')).toBe('true');

      await tool('Undo').trigger('click');
      await flushPromises();
      expect(edit.draft!.synopsis).toBe('Anna charges her aids every night.');
      await tool('Redo').trigger('click');
      await flushPromises();
      expect(edit.draft!.synopsis).toBe('Anna charges her aids **every night**.');

      await button('Done')!.trigger('click');
      await flushPromises();
      expect(toolbar().exists()).toBe(false);
    });

    it("adds a quote from the toolbar, in the transcript's own words once the caret leaves its line", async () => {
      const { edit } = await editing();
      const addQuote = () => wrapper!.get('.head-actions button[aria-label="Add quote"]');
      caretAt('Part of bedtime.', 4);
      await flushPromises();
      expect(addQuote().attributes('aria-disabled')).toBeUndefined();
      await addQuote().trigger('click');
      await flushPromises();
      const draft = wrapper!.get('.themes .quote-draft');
      expect(draft.attributes('data-placeholder')).toBe('Quote');
      expect(addQuote().attributes('aria-disabled')).toBe('true');
      await typeText('the charger  BY the bed');
      // The line isn't saved.
      expect(edit.draft!.themes[0]!.quotes).toHaveLength(1);

      caretAt('Part of bedtime.', 4);
      await flushPromises();
      expect(wrapper!.find('.quote-draft').exists()).toBe(false);
      expect(edit.draft!.themes[0]!.quotes).toEqual([
        { turnId: 't3', text: 'My daughter helps me' },
        { turnId: 't2', text: 'the charger by the bed' },
      ]);
      expect(
        wrapper!.findAll('.themes .quote-node .quote-card .text').map((t) => t.text()),
      ).toEqual(['“My daughter helps me”', '“the charger by the bed”']);

      // Words the transcript doesn't have are kept, with no turn, and the card marks them.
      caretAt('By the bed.', 2);
      await addQuote().trigger('click');
      await typeText('Not said');
      // Leaving the document, for Done, makes the line its quote before the summary is saved.
      button('Done')!.element.focus();
      await flushPromises();
      expect(edit.draft!.researchQuestions[0]!.quotes).toEqual([
        { turnId: 't2', text: 'i put them on the charger by the bed' },
        { turnId: '', text: 'Not said' },
      ]);
      expect(wrapper!.get('.questions .quote-node:last-child .quote-card').text()).toContain(
        'Not found in the transcript',
      );
    });

    it('starts a new document, and a new undo, when the summary is replaced', async () => {
      const { edit } = await editing();
      const before = editor();
      caretAt('every night.', 12);
      await typeText(' Always.');
      edit.change({ ...edit.draft!, synopsis: 'Replaced.' });
      await flushPromises();
      // A change from outside the editor isn't shown until it is new: Reload makes it so.
      expect(editor()).toBe(before);
      edit.generation++;
      await flushPromises();
      expect(editor()).not.toBe(before);
      expect(wrapper!.get('.synopsis').text()).toBe('Replaced.');
      expect(editor().can().undo()).toBe(false);
    });

    it('hides Regenerate while editing, and Edit while the pipeline works on the session', async () => {
      await editing({ status: 'stale' });
      expect(button('Regenerate')).toBeUndefined();
      expect(button('Dismiss')).toBeDefined();
      await button('Done')!.trigger('click');
      await flushPromises();
      expect(button('Regenerate')).toBeDefined();
      wrapper!.unmount();
      wrapper = null;
      vi.spyOn(usePipelineStore(), 'statusOf').mockReturnValue('running');
      show();
      expect(button('Edit')).toBeUndefined();
    });
  });

  describe('Find and replace (D74)', () => {
    const opener = () => wrapper!.find('button[aria-label="Find and replace…"]');
    const dialog = () => wrapper!.getComponent(ReplaceDialog);
    const dialogButton = (name: string) =>
      dialog()
        .findAll('.actions button')
        .find((b) => b.text() === name)!;

    it('comes right after Edit, and is hidden while editing, while working and with no summary', async () => {
      show();
      const names = () =>
        wrapper!.findAll('.head-actions > button').map((b) => b.attributes('aria-label'));
      expect(names()).toEqual(['Open transcript', 'Edit', 'Find and replace…']);
      await button('Edit')!.trigger('click');
      await flushPromises();
      expect(names()).toEqual(['Open transcript', 'Done']);
      await button('Done')!.trigger('click');
      await flushPromises();
      expect(opener().exists()).toBe(true);

      wrapper!.unmount();
      show({ summary: false });
      expect(opener().exists()).toBe(false);
      wrapper!.unmount();
      vi.spyOn(usePipelineStore(), 'statusOf').mockReturnValue('running');
      show();
      expect(opener().exists()).toBe(false);
    });

    it('starts from the selected text, replaces in the summary, and saves it without Edit', async () => {
      const { project } = show();
      const save = vi
        .spyOn(project, 'saveEditedSummary')
        .mockResolvedValue({ size: 1, lastModified: 2 });
      const range = document.createRange();
      const synopsis = [...wrapper!.get('.synopsis p').element.childNodes].find(
        (n) => n.textContent !== '',
      )!;
      range.setStart(synopsis, 0);
      range.setEnd(synopsis, 4);
      window.getSelection()!.removeAllRanges();
      window.getSelection()!.addRange(range);
      await opener().trigger('click');
      await flushPromises();
      window.getSelection()!.removeAllRanges();

      expect(dialog().props('open')).toBe(true);
      expect(dialog().props('initialFind')).toBe('Anna');
      expect(dialog().find('.note').exists()).toBe(false);
      expect(
        dialog()
          .findAll('.meta')
          .map((m) => m.text()),
      ).toEqual(['Synopsis', 'Respondent 1']);

      await dialog().findAll('input')[1]!.setValue('P1');
      await dialogButton('Replace').trigger('click');
      expect(wrapper!.get('.synopsis').text()).toBe('P1 charges her aids every night.');
      expect(wrapper!.get('h4').text()).toBe('Anna');
      await dialogButton('Replace all').trigger('click');
      await flushPromises();
      await dialogButton('Replace all').trigger('click');
      await flushPromises();
      expect(dialog().get('.count').text()).toBe('2 replaced');
      expect(wrapper!.get('h4').text()).toBe('P1');

      expect(wrapper!.find('[contenteditable]').exists()).toBe(false);
      await useSummaryEditStore().flush();
      expect(save.mock.lastCall![1].summary).toMatchObject({
        synopsis: 'P1 charges her aids every night.',
        respondents: [{ label: 'P1' }],
      });
    });

    it('shows the notice when a replacement could not be saved, and Regenerate waits for it', async () => {
      const { project } = show({ status: 'stale' });
      vi.spyOn(project, 'saveEditedSummary').mockRejectedValue(
        new FolderError('changed', 'Changed.'),
      );
      const edit = useSummaryEditStore();
      edit.replaceMatches('session-7', [{ textId: 'synopsis', start: 0, end: 4 }], 'P1', 'Anna');
      await flushPromises();
      expect(button('Regenerate')).toBeDefined();
      await edit.flush();
      await flushPromises();
      expect(button('Keep mine')).toBeDefined();
      expect(button('Regenerate')).toBeUndefined();
      expect(wrapper!.get('.synopsis').text()).toBe('P1 charges her aids every night.');
    });
  });
});
