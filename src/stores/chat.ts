import { defineStore } from 'pinia';
import { computed, onScopeDispose, ref, shallowRef, watch } from 'vue';
import { parseChatCommand } from '../domain/chat';
import { parseAnswer, recheckQuotes } from '../features/agent/answer';
import { askProject } from '../features/agent/ask';
import { compactChat } from '../features/agent/compact';
import { AGENT_LIMITS } from '../features/agent/limits';
import { getAgentProvider } from '../providers/index';
import {
  estimateCostUsd,
  isCatalogProvider,
  LOCAL_MODEL,
  projectProviderOf,
} from '../providers/llm/models';
import {
  addUsage,
  NO_USAGE,
  type AgentConversation,
  type AgentProvider,
  type AgentEvent,
  type AgentUsage,
} from '../providers/llm/types';
import {
  CHAT_MESSAGES,
  chatError,
  hasNewAnswers,
  messagesFromFile,
  now,
  pastExchanges,
  type ChatActivity,
  type ChatAssistantMessage,
  type ChatCompactionMessage,
  type ChatMessage,
} from './chat/messages';
import { createChatSaver } from './chat/saving';
import { createChatSnapshot } from './chat/snapshot';
import { llmMissingError, llmSetupFor } from './llmRequest';
import type { GemmaWait } from './localModel';
import { useProjectStore, type ProjectChat } from './project';
import { useSettingsStore } from './settings';

export {
  CHAT_MESSAGES,
  type ChatActivity,
  type ChatAssistantMessage,
  type ChatCompactionMessage,
  type ChatMessage,
  type ChatUserMessage,
} from './chat/messages';

/**
 * The project chat (Phase 17): one conversation with the project agent. The model (and so its provider), the sessions and the brief are frozen at the first question, so the cached context and the session keys
 * stay the same for the whole chat. Streamed text is parsed into blocks at most once per animation frame.
 *
 * Each question starts from the earlier questions and answers as text (D47): their tool results and thinking stay
 * behind, so a follow-up doesn't re-read every earlier question's reading.
 *
 * Chats are saved in the project folder (D29) after each answer that ends, and saved ones can be opened again. An
 * opened chat goes on from its questions and answers as text, with its session keys kept. Asking in a colleague's
 * chat saves a copy of your own, so each file has one writer.
 *
 * `/compact` (D33) has the agent summarise the conversation; the questions after it start from the summary. The
 * messages stay on screen and in the file, with the compaction among them.
 */
