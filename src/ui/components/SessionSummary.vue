<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, ref, useId, useTemplateRef, watch } from 'vue';
import { findQuoteTurn } from '../../domain/corpus/quoteCheck';
import { isTranslatedSession, lacksEnglish } from '../../domain/corpus/sessionText';
import { NOT_DISCUSSED } from '../../domain/summary';
import { formatDate, formatTimestamp, languageName } from '../../domain/transcript';
import { projectModelLabel } from '../../providers/llm/models';
import { usePipelineStore } from '../../stores/pipeline';
import { useProjectStore } from '../../stores/project';
import { useStaleNoticeStore } from '../../stores/staleNotice';
import { useSummaryEditStore } from '../../stores/summaryEdit';
import { summaryReplaceSource } from '../composables/replaceSource';
import { useOpenTranscript } from '../composables/useOpenTranscript';
import { useQuoteCards } from '../composables/useQuoteCards';
import { useTitleField } from '../composables/useTitleField';
import EditorToolbar from '../editor/EditorToolbar.vue';
import SummaryEditor from '../editor/SummaryEditor.vue';
import IconEdit from '../icons/IconEdit.vue';
import IconOpen from '../icons/IconOpen.vue';
import '../styles/summary.css';
import ErrorDetails from './ErrorDetails.vue';
import FindReplace from './FindReplace.vue';
import FolderNotice from './FolderNotice.vue';
import FormattedText from './FormattedText.vue';
import OpenSettingsButton from './OpenSettingsButton.vue';
import PipelineStatus from './PipelineStatus.vue';
import QuoteCard from './QuoteCard.vue';
import SummariseDialog from './SummariseDialog.vue';

// The selected session's summary in Project mode (PROJECTS.md §5.6): its status and what to do about it, then the
// summary itself. **Regenerate** makes a new one. Every quote is checked against the transcript as it is now, and only
// a quote that is found can be copied (T13). **Edit** (Phase 39, D60; Phase 46, D76) makes the summary one document
// the user types in, in the same place and layout (SummaryEditor), with the title a field of its own above it and the
// editor's buttons after **Done** (EditorToolbar); **Done** ends it. **Find and replace…** (D74) changes the same text without turning editing on. The longer texts can have
// lists (D75): read, they are FormattedText.
const props = defineProps<{ sessionId: string }>();
const emit = defineEmits<{ back: [] }>();

const project = useProjectStore();
const staleNotice = useStaleNoticeStore();
const pipeline = usePipelineStore();
const edit = useSummaryEditStore();
const opener = useOpenTranscript();
const id = useId();
const heading = useTemplateRef<HTMLElement>('heading');
const editButton = useTemplateRef<HTMLButtonElement>('editButton');
const editor = useTemplateRef<InstanceType<typeof SummaryEditor>>('editor');

const session = computed(() => project.session(props.sessionId) ?? null);
const status = computed(() => pipeline.statusOf(props.sessionId));
const failure = computed(() => pipeline.failureFor(props.sessionId));
const file = computed(() => session.value?.summary ?? null);
/** The out-of-date notice was dismissed (D73): hidden until the transcript or the brief is edited again. */
const staleDismissed = computed(
  () => status.value === 'stale' && staleNotice.isStaleDismissed(props.sessionId),
);
const text = computed(() => session.value?.text ?? null);

const editing = computed(() => edit.isEditing(props.sessionId));
const title = useTitleField({
  sessionId: () => props.sessionId,
  fallback: () => session.value?.title ?? '',
  el: heading,
  done: editButton,
  onDown: () => editor.value?.focusStart(),
});

/** The summary on screen: the draft while there is one (editing, or a replacement being saved), or the file's. */
const summary = computed(() => edit.summaryOf(props.sessionId));
/** The draft has changes that **Regenerate** would replace: **Done**, or the notice for a failed save, comes first. */
const keepsChanges = computed(() => edit.needsUser(props.sessionId));

/** Another summary's changes couldn't be saved: they come first (UnsavedSummaryNotice, above the view). */
const waitsForOther = computed(() => edit.folderNotice !== null && !edit.hasDraft(props.sessionId));

const { cardOf, quoteCards } = useQuoteCards(() => {
  const s = session.value;
  const t = text.value;
  return s && t ? { sessionId: s.sessionId, title: s.title, text: t } : null;
});

/** Words typed as a quote (**Add quote**), found in the session's turns with the transcript's own words. */
const findQuote = (words: string) => (text.value ? findQuoteTurn(text.value, words) : null);

const droppedText = (n: number) =>
  n === 1
    ? "1 quote couldn't be verified against the transcript and was left out."
    : `${n} quotes couldn't be verified against the transcript and were left out.`;

