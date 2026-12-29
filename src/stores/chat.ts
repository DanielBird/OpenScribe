import { defineStore } from 'pinia';
import { computed, onScopeDispose, ref, shallowRef, watch } from 'vue';
import { parseChatCommand, withMentions, type ChatMention } from '../domain/chat';
import { parseAnswer, recheckQuotes } from '../features/agent/answer';
import { askProject } from '../features/agent/ask';
import { compactChat } from '../features/agent/compact';
import { questionForAgent } from '../features/agent/question';
import { getAgentProvider } from '../providers/index';
import {
  estimateCostUsd,
  chatLimitsOf,
  isCatalogProvider,
  projectProviderOf,
} from '../providers/llm/models';
import {
  addUsage,
  NO_USAGE,
  type AgentConversation,
  type AgentProvider,
  type AgentUsage,
} from '../providers/llm/types';
import { createAnswerDraft, type AnswerSoFar } from './chat/draft';
import {
  CHAT_MESSAGES,
  hasNewAnswers,
  messagesFromFile,
  now,
  pastExchanges,
  type ChatAssistantMessage,
  type ChatCompactionMessage,
  type ChatMessage,
} from './chat/messages';
import { createChatRun } from './chat/run';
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
 *
 * A question keeps the sessions it names with `@` beside its text (Phase 49); only the agent gets the note with their
 * keys.
 */
