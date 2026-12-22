import { defineStore } from 'pinia';
import { computed, onScopeDispose, ref, shallowRef, toRaw, watch } from 'vue';
import {
  lacksEnglish,
  toSessionText,
  transcriptHash,
  type SessionText,
} from '../domain/corpus/sessionText';
import { briefHash } from '../domain/project';
import { SUMMARY_SCHEMA_VERSION, type SessionSummaryFile } from '../domain/summary';
import { normalizeLanguage, type LlmProviderId, type TranscriptDoc } from '../domain/transcript';
import { resumeTexts, staleTurnIds, type TranslationTexts } from '../domain/translation';
import { summariseSession } from '../features/summary/summarise';
import { TranslationError, translateTranscript } from '../features/translation/translate';
import { ProviderError } from '../providers/errors';
import { getLlmProvider } from '../providers/index';
import { isCatalogProvider, recordedModel } from '../providers/llm/models';
import type { LlmProvider } from '../providers/llm/types';
import { FOLDER_MESSAGES, FolderError } from '../storage/folder';
import { LLM_MISSING_MESSAGES, llmMissingError, llmSetupFor } from './llmRequest';
import type { GemmaWait } from './localModel';
import { useProjectStore, type FileSummaryStatus } from './project';
import { useSettingsStore } from './settings';
import { useSummaryEditStore } from './summaryEdit';
import { useTranscriptStore } from './transcript';
import { createUnloadGuard } from './unloadGuard';

export type PipelineStep = 'save' | 'translate' | 'summarise';
export type PipelineError = ProviderError | FolderError;
export type SummaryStatus = FileSummaryStatus | 'queued' | 'running' | 'failed';

/** One session's way through the pipeline: Add to project (save first), or Summarise / Regenerate. */
export interface PipelineJob {
  sessionId: string;
  title: string;
  /** `add`: from Output, starting with the save. */
  kind: 'add' | 'summarise';
  steps: PipelineStep[];
  current: PipelineStep | null;
  /** During `translate`. */
  progress: { batch: number; totalBatches: number } | null;
  /** While a Gemma request waits for the model to load or for another request (Phase 40, decision 13). */
  gemma: GemmaWait;
  status: 'queued' | 'running';
}

/**
 * The last attempt on this computer failed (never written to the folder). `steps` and `step` say what it was doing: the
 * next attempt plans its own steps. It's over once the session gets another summary, such as a colleague's.
 */
export interface PipelineFailure {
  sessionId: string;
  title: string;
  kind: PipelineJob['kind'];
  steps: PipelineStep[];
  step: PipelineStep;
  error: PipelineError;
  /** The project model's provider then: its refused key says nothing about another provider's. */
  provider: LlmProviderId;
  /** Access to the project folder ended: **Reconnect** before Resume. */
  reconnect: boolean;
  /**
   * Turns translated before a failed translation, so Resume doesn't pay for them again: those whose text hasn't
   * changed since (DECISIONS.md D39).
   */
  partial: TranslationTexts | null;
  /** The `createdAt` of the summary the session had then, or `null`. */
  summaryBefore: string | null;
}

export const PIPELINE_MESSAGES = {
  keyMissing: LLM_MISSING_MESSAGES,
  notOpen: "This transcript isn't open any more. Open it again, then try again.",
  unexpected: 'Something went wrong. Try again.',
} as const;

interface JobRecord extends Omit<PipelineJob, 'progress' | 'gemma'> {
  partial: TranslationTexts | null;
}

/**
 * True when some turn has no current English text: never translated, or changed since (DECISIONS.md D39). An English
 * transcript needs it only once it has a translation (D68).
 */
export function needsTranslation(doc: TranscriptDoc): boolean {
  if (!doc.translations.en) return normalizeLanguage(doc.result.languageCode) !== 'en';
  return staleTurnIds(doc).length > 0;
}

/**
 * True when the steps still to run, from `from` (the first when null), need the project model: translate or summarise.
 * A job that only saves needs no key (DECISIONS.md D62).
 */
export function usesModel(
  steps: readonly PipelineStep[],
  from: PipelineStep | null = null,
): boolean {
  const first = from ? steps.indexOf(from) : 0;
  return steps.slice(Math.max(first, 0)).some((step) => step !== 'save');
}