/** "14 Sept 2026 · 01:32:10 · German, translated". A language that is not known is left out ("Translated"). */
const meta = computed(() => {
  const t = text.value;
  if (!t) return '';
  const name = languageName(t.languageCode);
  const translated = isTranslatedSession(t);
  const language = name
    ? name + (translated ? ', translated' : '')
    : translated
      ? 'Translated'
      : null;
  return [
    formatDate(t.recordedAt),
    t.durationSec === null ? null : formatTimestamp(t.durationSec),
    language,
  ]
    .filter(Boolean)
    .join(' · ');
});

const hasOverview = computed(() => (summary.value?.overview ?? '').trim() !== '');

const questions = computed(() =>
  (summary.value?.researchQuestions ?? []).map((q) => ({ ...q, cards: quoteCards(q.quotes) })),
);

const themes = computed(() =>
  (summary.value?.themes ?? []).map((t) => ({ ...t, cards: quoteCards(t.quotes) })),
);

const madeWith = computed(() => {
  const f = file.value;
  if (!f) return '';
  const model = projectModelLabel(f.model);
  const date = Date.parse(f.createdAt);
  return Number.isNaN(date) ? `Made with ${model}` : `Made with ${model} on ${formatDate(date)}`;
});

// --- Editing --------------------------------------------------------------------------------------

const announcement = ref('');

async function toggleEditing(): Promise<void> {
  if (editing.value) {
    if (await edit.done()) announcement.value = 'Editing finished';
    return;
  }
  if (await edit.start(props.sessionId)) announcement.value = 'Editing';
}

// Offered when **Edit** is, and not while editing, as on Output.
const replaceSource = summaryReplaceSource(() => props.sessionId);

// Selecting another session or leaving Project mode ends editing, once what was typed or replaced is saved. If it can't
// be, the store keeps it, and UnsavedSummaryNotice says so on every page.
onBeforeUnmount(() => {
  if (edit.hasDraft(props.sessionId)) void edit.stop();
});

// --- Actions --------------------------------------------------------------------------------------

const keyDialog = ref(false);
const working = computed(() => status.value === 'running' || status.value === 'queued');
const openError = ref('');

function summarise(): void {
  if (pipeline.needsKey) {
    keyDialog.value = true;
    return;
  }
  void pipeline.summarise([props.sessionId]);
}

/** The button goes with the notice, so focus moves on: to the title or, while editing, to **Done**. */
function dismissStale(): void {
  staleNotice.dismissStale(props.sessionId);
  (editing.value ? editButton.value : heading.value)?.focus();
}

function onKeyConfirmed(): void {
  keyDialog.value = false;
  void pipeline.summarise([props.sessionId]);
}

async function openTranscript(): Promise<void> {
  openError.value = '';
  openError.value = (await opener.openTranscript(props.sessionId)) ?? '';
}

// The heading takes focus when a session is picked in the list or in the chat, so keyboard and screen-reader users land
// on it. Not when Analyse mode opens with a session still selected: the view's own heading has focus then. Where focus is
// is read before the render, which hides the chat and, in a narrow window, the list.
async function focusHeading(): Promise<void> {
  const picked = document.activeElement?.closest('[role="listbox"], .chat-pane');
  await nextTick();
  if (picked) heading.value?.focus();
}
void focusHeading();
watch(
  () => props.sessionId,
  (_, before) => {
    openError.value = '';
    announcement.value = '';
    if (before !== undefined && edit.hasDraft(before)) void edit.stop();
    void focusHeading();
  },
);
</script>