export const useChatStore = defineStore('chat', () => {
  const project = useProjectStore();
  const settings = useSettingsStore();

  const messages = shallowRef<readonly ChatMessage[]>([]);
  /** Frozen at the first question; `null` before it. */
  const model = ref<string | null>(null);
  const frozen = createChatSnapshot(project);
  const { quoteCorpus, newSessionCount } = frozen;
  const saver = createChatSaver(project, settings, {
    messages: () => messages.value,
    sessionKeys: () => frozen.current.value?.sessionKeys,
  });
  const { chatId, owner, saveError, persist, saveAgain } = saver;
  /** The size of the latest question's first request, in tokens, for the long-chat notice. */
  const lastRequestTokens = ref(0);
  /** Why the last command did nothing; cleared by the next one, or a question. */
  const commandNote = ref<string | null>(null);
  /** While a Gemma request waits for the model to load or for another request (Phase 40, decision 13). */
  const gemma = ref<GemmaWait>(null);

  /** The latest question's conversation, its tool results included, for `/compact` to summarise. */
  let conversation: AgentConversation | null = null;
  let controller: AbortController | null = null;
  let lastQuestion = '';
  /**
   * Ends the running answer as stopped, keeping what was written, or takes the running compaction away. Set while
   * either runs.
   */
  let stopDraft: (() => void) | null = null;

  const last = computed(() => messages.value[messages.value.length - 1] ?? null);
  /** An answer or a compaction is running. */
  const running = computed(() => {
    const m = last.value;
    return (
      (m?.role === 'assistant' && m.status === 'streaming') ||
      (m?.role === 'compaction' && m.status === 'running')
    );
  });

  /** The provider of the chat's model, or of the project model for a new chat (DECISIONS.md D26). */
  const provider = computed(() => projectProviderOf(model.value ?? settings.projectModel));
  /** The project model isn't the chat's any more: it applies to the next chat. */
  const modelChanged = computed(
    () => model.value !== null && model.value !== settings.projectModel,
  );
  /** The chat is long for its model: Gemma's context is far smaller (Phase 40, decision 6). */
  const isLong = computed(
    () =>
      lastRequestTokens.value >
      (provider.value === 'local' ? LOCAL_MODEL.longChatTokens : AGENT_LIMITS.longChatTokens),
  );
  /** The colleague whose chat is open, or `null` for your own or a new one. Asking saves a copy as yours. */
  const ownerName = computed(() => {
    const o = owner.value;
    return o && o.id !== settings.chatAuthor.id ? o.name : null;
  });

  /**
   * The provider's key is missing, or the last answer or compaction said it doesn't work. Gemma has no key, and what is
   * wrong with Foundry is put right in Settings.
   */
  const needsKey = computed(() => {
    const p = provider.value;
    if (!isCatalogProvider(p)) return false;
    if (settings.llmMissing(p, model.value ?? settings.projectModel) === 'key') return true;
    const m = last.value;
    return m !== null && m.role !== 'user' && m.status === 'error' && m.error?.kind === 'auth';
  });

  /** The agent for the chat's model, with Settings as they are now. Throws what its provider still needs. */
  function agentFor(frozenModel: string, isCurrent: () => boolean): AgentProvider {
    const found = llmSetupFor(projectProviderOf(frozenModel), frozenModel, settings, (wait) => {
      if (isCurrent()) gemma.value = wait;
    });
    if (found.missing) throw llmMissingError(found, 'validation');
    return getAgentProvider(found.setup);
  }

  /**
   * The chat's model, frozen now if it has none. One that Foundry can't run yet isn't frozen: `agentFor` refuses the
   * request, and **Try again** takes the model chosen meanwhile.
   */
  function freezeModel(): string {
    const next = settings.projectModel;
    if (settings.llmMissing(projectProviderOf(next), next) !== 'setup') model.value ??= next;
    return model.value ?? next;
  }

  // A transcript was edited, translated or removed: the quotes on screen are checked again.
  watch(quoteCorpus, (corpus) => {
    if (!corpus) return;
    messages.value = messages.value.map((m) => {
      if (m.role === 'user') return m;
      const blocks = recheckQuotes(m.blocks, corpus);
      return blocks === m.blocks ? m : { ...m, blocks };
    });
  });

  /** Replaces the last message (the answer being written). */
  function replaceLast(patch: Partial<ChatAssistantMessage>): void {
    const list = messages.value;
    const answer = list[list.length - 1];
    if (answer?.role !== 'assistant') return;
    messages.value = [...list.slice(0, -1), { ...answer, ...patch }];
  }

  /** Replaces the compaction with this id. */
  function patchCompaction(id: string, patch: Partial<ChatCompactionMessage>): void {
    messages.value = messages.value.map((m) =>
      m.id === id && m.role === 'compaction' ? { ...m, ...patch } : m,
    );
  }

  // --- Asking -------------------------------------------------------------------------------------

  /** What the question box sent: a command (`/compact`, D33) or a question. */
  async function submit(text: string): Promise<void> {
    commandNote.value = null;
    const command = parseChatCommand(text);
    if (command) await compact(command.focus);
    else await ask(text);
  }

  async function ask(question: string): Promise<void> {
    const text = question.trim();
    if (text === '' || running.value) return;

    const { corpus, context } = frozen.current.value ?? frozen.take();
    /** What this answer's quotes are checked against: the transcripts may change while it is written. */
    const quotes = () => quoteCorpus.value ?? corpus;
    const frozenModel = freezeModel();
    lastQuestion = text;
    const past = pastExchanges(messages.value);

    const answerId = crypto.randomUUID();
    messages.value = [
      ...messages.value,
      { role: 'user', id: crypto.randomUUID(), text, at: now() },
      {
        role: 'assistant',
        id: answerId,
        text: '',
        blocks: [],
        activity: [],
        usage: NO_USAGE,
        costUsd: null,
        status: 'streaming',
        error: null,
        model: frozenModel,
      },
    ];

    const ctrl = new AbortController();
    controller = ctrl;
    const isCurrent = () => controller === ctrl && !ctrl.signal.aborted;

    // The answer so far; published at most once per frame.
    let draft = '';
    let activity: ChatActivity[] = [];
    let usage: AgentUsage = NO_USAGE;
    let measured = false;
    let frame: number | null = null;

    const flush = () => {
      if (frame !== null) cancelAnimationFrame(frame);
      frame = null;
      if (!isCurrent() || last.value?.id !== answerId) return;
      replaceLast({
        text: draft,
        blocks: parseAnswer(draft, quotes(), { unfinished: true }),
        activity,
        usage,
      });
    };
    const schedule = () => {
      frame ??= requestAnimationFrame(flush);
    };
    stopDraft = () => {
      if (frame !== null) cancelAnimationFrame(frame);
      frame = null;
      replaceLast({
        text: draft,
        blocks: parseAnswer(draft, quotes(), { unfinished: true }),
        activity,
        usage,
        costUsd: estimateCostUsd(frozenModel, usage),
        status: 'stopped',
        at: now(),
      });
      persist();
    };

    const onEvent = (event: AgentEvent) => {
      if (!isCurrent()) return;
      if (event.type === 'text') draft += event.delta;
      // A request sent again: what its failed reply streamed goes, so Stop never saves it twice (audit BUG-5).
      else if (event.type === 'retry')
        draft = draft.slice(0, Math.max(0, draft.length - event.discard));
      else if (event.type === 'tool')
        activity = [
          ...activity,
          { tool: event.name, line: event.activity, isError: event.isError },
        ];
      else {
        usage = addUsage(usage, event.usage);
        // Only the question's first request: the chat so far, without this question's own reading (D47, D48).
        if (!measured) {
          measured = true;
          const u = event.usage;
          lastRequestTokens.value = u.inputTokens + u.cacheReadTokens + u.cacheWriteTokens;
        }
      }
      schedule();
    };

    try {
      const agent = agentFor(frozenModel, isCurrent);
      // Every question goes on from the earlier questions and answers as text, as an opened chat does (D29, D47).
      const result = await askProject({
        provider: agent,
        corpus,
        context,
        conversation: past.length > 0 ? agent.resume(past) : null,
        question: text,
        effort: settings.agentEffort,
        limits: settings.agentLimitsFor(frozenModel),
        signal: ctrl.signal,
        onEvent,
      });
      if (!isCurrent()) return;
      if (frame !== null) cancelAnimationFrame(frame);
      frame = null;
      conversation = result.conversation;
      replaceLast({
        text: result.text,
        blocks: recheckQuotes(result.blocks, quotes()),
        activity,
        usage: result.usage,
        costUsd: estimateCostUsd(frozenModel, result.usage),
        status: result.stopped === 'limit' ? 'limit' : 'done',
        at: now(),
      });
      persist();
    } catch (err) {
      if (!isCurrent()) return;
      if (frame !== null) cancelAnimationFrame(frame);
      frame = null;
      // Text may have streamed before a refusal or a dropped connection: the partial answer goes (Phase 16 Handoff).
      replaceLast({
        text: '',
        blocks: [],
        activity,
        usage,
        costUsd: estimateCostUsd(frozenModel, usage),
        status: 'error',
        error: chatError(err),
      });
    } finally {
      if (controller === ctrl) {
        controller = null;
        stopDraft = null;
        gemma.value = null;
      }
    }
  }

  /**
   * `/compact` (D33): the agent summarises the conversation, and the chat goes on from the summary alone. On an error
   * or **Stop** the conversation is as it was.
   */
  async function compact(focus = ''): Promise<void> {
    if (running.value) return;
    const opened = frozen.current.value;
    if (!opened || !hasNewAnswers(messages.value)) {
      commandNote.value = CHAT_MESSAGES.nothingToCompact;
      return;
    }
    const { corpus, context } = opened;
    const frozenModel = freezeModel();
    const past = pastExchanges(messages.value);

    const entryId = crypto.randomUUID();
    messages.value = [
      ...messages.value,
      {
        role: 'compaction',
        id: entryId,
        summary: '',
        blocks: [],
        focus,
        usage: NO_USAGE,
        costUsd: null,
        status: 'running',
        error: null,
        model: frozenModel,
      },
    ];

    const ctrl = new AbortController();
    controller = ctrl;
    const isCurrent = () => controller === ctrl && !ctrl.signal.aborted;
    let usage: AgentUsage = NO_USAGE;
    stopDraft = () => {
      messages.value = messages.value.filter((m) => m.id !== entryId);
    };

    try {
      const agent = agentFor(frozenModel, isCurrent);
      // An opened chat goes on from its questions and answers (D29); `hasNewAnswers` means there are some.
      conversation ??= agent.resume(past);
      const result = await compactChat({
        provider: agent,
        corpus,
        context,
        conversation,
        focus,
        effort: settings.agentEffort,
        signal: ctrl.signal,
        // The summary isn't shown as it streams; only its cost is kept.
        onEvent: (event) => {
          if (isCurrent() && event.type === 'usage') usage = addUsage(usage, event.usage);
        },
      });
      if (!isCurrent()) return;
      conversation = result.conversation;
      // The next request is small again, and its size will say so.
      lastRequestTokens.value = 0;
      patchCompaction(entryId, {
        summary: result.summary,
        blocks: parseAnswer(result.summary, quoteCorpus.value ?? corpus),
        usage: result.usage,
        costUsd: estimateCostUsd(frozenModel, result.usage),
        status: 'done',
        at: now(),
      });
      persist();
    } catch (err) {
      if (!isCurrent()) return;
      patchCompaction(entryId, {
        usage,
        costUsd: estimateCostUsd(frozenModel, usage),
        status: 'error',
        error: chatError(err),
      });
    } finally {
      if (controller === ctrl) {
        controller = null;
        stopDraft = null;
        gemma.value = null;
      }
    }
  }

  /**
   * Ends the running answer at once: it stays as written so far, and the conversation is as before the question. A
   * running compaction goes, and the conversation is as before it.
   */
  function stop(): void {
    if (!controller) return;
    const finish = stopDraft;
    controller.abort();
    controller = null;
    stopDraft = null;
    gemma.value = null;
    finish?.();
  }

  /** The last question, or compaction, again after an error. */
  async function retry(): Promise<void> {
    const m = last.value;
    if (running.value || m === null || m.role === 'user' || m.status !== 'error') return;
    if (m.role === 'compaction') {
      messages.value = messages.value.slice(0, -1);
      await compact(m.focus);
      return;
    }
    if (!lastQuestion) return;
    messages.value = messages.value.slice(0, -2);
    await ask(lastQuestion);
  }

  /** Forgets the conversation, and its snapshot: the next question starts afresh. Saved chats stay saved. */
  function newChat(): void {
    controller?.abort();
    controller = null;
    stopDraft = null;
    gemma.value = null;
    messages.value = [];
    model.value = null;
    frozen.clear();
    conversation = null;
    saver.clear();
    commandNote.value = null;
    lastQuestion = '';
    lastRequestTokens.value = 0;
  }

  /**
   * Opens a saved chat (D29): its messages, with the quotes checked again against the sessions as they are now, and
   * its session keys kept. Its next question sends the earlier ones back as text: from its latest summary, if it was
   * compacted (D33).
   *
   * Opening the open chat again reads it again when its file changed meanwhile (a colleague's rescan, audit BUG-9),
   * unless an answer is running or a save failed: then what's on screen stays, since its file doesn't have it all.
   */
  function open(chat: ProjectChat): void {
    if (chatId.value === chat.file.id && (running.value || !saver.isNewer(chat))) return;
    newChat();
    const { file } = chat;
    saver.open(chat);
    messages.value = messagesFromFile(file, frozen.take(file.sessionKeys).corpus);
  }

  // A chat belongs to the project it was started in.
  watch(
    () => project.project?.id,
    (id, before) => {
      if (id !== before) newChat();
    },
  );

  onScopeDispose(() => controller?.abort());

  return {
    messages,
    running,
    model,
    corpus: quoteCorpus,
    newSessionCount,
    modelChanged,
    isLong,
    provider,
    needsKey,
    chatId,
    ownerName,
    saveError,
    commandNote,
    gemma,
    submit,
    ask,
    compact,
    retry,
    stop,
    newChat,
    open,
    saveAgain,
  };
});
