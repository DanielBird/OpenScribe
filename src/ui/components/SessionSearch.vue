<script setup lang="ts">
import {
  computed,
  nextTick,
  onBeforeUnmount,
  onMounted,
  ref,
  shallowRef,
  toRef,
  useId,
  useTemplateRef,
  watch,
} from 'vue';
import type { SearchHit, SessionHits } from '../../domain/corpus/search';
import { plural } from '../../domain/text';
import { useProjectStore } from '../../stores/project';
import { useProjectSearchStore } from '../../stores/projectSearch';
import { useCopies } from '../composables/useCopy';
import { useOpenQuote } from '../composables/useOpenQuote';
import { useOpenTranscript } from '../composables/useOpenTranscript';
import { useProjectUi } from '../composables/useProjectUi';
import { growList, prefersReducedMotion, settleList } from '../motion';
import SearchHitItem from './SearchHit.vue';

// The researchers' keyword search (PROJECTS.md §5.6, A16), on the same engine as the agent's search tool: the chat
// pane's Search mode (D30). The results scroll above the box, where the conversation is in Chat mode.
const project = useProjectStore();
const projectSearch = useProjectSearchStore();
const id = useId();
const ids = { input: `${id}-input`, error: `${id}-error` };
const root = useTemplateRef<HTMLElement>('root');
const area = useTemplateRef<HTMLElement>('area');
const input = useTemplateRef<HTMLInputElement>('input');

/** Searching starts this long after the last keystroke; Enter searches at once. */
const DEBOUNCE_MS = 250;

/** Kept in the shared view state, so the search is still there after a hit's **Open** and back. */
const query = toRef(useProjectUi(), 'searchQuery');
/** The query the results are for. */
const searched = ref('');
const error = ref('');
const sessions = shallowRef<SessionHits[]>([]);
const totals = ref({ hits: 0, sessions: 0 });
const nextOffset = ref<number | null>(null);
const active = computed(() => searched.value !== '' && error.value === '');
/** The sessions changed since these results were found (a rescan): they stay, and Update results replaces More. */
const outdated = ref(false);
const outdatedStatus = computed(() =>
  outdated.value ? 'The sessions have changed. Update results is at the end of the list.' : '',
);

const countText = computed(() => {
  if (!active.value) return '';
  const { hits, sessions: n } = totals.value;
  return hits === 0
    ? 'No matches'
    : `${plural(hits, 'hit', 'hits')} in ${plural(n, 'session', 'sessions')}`;
});

function run(): void {
  const text = query.value.trim();
  if (text === '') {
    clearResults();
    return;
  }
  const outcome = projectSearch.search(text);
  searched.value = text;
  outdated.value = false;
  resetHits();
  if (outcome.kind === 'error') {
    error.value = outcome.message;
    sessions.value = [];
    nextOffset.value = null;
    return;
  }
  error.value = '';
  sessions.value = outcome.result.sessions;
  totals.value = { hits: outcome.result.totalHits, sessions: outcome.result.totalSessions };
  nextOffset.value = outcome.result.nextOffset;
  // New results start at the top.
  if (area.value) area.value.scrollTop = 0;
}

function clearResults(): void {
  searched.value = '';
  outdated.value = false;
  error.value = '';
  sessions.value = [];
  nextOffset.value = null;
  resetHits();
}

/** What was opened or shown on the hits goes with their results, also when a new search finds the same hits. */
function resetHits(): void {
  copies.fallback.value = null;
  openError.value = null;
  quotes.close();
  allHits.value = new Map();
}

let timer: ReturnType<typeof setTimeout> | null = null;

function cancelTimer(): void {
  if (timer !== null) clearTimeout(timer);
  timer = null;
}

watch(query, (text) => {
  cancelTimer();
  // An empty box brings the list back at once.
  if (text.trim() === '') {
    clearResults();
    return;
  }
  timer = setTimeout(() => {
    timer = null;
    run();
  }, DEBOUNCE_MS);
});