<template>
  <article v-if="session" class="session-summary" lang="en" :aria-labelledby="`${id}-title`">
    <button type="button" class="link-button back back-sessions" @click="emit('back')">
      Summaries
    </button>

    <header class="head">
      <h2
        :id="`${id}-title`"
        ref="heading"
        class="title"
        v-bind="title.attrs.value"
        v-on="title.events.value"
      />
      <p class="meta">{{ meta }}</p>
      <p class="visually-hidden" aria-live="polite">{{ announcement }}</p>
    </header>

    <!-- Outside the header, so it can stay at the top for the whole summary. -->
    <div class="head-actions">
      <button
        type="button"
        class="button button-icon"
        aria-label="Open transcript"
        :disabled="!opener.canOpen(sessionId)"
        @click="openTranscript"
      >
        <IconOpen />
        <span class="icon-tip" aria-hidden="true">Open transcript</span>
      </button>
      <button
        v-if="file && !working && !waitsForOther"
        ref="editButton"
        type="button"
        class="button button-icon"
        :class="{ 'is-on': editing }"
        :aria-label="editing ? 'Done' : 'Edit'"
        @click="toggleEditing"
      >
        <IconEdit />
        <span class="icon-tip" aria-hidden="true">{{ editing ? 'Done' : 'Edit' }}</span>
      </button>
      <EditorToolbar v-if="editing && editor" :key="edit.generation" :editor="editor.editor" />
      <FindReplace
        v-if="file && !working && !editing && !waitsForOther"
        :source="replaceSource"
        selectable=".session-summary :is(h2, h4, p, li, dt, dd, blockquote)"
      />
      <p v-if="openError" class="error" role="alert">{{ openError }}</p>
    </div>

    <FolderNotice v-if="edit.hasDraft(sessionId)" source="summary" />

    <div v-if="working" class="status">
      <PipelineStatus :session-id="sessionId" :show-failure="false" />
    </div>
    <div v-else-if="status === 'failed' && failure" class="status status-failed">
      <p role="alert">{{ failure.error.userMessage }}</p>
      <button v-if="!keepsChanges" type="button" class="button" @click="summarise">
        Try again
      </button>
      <OpenSettingsButton :error="failure.error" />
      <ErrorDetails :error="failure.error" />
    </div>
    <div v-else-if="status === 'stale' && !staleDismissed" class="status">
      <p>Out of date: the transcript or the brief has changed.</p>
      <div class="status-actions">
        <button v-if="!keepsChanges" type="button" class="button" @click="summarise">
          Regenerate
        </button>
        <button type="button" class="button" @click="dismissStale">Dismiss</button>
      </div>
    </div>
    <div v-else-if="status === 'none'" class="status">
      <p>No summary yet.</p>
      <button type="button" class="button button-primary" @click="summarise">Summarise</button>
    </div>

    <div v-else-if="status === 'unreadable'" class="status">
      <p>
        This session has a summary, but DeScribe couldn't read it. See the file under the sessions.
      </p>
    </div>

    <template v-if="summary">
      <SummaryEditor
        v-if="editing"
        ref="editor"
        :key="edit.generation"
        :card-of="cardOf"
        :find-quote="findQuote"
        @escape="editButton?.focus()"
        @leave-top="title.focusEnd()"
      />
      <template v-else>
        <FormattedText class="synopsis" :text="summary.synopsis" />

        <section v-if="hasOverview" class="section" :aria-labelledby="`${id}-overview`">
          <h3 :id="`${id}-overview`">Overview</h3>
          <FormattedText :text="summary.overview" />
        </section>

        <section
          v-if="summary.respondents.length > 0"
          class="section"
          :aria-labelledby="`${id}-respondents`"
        >
          <h3 :id="`${id}-respondents`">Respondents</h3>
          <div v-for="(r, i) in summary.respondents" :key="i" class="respondent">
            <h4 class="respondent-name">{{ r.label }}</h4>
            <dl v-if="r.attributes.length > 0" class="attributes">
              <div v-for="(a, j) in r.attributes" :key="j">
                <dt>
                  <span>{{ a.field }}</span>
                </dt>
                <dd>
                  <span>{{ a.value }}</span>
                </dd>
              </div>
            </dl>
          </div>
        </section>

        <section v-if="questions.length > 0" class="section" :aria-labelledby="`${id}-questions`">
          <h3 :id="`${id}-questions`">Research questions</h3>
          <ol class="questions">
            <li v-for="(q, i) in questions" :key="i">
              <p class="question">{{ q.question }}</p>
              <FormattedText :class="{ muted: q.finding === NOT_DISCUSSED }" :text="q.finding" />
              <ul v-if="q.cards.length > 0" class="quotes">
                <li v-for="c in q.cards" :key="c.key">
                  <QuoteCard
                    :text="c.text"
                    :check="c.check"
                    :speaker="c.speaker"
                    :start="c.start"
                    :translated-from="c.translatedFrom"
                    :citation="c.citation"
                    :at="c.at"
                  />
                </li>
              </ul>
            </li>
          </ol>
        </section>

        <section v-if="themes.length > 0" class="section" :aria-labelledby="`${id}-themes`">
          <h3 :id="`${id}-themes`">Themes</h3>
          <dl class="themes">
            <div v-for="(t, i) in themes" :key="i">
              <dt class="theme-head">
                <div class="theme-name">{{ t.name }}</div>
              </dt>
              <dd>
                <FormattedText :text="t.description" />
                <ul v-if="t.cards.length > 0" class="quotes">
                  <li v-for="c in t.cards" :key="c.key">
                    <QuoteCard
                      :text="c.text"
                      :check="c.check"
                      :speaker="c.speaker"
                      :start="c.start"
                      :translated-from="c.translatedFrom"
                      :citation="c.citation"
                      :at="c.at"
                    />
                  </li>
                </ul>
              </dd>
            </div>
          </dl>
        </section>
      </template>

      <details class="details">
        <summary>Details</summary>
        <div class="details-body">
          <p>{{ madeWith }}</p>
          <p v-if="file && file.droppedQuotes > 0">{{ droppedText(file.droppedQuotes) }}</p>
          <p v-for="copy in session.copies" :key="copy">
            Another copy: <span class="file">{{ copy }}</span>
          </p>
          <div v-if="(status === 'ok' || staleDismissed) && !keepsChanges">
            <button type="button" class="button" @click="summarise">Regenerate</button>
          </div>
        </div>
      </details>
    </template>

    <SummariseDialog
      :open="keyDialog"
      title="Summarise"
      message=""
      confirm-label="Summarise"
      :translates="status !== 'ok' && !!text && lacksEnglish(text)"
      @confirm="onKeyConfirmed"
      @cancel="keyDialog = false"
    />
  </article>