/** Gemma's failures that every later session would meet too, each perhaps after a minute's load (decision 13). */
const GEMMA_STOPS = ['not-ready', 'no-card', 'memory', 'gpu'] as const;

/**
 * Providers whose rate limit stops the queue; the SDK has already retried. Google doesn't document how to tell a spent
 * daily quota from a rate limit (DECISIONS.md T15). A pay-as-you-go Foundry allows so few tokens a minute that the next
 * sessions would meet the limit too (reference/foundry.md).
 */
const RATE_LIMIT_STOPS: readonly LlmProviderId[] = ['gemini', 'foundry'];

/**
 * Errors that would fail every session after this one too: stop the queue. One of them is whatever is fixed in Settings,
 * such as the name of a Foundry deployment. Gemma's `too-long` fails only its session.
 */
function stopsQueue(error: PipelineError, provider: LlmProviderId): boolean {
  if (!(error instanceof ProviderError)) return error.kind === 'permission';
  const local = error.opts.local;
  return (
    error.kind === 'auth' ||
    error.kind === 'quota' ||
    error.opts.fixIn === 'settings' ||
    (error.kind === 'rate_limit' && RATE_LIMIT_STOPS.includes(provider)) ||
    (local !== undefined && (GEMMA_STOPS as readonly string[]).includes(local))
  );
}

function asPipelineError(err: unknown): PipelineError {
  if (err instanceof TranslationError) return err.cause;
  if (err instanceof ProviderError || err instanceof FolderError) return err;
  return new ProviderError('unknown', PIPELINE_MESSAGES.unexpected, {
    detail: err instanceof Error ? err.message : undefined,
  });
}

/** Asks before the page is left or reloaded while work would be lost. */
const unloadGuard = createUnloadGuard();