export const useChatStore = defineStore('chat', () => {
  const project = useProjectStore();
  const settings = useSettingsStore();

  const messages = shallowRef<readonly ChatMessage[]>([]);
  /** Frozen at the first question; `null` before it. */
  const model = ref<string | null>(null);
  const frozen = createChatSnapshot(project);
  const { quoteCorpus, newSessionCount, nameable } = frozen;
  const saver = createChatSaver(project, settings, {
    messages: () => messages.value,
    sessionKeys: () => frozen.current.value?.sessionKeys,
  });
  const { chatId, owner, saveError, persist, saveAgain } = saver;
  /** The size of the latest question's first request, in tokens, for the long-chat notice. */
  const lastRequestTokens = ref(0);
  /** Why the last command did nothing; cleared by the next one, or a question. */
  const commandNote = ref<string | null>(null);
  const run = createChatRun();

  /** The latest question's conversation, its tool results included, for `/compact` to summarise. */
  let conversation: AgentConversation | null = null;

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
      lastRequestTokens.value > chatLimitsOf(model.value ?? settings.projectModel).longChatTokens,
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
  function agentFor(frozenModel: string, onGemma: (wait: GemmaWait) => void): AgentProvider {
    const found = llmSetupFor(projectProviderOf(frozenModel), frozenModel, settings, onGemma);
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
    await send(question);
  }

  /** `sent`: the mentions a question had when it failed. Without it they are found in the text. */
  async function send(question: string, sent?: ChatMention[]): Promise<void> {
    const text = question.trim();
    if (text === '' || running.value) return;

    const { corpus, context } = frozen.current.value ?? frozen.take();
    // After the snapshot: a new chat has no keys before it.
    const mentions = sent ?? frozen.mentionsIn(text);
    /** What this answer's quotes are checked against: the transcripts may change while it is written. */
    const quotes = () => quoteCorpus.value ?? corpus;
    const frozenModel = freezeModel();
    const past = pastExchanges(messages.value);

    messages.value = [
      ...messages.value,
      { role: 'user', id: crypto.randomUUID(), text, ...withMentions(mentions), at: now() },
      {
        role: 'assistant',
        id: crypto.randomUUID(),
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

    /** The answer as far as it was written, which may end inside a quote. */
    const partial = ({ text, activity, usage }: AnswerSoFar) => ({
      text,
      blocks: parseAnswer(text, quotes(), { unfinished: true }),
      activity,
      usage,
    });
    const draft = createAnswerDraft((soFar) => replaceLast(partial(soFar)));
    let measured = false;

    await run.start({
      async request({ signal, onGemma }) {
        const agent = agentFor(frozenModel, onGemma);
        // Every question goes on from the earlier questions and answers as text, as an opened chat does (D29, D47).
        return askProject({
          provider: agent,
          corpus,
          context,
          conversation: past.length > 0 ? agent.resume(past) : null,
          question: questionForAgent(text, mentions),
          effort: settings.agentEffort,
          limits: settings.agentLimitsFor(frozenModel),
          signal,
          onEvent: (event) => {
            if (signal.aborted) return;
            // Only the question's first request: the chat so far, without this question's own reading (D47, D48).
            if (event.type === 'usage' && !measured) {
              measured = true;
              const u = event.usage;
              lastRequestTokens.value = u.inputTokens + u.cacheReadTokens + u.cacheWriteTokens;
            }
            draft.onEvent(event);
          },
        });
      },
      ended: draft.end,
      done(result) {
        conversation = result.conversation;
        replaceLast({
          text: result.text,
          blocks: recheckQuotes(result.blocks, quotes()),
          activity: draft.soFar().activity,
          usage: result.usage,
          costUsd: estimateCostUsd(frozenModel, result.usage),
          status: result.stopped === 'limit' ? 'limit' : 'done',
          at: now(),
        });
        persist();
      },
      failed(error) {
        // Text may have streamed before a refusal or a dropped connection: the partial answer goes (Phase 16 Handoff).
        const { activity, usage } = draft.soFar();
        replaceLast({
          text: '',
          blocks: [],
          activity,
          usage,
          costUsd: estimateCostUsd(frozenModel, usage),
          status: 'error',
          error,
        });
      },
      stopped() {
        const soFar = draft.soFar();
        replaceLast({
          ...partial(soFar),
          costUsd: estimateCostUsd(frozenModel, soFar.usage),
          status: 'stopped',
          at: now(),
        });
        persist();
      },
    });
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

    let usage: AgentUsage = NO_USAGE;
    await run.start({
      async request({ signal, onGemma }) {
        const agent = agentFor(frozenModel, onGemma);
        return compactChat({
          provider: agent,
          corpus,
          context,
          conversation,
          // An opened chat has only these (D29); `hasNewAnswers` means there are some.
          history: past,
          focus,
          effort: settings.agentEffort,
          signal,
          // The summary isn't shown as it streams; only its cost is kept.
          onEvent: (event) => {
            if (event.type === 'usage') usage = addUsage(usage, event.usage);
          },
        });
      },
      done(result) {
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
      },
      failed(error) {
        patchCompaction(entryId, {
          usage,
          costUsd: estimateCostUsd(frozenModel, usage),
          status: 'error',
          error,
        });
      },
      stopped() {
        messages.value = messages.value.filter((m) => m.id !== entryId);
      },
    });
  }

  /**
   * Ends the running answer at once: it stays as written so far, and the conversation is as before the question. A
   * running compaction goes, and the conversation is as before it.
   */
  const { stop } = run;

  /** The last question, or compaction, again after an error. */
  async function retry(): Promise<void> {
    const m = last.value;
    if (running.value || m === null || m.role === 'user' || m.status !== 'error') return;
    if (m.role === 'compaction') {
      messages.value = messages.value.slice(0, -1);
      await compact(m.focus);
      return;
    }
    // A failed answer comes right after its question.
    const asked = messages.value[messages.value.length - 2];
    if (asked?.role !== 'user') return;
    messages.value = messages.value.slice(0, -2);
    // Its own mentions, also when it had none: a title may have changed since.
    await send(asked.text, asked.mentions ?? []);
  }

  /** Forgets the conversation, and its snapshot: the next question starts afresh. Saved chats stay saved. */
  function newChat(): void {
    run.cancel();
    messages.value = [];
    model.value = null;
    frozen.clear();
    conversation = null;
    saver.clear();
    commandNote.value = null;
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

  onScopeDispose(() => void run.cancel());

  return {
    messages,
    running,
    model,
    corpus: quoteCorpus,
    newSessionCount,
    nameable,
    modelChanged,
    isLong,
    provider,
    needsKey,
    chatId,
    ownerName,
    saveError,
    commandNote,
    gemma: run.gemma,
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