</template>

<style scoped>
.session-summary {
  display: grid;
  gap: var(--space-5);
  align-content: start;
  min-width: 0;
}

.back {
  justify-self: start;
}

.back-sessions {
  display: none;
}

.back::before {
  content: '←' / '';
  margin-right: var(--space-1);
}

.head {
  display: grid;
  gap: var(--space-2);
}

.title {
  font-size: var(--font-size-xl);
  line-height: 1.2;
  text-wrap: balance;
  overflow-wrap: anywhere;
}

/* While editing, the title is tinted as the document's fields are (SummaryEditor.vue): pointed at, and with the caret. */
.title[contenteditable] {
  border-radius: var(--radius-sm);
  outline: none;
  box-shadow: 0 0 0 var(--space-1) transparent;
  transition:
    background-color 0.15s,
    box-shadow 0.15s;
}

@media (hover: hover) {
  .title[contenteditable]:hover:not(:focus) {
    background: var(--color-surface);
    box-shadow: 0 0 0 var(--space-1) var(--color-surface);
  }
}

.title[contenteditable]:focus {
  background: var(--color-button-hover);
  box-shadow: 0 0 0 var(--space-1) var(--color-button-hover);
}

@media (prefers-reduced-motion: reduce) {
  .title[contenteditable] {
    transition: none;
  }
}

.meta {
  color: var(--color-text-muted);
  font-size: var(--font-size-sm);
  font-variant-numeric: tabular-nums;
}

/* The actions scroll with the summary until they reach the top, then stay there while the text goes under them. The
   margins take back the article's gap and this padding, so at rest they sit close under the title. */
.head-actions {
  position: sticky;
  z-index: 2; /* above the quote cards' tips (.icon-tip) */
  top: 0;
  display: flex;
  flex-wrap: wrap;
  gap: var(--space-2);
  margin: calc(var(--space-3) - var(--space-5) - var(--space-2)) calc(-1 * var(--space-1))
    calc(-1 * var(--space-2));
  padding: var(--space-2) var(--space-1);
  background: var(--color-bg);
}

/* The text fades out as it goes under. At rest this is over the empty gap, so it doesn't show. */
.head-actions::after {
  position: absolute;
  top: 100%;
  right: 0;
  left: 0;
  height: var(--space-3);
  background: linear-gradient(var(--color-bg), transparent);
  content: '';
  pointer-events: none;
}

/* The tips go below the buttons and start at their left edge: above or centred, they would be cut off at the edges of
   what scrolls. */
.head-actions > :deep(.button > .icon-tip),
.head-actions > :deep([role='toolbar'] > .button > .icon-tip) {
  top: calc(100% + var(--space-1));
  bottom: auto;
  left: 0;
  transform: none;
}

.error {
  color: var(--color-danger);
}

.head-actions > .error {
  flex-basis: 100%;
}

.status {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: var(--space-2) var(--space-4);
  padding: var(--space-2) var(--space-3);
  border-radius: var(--radius-sm);
  background: var(--color-surface);
  --color-button: var(--color-raised);
}

.status-actions {
  display: flex;
  flex-wrap: wrap;
  gap: var(--space-2);
}

.status-failed {
  justify-content: flex-end;
}

.status-failed p {
  flex-grow: 1;
  color: var(--color-danger);
}

.details summary {
  color: var(--color-text-muted);
  cursor: pointer;
}

.details-body {
  display: grid;
  gap: var(--space-2);
  margin-top: var(--space-2);
  color: var(--color-text-muted);
  font-size: var(--font-size-sm);
}

.file {
  color: var(--color-text);
  overflow-wrap: anywhere;
}

/* While editing, Edit (named Done) shows it is on. */
.is-on {
  border-color: var(--color-accent);
  color: var(--color-accent);
}

/* In a narrow window the summary takes the list's place, and the way back is to the list (the chat is below it). */
@media (max-width: 48rem) {
  .back-sessions {
    display: inline-flex;
  }
}
</style>