function runNow(): void {
  cancelTimer();
  run();
}

// Back in Analyse with a search in the box: its results again, from the first page.
onMounted(() => {
  if (query.value.trim() !== '') run();
});

function clear(): void {
  query.value = '';
  cancelTimer();
  clearResults();
}

// A rescan that adds or changes sessions changes the answers (D43). Results stay where the reader may be reading them,
// and Update results takes More's place: More would page the new answers from the old ones' offset, repeating or
// skipping sessions. A search that found nothing has nothing to keep, so it searches again at once.
watch(
  () => project.corpus,
  () => {
    if (!active.value) return;
    if (totals.value.hits === 0) run();
    else outdated.value = true;
  },
);

/** Searches again from the first page. The button goes with the click: focus goes to the first result, or the box. */
async function update(): Promise<void> {
  runNow();
  await nextTick();
  const first = root.value?.querySelector<HTMLElement>('.result-title');
  if (first) first.focus();
  else input.value?.focus();
}

async function more(): Promise<void> {
  if (nextOffset.value === null) return;
  const outcome = projectSearch.search(searched.value, nextOffset.value);
  if (outcome.kind !== 'result') return;
  const first = sessions.value.length;
  sessions.value = [...sessions.value, ...outcome.result.sessions];
  nextOffset.value = outcome.result.nextOffset;
  // The More button may be gone: start at the first new session.
  await nextTick();
  root.value?.querySelectorAll<HTMLElement>('.result-title')[first]?.focus();
}

// --- Opening a hit ---------------------------------------------------------------------------------

/** Which hit shows its whole turn: one in the whole list, so it isn't each hit's own. A new search closes it. */
const quotes = useOpenQuote();
/** The id of a hit's quote. Stable across More and Show all. */
const quoteId = (sessionIndex: number, hitIndex: number) => `${id}-hit-${sessionIndex}-${hitIndex}`;

// --- Show all --------------------------------------------------------------------------------------

/** Every hit of the sessions showing all of theirs, by session id. A new search shows the first few again. */
const allHits = shallowRef<ReadonlyMap<string, SearchHit[]>>(new Map());
const hitsOf = (s: SessionHits) => allHits.value.get(s.sessionId) ?? s.hits;
const showingAll = (s: SessionHits) => allHits.value.has(s.sessionId);

const hitList = (sessionIndex: number) =>
  root.value?.querySelectorAll<HTMLElement>('ul.hits')[sessionIndex] ?? null;

/**
 * Lists every hit of a session after its first few, which stay where they are: the list grows over the sessions
 * below it, as far as can be seen, while the new hits fade in. The first new hit takes focus.
 */
async function showAll(s: SessionHits, sessionIndex: number): Promise<void> {
  const all = projectSearch.searchSession(searched.value, s.sessionId);
  if (all === null) return;
  const motion = !prefersReducedMotion();
  const list = hitList(sessionIndex);
  const from = list?.offsetHeight ?? 0;
  allHits.value = new Map(allHits.value).set(s.sessionId, all.hits);
  await nextTick();
  if (!list) return;
  const fresh = [...list.children].slice(s.hits.length) as HTMLElement[];
  const first = fresh[0];
  if (!first) return;

  if (motion && area.value) growList(list, from, fresh, area.value);
  first.querySelector('button')?.focus({ preventScroll: true });
  first.scrollIntoView({ block: 'nearest', behavior: motion ? 'smooth' : 'auto' });
}

/**
 * Lists a session's first few hits again. Its button, and everything below it, stay where they are: the rest of the
 * session scrolls down to meet it. An open hit that goes is closed.
 */