// Add to project and session summaries (PROJECTS.md §5.3, Phase 15): one job at a time, from a queue.
//   queued ──▶ running ──done──▶ (removed; the summary file is in the folder)
//                 │ error: a failure is kept (statusOf → 'failed'); `auth`, `quota` or a lost folder stops the queue
//                 │ cancel: the queue is cleared; what was saved stays saved
// Resume (or Summarise again) plans the steps from the session as it is then, so what is done isn't done again. Only the
// turns already translated are kept from the attempt that failed.
export const usePipelineStore = defineStore('pipeline', () => {
  const project = useProjectStore();
  const transcript = useTranscriptStore();
  const settings = useSettingsStore();

  const jobs = shallowRef<JobRecord[]>([]);
  const progress = ref<{ batch: number; totalBatches: number } | null>(null);
  const gemma = ref<GemmaWait>(null);
  const failures = shallowRef<ReadonlyMap<string, PipelineFailure>>(new Map());
  /** The session that failed last, for **Resume**. */
  const lastFailed = ref<string | null>(null);
  /** The error that stopped the queue, until the next start. */
  const stopped = shallowRef<PipelineError | null>(null);
  /** Jobs finished (or failed) out of those queued since the queue was last empty: "Summarising 3 of 12". */
  const queueProgress = ref({ done: 0, total: 0 });

  const current = computed<PipelineJob | null>(() => {
    const job = jobs.value.find((j) => j.status === 'running');
    return job ? view(job, true) : null;
  });
  const queued = computed<readonly PipelineJob[]>(() =>
    jobs.value.filter((j) => j.status === 'queued').map((j) => view(j, false)),
  );
  const isBusy = computed(() => jobs.value.length > 0);

  /**
   * The project provider's key is missing, or the last attempt said it doesn't work. Gemma has no key. Foundry needs more
   * than one, and its resource can refuse a good key (its network rules), so its failures lead to Settings instead.
   */
  const needsKey = computed(() => {
    const provider = settings.projectProvider;
    if (!isCatalogProvider(provider)) return false;
    return (
      settings.llmMissing(provider, settings.projectModel) === 'key' ||
      [...failures.value.values()].some(
        (f) =>
          f.provider === provider && f.error instanceof ProviderError && f.error.kind === 'auth',
      )
    );
  });

  /**
   * Sessions that **Summarise all** would summarise: no summary, out of date, or failed. Not one whose summary can't be
   * read, is being edited by hand (Phase 39), or has changes that couldn't be saved: **Done**, or the notice, comes first.
   */
  const summariseAllIds = computed(() =>
    project.sessions
      .map((s) => s.sessionId)
      .filter((id) => {
        const status = statusOf(id);
        const wanted = status === 'none' || status === 'stale' || status === 'failed';
        return wanted && !isBeingEdited(id);
      }),
  );

  /** The edit store is asked when needed, not at setup: it asks this store in turn. */
  function isBeingEdited(sessionId: string): boolean {
    return useSummaryEditStore().needsUser(sessionId);
  }

  /** Its summary is being edited, or is there but can't be read: a new one would replace it. */
  function isLeftAlone(sessionId: string): boolean {
    return isBeingEdited(sessionId) || project.session(sessionId)?.status === 'unreadable';
  }

  /** A job as the UI sees it: only the running one has progress and Gemma's wait. */
  function view(job: JobRecord, running: boolean): PipelineJob {
    const { partial: _partial, ...rest } = job;
    return {
      ...rest,
      progress: running ? progress.value : null,
      gemma: running ? gemma.value : null,
    };
  }

  function statusOf(sessionId: string): SummaryStatus {
    const job = jobs.value.find((j) => j.sessionId === sessionId);
    if (job) return job.status;
    const inFolder = project.session(sessionId)?.status ?? 'none';
    // Trying again would replace a summary that nobody here has seen.
    if (inFolder === 'unreadable') return inFolder;
    return failures.value.has(sessionId) ? 'failed' : inFolder;
  }

  function jobFor(sessionId: string): PipelineJob | null {
    const job = jobs.value.find((j) => j.sessionId === sessionId);
    if (!job) return null;
    return view(job, job.status === 'running');
  }

  function failureFor(sessionId: string): PipelineFailure | null {
    return failures.value.get(sessionId) ?? null;
  }

  function setFailure(sessionId: string, failure: PipelineFailure | null): void {
    const next = new Map(failures.value);
    if (failure) next.set(sessionId, failure);
    else next.delete(sessionId);
    failures.value = next;
  }

  function replace(job: JobRecord, patch: Partial<JobRecord>): JobRecord {
    const next = { ...job, ...patch };
    jobs.value = jobs.value.map((j) => (j === job ? next : j));
    return next;
  }

  function remove(job: JobRecord): void {
    jobs.value = jobs.value.filter((j) => j !== job);
  }

  // --- Running ------------------------------------------------------------------------------------

  let controller: AbortController | null = null;
  let idleWaiters: (() => void)[] = [];

  /** Resolves once nothing is queued or running. */
  function whenIdle(): Promise<void> {
    if (jobs.value.length === 0) return Promise.resolve();
    return new Promise((resolve) => idleWaiters.push(resolve));
  }

  function settleIdle(): void {
    unloadGuard.release();
    queueProgress.value = { done: 0, total: 0 };
    const waiters = idleWaiters;
    idleWaiters = [];
    for (const resolve of waiters) resolve();
  }

  /** Starts the next queued job, if nothing is running. */
  function pump(): void {
    if (controller) return;
    const next = jobs.value.find((j) => j.status === 'queued');
    if (!next) {
      settleIdle();
      return;
    }
    unloadGuard.hold();
    void run(next);
  }

  /** True when the session is open on Output and linked to its file: work goes through the transcript store. */
  function isOpenOnOutput(sessionId: string): boolean {
    return transcript.doc?.id === sessionId && transcript.projectLink?.docId === sessionId;
  }

  /** Saving the open transcript to the folder has stopped: the folder doesn't have what was just made. */
  function folderProblem(): FolderError | null {
    if (transcript.folderConflict) return new FolderError('changed', FOLDER_MESSAGES.changed);
    return transcript.folderSaveError;
  }

  /**
   * The steps a job needs, from the session as it is now: it may have changed since it was queued, or since it failed.
   * An added session is saved unless it's in the project already.
   */
  function planSteps(
    sessionId: string,
    kind: PipelineJob['kind'],
    summarises: boolean,
  ): PipelineStep[] {
    const session = project.session(sessionId);
    const onOutput = transcript.doc?.id === sessionId ? transcript.doc : null;
    const save = kind === 'add' && (!session || (onOutput !== null && !transcript.projectLink));
    const steps: PipelineStep[] = save ? ['save'] : [];
    if (!summarises) return steps;
    // The session open on Output may have changed since the folder was read: ask its transcript.
    const open = save || isOpenOnOutput(sessionId) ? onOutput : null;
    const translate = open ? needsTranslation(open) : !!session && lacksEnglish(session.text);
    if (translate) steps.push('translate');
    steps.push('summarise');
    return steps;
  }

  async function run(start: JobRecord): Promise<void> {
    const ctrl = new AbortController();
    controller = ctrl;
    // Queued a while ago, perhaps: the session may have been edited since.
    const steps = planSteps(start.sessionId, start.kind, start.steps.includes('summarise'));
    let job = replace(start, { status: 'running', steps });
    progress.value = null;
    gemma.value = null;
    // Read the provider and its key now, not when queued: Resume after an auth error uses the corrected key.
    const providerId = settings.projectProvider;
    const model = recordedModel(settings.projectModel);
    // Cancel or another project makes this run stale: its results are ignored.
    const isCurrent = () => controller === ctrl && !ctrl.signal.aborted;

    try {
      // Only a job that translates or summarises needs the model and the key (D62).
      const needsModel = usesModel(job.steps);
      const found = needsModel
        ? llmSetupFor(providerId, model, settings, (wait) => {
            if (isCurrent()) gemma.value = wait;
          })
        : null;
      if (found?.missing) throw llmMissingError(found, 'auth');
      if (project.status !== 'ready' || !project.project) {
        throw new FolderError('permission', FOLDER_MESSAGES.permission);
      }
      const provider = found ? getLlmProvider(found.setup) : null;

      for (const step of job.steps) {
        job = replace(job, { current: step });
        progress.value = null;
        gemma.value = null;
        if (step === 'save') {
          await saveStep(job);
        } else if (!provider) {
          // Not reached: usesModel said no step needs the model.
          throw new ProviderError('unknown', PIPELINE_MESSAGES.unexpected);
        } else if (step === 'translate') {
          await translateStep(job, provider, model, ctrl.signal, isCurrent, (partial) => {
            if (isCurrent()) job = replace(job, { partial });
          });
        } else {
          await summariseStep(job, provider, model, ctrl.signal);
        }
        if (!isCurrent()) return;
      }

      remove(job);
      setFailure(job.sessionId, null);
      queueProgress.value = { ...queueProgress.value, done: queueProgress.value.done + 1 };
    } catch (err) {
      if (!isCurrent()) return;
      const error = asPipelineError(err);
      const latest = jobs.value.find((j) => j.sessionId === job.sessionId) ?? job;
      setFailure(job.sessionId, {
        sessionId: job.sessionId,
        title: job.title,
        kind: job.kind,
        steps: job.steps,
        step: latest.current ?? job.steps[0] ?? 'summarise',
        error,
        provider: providerId,
        reconnect: error instanceof FolderError && error.kind === 'permission',
        partial: err instanceof TranslationError ? err.completed : latest.partial,
        summaryBefore: project.session(job.sessionId)?.summary?.createdAt ?? null,
      });
      lastFailed.value = job.sessionId;
      remove(latest);
      if (stopsQueue(error, providerId)) {
        stopped.value = error;
        jobs.value = [];
      } else {
        queueProgress.value = { ...queueProgress.value, done: queueProgress.value.done + 1 };
      }
    } finally {
      if (controller === ctrl) {
        controller = null;
        progress.value = null;
        gemma.value = null;
        pump();
      }
    }
  }

  async function saveStep(job: JobRecord): Promise<void> {
    if (transcript.doc?.id !== job.sessionId) {
      throw new ProviderError('validation', PIPELINE_MESSAGES.notOpen);
    }
    await transcript.addToProject();
  }

  /**
   * Translates the session to English with the project model, unless all its English text is current. Only the
   * batches with a turn that has none, or changed since it was translated, are sent (DECISIONS.md D39). The
   * translation goes into the transcript file: through the Output tab when the session is open there, otherwise
   * straight into the file. `keep` gets the texts before they are saved, so Resume doesn't pay for them again.
   */
  async function translateStep(
    job: JobRecord,
    provider: LlmProvider,
    model: string,
    signal: AbortSignal,
    isCurrent: () => boolean,
    keep: (partial: TranslationTexts | null) => void,
  ): Promise<void> {
    const open = isOpenOnOutput(job.sessionId);
    const source = open ? toRaw(transcript.doc) : (await project.readSessionDoc(job.sessionId)).doc;
    if (!source || !needsTranslation(source)) return;

    const result = await translateTranscript(source, provider, {
      signal,
      // Only English whose turn still has the text it was made from is kept; the other batches are sent.
      resumeFrom: resumeTexts(source, job.partial),
      onProgress: (p) => {
        if (isCurrent()) progress.value = p;
      },
    });
    if (!isCurrent()) return;
    keep(result);
    const translation = {
      provider: provider.id,
      model,
      createdAt: new Date().toISOString(),
      ...result,
    };

    if (open && (await transcript.setTranslation(job.sessionId, translation))) {
      const problem = folderProblem();
      if (problem) throw problem;
    } else {
      // Not open on Output, or replaced there meanwhile: write the file, if it still holds the text that was
      // translated and nobody changes it before the write.
      const read = await project.readSessionDoc(job.sessionId);
      if (transcriptHash(read.doc) !== transcriptHash(source)) {
        // Changed during the translation: Resume translates again only the turns whose text changed, which
        // `result.sourceHashes` tells it.
        throw new FolderError('changed', FOLDER_MESSAGES.changed);
      }
      const doc: TranscriptDoc = {
        ...read.doc,
        translations: { ...read.doc.translations, en: translation },
      };
      await project.saveSessionTranscript(doc, read.name, read.stat);
    }
    keep(null);
  }

  /** Summarises the session's English text and writes the summary file. */
  async function summariseStep(
    job: JobRecord,
    provider: LlmProvider,
    model: string,
    signal: AbortSignal,
  ): Promise<void> {
    let text: SessionText;
    if (isOpenOnOutput(job.sessionId)) {
      await transcript.flush();
      const problem = folderProblem();
      if (problem) throw problem;
      const doc = transcript.doc;
      if (!doc) throw new ProviderError('validation', PIPELINE_MESSAGES.notOpen);
      text = toSessionText(toRaw(doc));
    } else {
      const session = project.session(job.sessionId);
      if (!session) throw new FolderError('not_found', FOLDER_MESSAGES.notFound);
      text = session.text;
    }
    const open = project.project;
    if (!open) throw new FolderError('permission', FOLDER_MESSAGES.permission);
    // Before the request is paid for: the save would refuse too.
    await project.checkSummaryTarget(job.sessionId);
    // The brief sent, not the one current when the reply comes: it may be edited meanwhile.
    const madeWith = briefHash(open.brief);

    const { summary, droppedQuotes } = await summariseSession(text, provider, {
      brief: open.brief,
      projectName: open.name,
      themeVocabulary: project.themesExcept(job.sessionId),
      signal,
    });
    // Cancelled while the reply was on its way: it's ignored.
    if (signal.aborted) return;
    const file: SessionSummaryFile = {
      kind: 'describe.summary',
      schemaVersion: SUMMARY_SCHEMA_VERSION,
      sessionId: job.sessionId,
      createdAt: new Date().toISOString(),
      model,
      provider: provider.id,
      transcriptHash: text.transcriptHash,
      briefHash: madeWith,
      droppedQuotes,
      summary,
    };
    await project.saveSessionSummary(job.sessionId, file);
  }

  // --- Starting -----------------------------------------------------------------------------------

  /** Queues a job; `front` puts it right after the running one. */
  function enqueue(job: JobRecord, front: boolean): void {
    stopped.value = null;
    const list = jobs.value.slice();
    const at = front ? list.findIndex((j) => j.status === 'queued') : -1;
    if (at === -1) list.push(job);
    else list.splice(at, 0, job);
    jobs.value = list;
    queueProgress.value = { ...queueProgress.value, total: queueProgress.value.total + 1 };
  }

  /** Another attempt, with the steps the session needs now. What it is for stays: a save alone, or a summary too. */
  function fromFailure(failure: PipelineFailure): JobRecord {
    return {
      sessionId: failure.sessionId,
      title: failure.title,
      kind: failure.kind,
      steps: planSteps(failure.sessionId, failure.kind, failure.steps.includes('summarise')),
      current: null,
      status: 'queued',
      partial: failure.partial,
    };
  }

  /**
   * **Add to project** on Output, after the dialog: save, then, when `summarise` is set, translate if needed and
   * summarise (D62). A failed add does what it was for, whatever `summarise` says. Resolves when the queue is idle
   * again.
   */
  function addCurrentTranscript(options: { summarise: boolean }): Promise<void> {
    const doc = transcript.doc;
    if (!doc || jobs.value.some((j) => j.sessionId === doc.id)) return whenIdle();
    const failure = failures.value.get(doc.id);
    enqueue(
      failure
        ? fromFailure(failure)
        : {
            sessionId: doc.id,
            title: doc.source.fileName,
            kind: 'add',
            steps: planSteps(doc.id, 'add', options.summarise),
            current: null,
            status: 'queued',
            partial: null,
          },
      true,
    );
    pump();
    return whenIdle();
  }

  /**
   * **Summarise**, **Regenerate** and **Summarise all**: queued one after another. Resolves when idle. A summary
   * being edited by hand, or that can't be read, is left alone.
   */
  function summarise(sessionIds: readonly string[]): Promise<void> {
    for (const id of sessionIds) {
      if (jobs.value.some((j) => j.sessionId === id) || isLeftAlone(id)) continue;
      const failure = failures.value.get(id);
      if (failure) {
        enqueue(fromFailure(failure), false);
        continue;
      }
      const session = project.session(id);
      if (!session) continue;
      enqueue(
        {
          sessionId: id,
          title: session.title,
          kind: 'summarise',
          steps: planSteps(id, 'summarise', true),
          current: null,
          status: 'queued',
          partial: null,
        },
        false,
      );
    }
    pump();
    return whenIdle();
  }

  /** Tries the session that failed last (or `sessionId`) again, doing only what it still needs. */
  function resume(sessionId?: string): Promise<void> {
    const id = sessionId ?? lastFailed.value;
    const failure = id ? failures.value.get(id) : undefined;
    if (
      !failure ||
      jobs.value.some((j) => j.sessionId === failure.sessionId) ||
      isLeftAlone(failure.sessionId)
    ) {
      return whenIdle();
    }
    enqueue(fromFailure(failure), true);
    pump();
    return whenIdle();
  }

  /** Aborts the running request and clears the queue. What was saved stays saved; a late reply is ignored. */
  function cancel(): void {
    if (jobs.value.length === 0) return;
    controller?.abort();
    controller = null;
    jobs.value = [];
    progress.value = null;
    gemma.value = null;
    settleIdle();
  }

  // The jobs and failures belong to the project they were made in.
  watch(
    () => project.project?.id,
    (id, before) => {
      if (id === before) return;
      cancel();
      failures.value = new Map();
      lastFailed.value = null;
      stopped.value = null;
    },
  );

  // A failure is over once the session has another summary: a colleague's, or one made on another computer. A hand edit
  // keeps `createdAt` (D60), so it's still the summary that was there.
  watch(
    () => project.sessions,
    () => {
      for (const failure of failures.value.values()) {
        const now = project.session(failure.sessionId)?.summary?.createdAt;
        if (now !== undefined && now !== failure.summaryBefore) setFailure(failure.sessionId, null);
      }
    },
    { flush: 'sync' },
  );

  onScopeDispose(() => {
    controller?.abort();
    unloadGuard.release();
  });

  return {
    current,
    queued,
    isBusy,
    failures,
    stopped,
    queueProgress,
    needsKey,
    summariseAllIds,
    statusOf,
    jobFor,
    failureFor,
    addCurrentTranscript,
    summarise,
    resume,
    cancel,
    whenIdle,
  };
});