async function showFewer(s: SessionHits, sessionIndex: number, button: HTMLElement): Promise<void> {
  const top = button.getBoundingClientRect().top;
  const list = hitList(sessionIndex);
  if (list) settleList(list);
  const gone = hitsOf(s).slice(s.hits.length);
  quotes.close(new Set(gone.map((_, i) => quoteId(sessionIndex, s.hits.length + i))));
  const fallback = copies.fallback.value?.key;
  if (gone.some((hit) => keyOf(s.sessionId, hit.turnId) === fallback)) copies.fallback.value = null;

  const next = new Map(allHits.value);
  next.delete(s.sessionId);
  allHits.value = next;
  await nextTick();
  if (area.value) area.value.scrollTop += button.getBoundingClientRect().top - top;
}

function toggleAll(event: MouseEvent, s: SessionHits, sessionIndex: number): void {
  if (showingAll(s)) void showFewer(s, sessionIndex, event.currentTarget as HTMLElement);
  else void showAll(s, sessionIndex);
}

// --- Copy ------------------------------------------------------------------------------------------

const keyOf = (sessionId: string, turnId: string) => `${sessionId}/${turnId}`;
/** One for the whole list: one text to copy by hand at a time, and one status line for screen readers. */
const copies = useCopies();
const { status: copyStatus } = copies;

async function copy(sessionId: string, hit: SearchHit): Promise<void> {
  const text = projectSearch.citationFor(sessionId, hit.turnId);
  if (text === null || (await copies.copy(keyOf(sessionId, hit.turnId), text))) return;
  await nextTick();
  const field = root.value?.querySelector<HTMLTextAreaElement>('.copy-fallback textarea');
  field?.focus();
  field?.select();
}

/** What a hit shows of a message that belongs to one hit at a time. */
function ifFor<T>(entry: ({ key: string } & T) | null, sessionId: string, hit: SearchHit) {
  return entry?.key === keyOf(sessionId, hit.turnId) ? entry : null;
}

// --- Open ------------------------------------------------------------------------------------------

/** The hit whose transcript couldn't be opened, and why. */
const openError = ref<{ key: string; message: string } | null>(null);
const opener = useOpenTranscript();

async function openHit(sessionId: string, hit: SearchHit): Promise<void> {
  openError.value = null;
  const message = await opener.openTranscript(sessionId, {
    turnId: hit.turnId,
    english: hit.field === 'english',
  });
  if (message !== null) openError.value = { key: keyOf(sessionId, hit.turnId), message };
}

onBeforeUnmount(cancelTimer);

defineExpose({ focus: () => input.value?.focus() });
</script>

<template>
  <div ref="root" class="session-search">
    <div ref="area" class="results-area">
      <!-- Always rendered, so a new count is announced. -->
      <p class="count" :class="{ 'visually-hidden': !active }" role="status">{{ countText }}</p>
      <p class="visually-hidden" aria-live="polite">{{ copyStatus }}</p>
      <p class="visually-hidden" aria-live="polite">{{ outdatedStatus }}</p>

      <ol v-if="active && sessions.length > 0" class="results">
        <li v-for="(s, si) in sessions" :key="s.sessionId" class="result">
          <h3 class="result-title" tabindex="-1">
            <span class="title-text">{{ projectSearch.sessionTitle(s.sessionId) }}</span>
            {{ ' ' }}
            <span class="hit-count">{{ plural(s.hitCount, 'hit', 'hits') }}</span>
          </h3>
          <ul class="hits">
            <SearchHitItem
              v-for="(hit, hi) in hitsOf(s)"
              :key="hit.turnId"
              :hit="hit"
              :speaker="projectSearch.speakerLabel(s.sessionId, hit.speakerId)"
              :quote-id="quoteId(si, hi)"
              :quote="quotes.stateOf(quoteId(si, hi))"
              :scrolls="quotes.scrolls.value"
              :copied="copies.copied.value === keyOf(s.sessionId, hit.turnId)"
              :fallback="ifFor(copies.fallback.value, s.sessionId, hit)?.text ?? null"
              :open-error="ifFor(openError, s.sessionId, hit)?.message ?? null"
              :can-open-transcript="opener.canOpen(s.sessionId)"
              @toggle="quotes.toggle(quoteId(si, hi))"
              @copy="copy(s.sessionId, hit)"
              @open="openHit(s.sessionId, hit)"
            />
          </ul>
          <button
            v-if="s.hitCount > s.hits.length"
            type="button"
            class="show-all"
            :aria-label="
              showingAll(s)
                ? `Show fewer hits in ${projectSearch.sessionTitle(s.sessionId)}`
                : `Show all ${s.hitCount} hits in ${projectSearch.sessionTitle(s.sessionId)}`
            "
            @click="toggleAll($event, s, si)"
          >
            {{ showingAll(s) ? 'Show fewer' : 'Show all' }}
          </button>
        </li>
      </ol>
      <div v-if="active && outdated">
        <button type="button" class="button" @click="update">Update results</button>
      </div>
      <div v-else-if="active && nextOffset !== null">
        <button type="button" class="button" @click="more">More</button>
      </div>
    </div>

    <div class="box">
      <label :for="ids.input" class="visually-hidden">Search transcripts</label>
      <input
        :id="ids.input"
        ref="input"
        v-model="query"
        type="search"
        class="control"
        placeholder="Search transcripts"
        autocomplete="off"
        spellcheck="false"
        :aria-invalid="error ? 'true' : undefined"
        :aria-describedby="error ? ids.error : undefined"
        @keydown.enter.prevent="runNow"
        @keydown.escape.prevent="clear"
      />
      <p v-if="error" :id="ids.error" class="query-error">{{ error }}</p>
    </div>
  </div>
</template>

<style scoped>
/* Drawn for the white chat pane, laid out like ChatPane's Chat mode: the results scroll above the box. */
.session-search {
  display: flex;
  flex-direction: column;
  gap: var(--space-3);
  min-height: 0;
}

/*
 * Positioned, so the visually hidden status lines stay inside its scroll area. Like ChatPane's messages, it reaches
 * --scroll-bleed past the pane's right edge, so the scrollbar is at the page's edge (ProjectView).
 */
.results-area {
  position: relative;
  display: grid;
  flex: 1;
  gap: var(--space-3);
  align-content: start;
  min-height: 0;
  margin-right: calc(-1 * var(--scroll-bleed, 0px));
  padding-right: var(--scroll-bleed, 0px);
  overflow-y: auto;
  overscroll-behavior: contain;
  scrollbar-width: thin;
  scrollbar-color: var(--color-border) transparent;
}

.box {
  display: grid;
  gap: var(--space-1);
}

.box input {
  width: 100%;
}

.box input[aria-invalid='true'] {
  border-color: var(--color-danger);
}

.box input[aria-invalid='true']:focus-visible {
  box-shadow: inset 0 0 0 1px var(--color-danger);
}

.query-error {
  color: var(--color-danger);
  font-size: var(--font-size-sm);
}

.count {
  color: var(--color-text-muted);
  font-size: var(--font-size-sm);
}

.results {
  display: grid;
  gap: var(--space-5);
  margin: 0;
  padding: 0;
  list-style: none;
}

.result {
  display: grid;
  gap: var(--space-2);
}

.result-title {
  display: flex;
  flex-wrap: wrap;
  align-items: baseline;
  gap: var(--space-1) var(--space-3);
  font-size: var(--font-size-md);
  font-weight: 600;
}

.title-text {
  overflow-wrap: anywhere;
}

.hit-count {
  color: var(--color-text-muted);
  font-size: var(--font-size-sm);
  font-weight: 400;
}

.hits {
  display: grid;
  gap: var(--space-1);
  margin: 0;
  padding: 0;
  list-style: none;
}

/* Under the session's hits, quiet like Copy. */
.show-all {
  justify-self: start;
  padding: 0;
  border: 0;
  background: none;
  color: var(--color-text-muted);
  cursor: pointer;
  transition: color 0.15s;
  font-size: var(--font-size-sm);
}

.show-all:hover {
  color: var(--color-accent);
}

@media (prefers-reduced-motion: reduce) {
  .show-all {
    transition: none;
  }
}
</style>
