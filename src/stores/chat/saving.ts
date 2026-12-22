// The open chat's file in the project folder (DECISIONS.md D29): saving it after each answer, one save at a time, and as a
// copy when the file is a colleague's or changed elsewhere.
import { ref, shallowRef, watch } from 'vue';
import {
  CHAT_SCHEMA_VERSION,
  chatTitle,
  type ChatAuthor,
  type ChatFile,
  type ChatFileMessage,
  type ChatFileQuestion,
} from '../../domain/chat';
import { FolderError, type FileStat } from '../../storage/folder';
import { sameStat } from '../../storage/projectFiles';
import type { ProjectChat, useProjectStore } from '../project';
import type { useSettingsStore } from '../settings';
import { CHAT_MESSAGES, now, settledMessages, type ChatMessage } from './messages';

/**
 * The open chat's file (D29): its id and what stays the same in it, and the stat it was last saved or read with
 * (`null` before it has a file). Saves for a chat go through its own object, so a save that ends after **New chat**
 * still updates the right file.
 */
interface ChatTarget {
  id: string;
  createdAt: string;
  title: string;
  author: ChatAuthor;
  forkedFrom: string | null;
  stat: FileStat | null;
  /** A save failed; the next one, or a reconnect, tries again. */
  dirty: boolean;
  /**
   * The file as it was opened, `null` for a new chat or a copy. Saves start from it, so fields a newer build wrote
   * are kept (D38).
   */
  opened: ChatFile | null;
}

/** The open chat, as a save reads it. */
export interface SavedState {
  messages(): readonly ChatMessage[];
  /** `undefined` before the first question. */
  sessionKeys(): Readonly<Record<string, string>> | undefined;
}

export function createChatSaver(
  project: Pick<ReturnType<typeof useProjectStore>, 'project' | 'status' | 'here' | 'saveChat'>,
  settings: Pick<ReturnType<typeof useSettingsStore>, 'chatAuthor'>,
  chat: SavedState,
) {
  /** The open chat's id, once it has been saved or was opened; `null` for a new chat. */
  const chatId = ref<string | null>(null);
  /** Who saved the open chat. */
  const owner = shallowRef<ChatAuthor | null>(null);
  /** Why the open chat isn't saved, after a save failed. */
  const saveError = ref<string | null>(null);

  /** An opened chat's messages by id, as they were read: saves, copies too, write them back unchanged (D38). */
  let openedMessages = new Map<string, ChatFileMessage>();
  let target: ChatTarget | null = null;
  let saving: Promise<void> = Promise.resolve();

  /**
   * Writes one version of a chat; on `changed`, as a copy, so nothing is lost. The file's id is taken from `to` now, not
   * when the save was asked for: a save before this one may have made the chat a copy (audit DES-4). The project is the one
   * that was open then: another may be open now.
   */
  async function write(
    to: ChatTarget,
    version: ChatFile,
    asked: ReturnType<typeof project.here>,
  ): Promise<void> {
    const save = () => {
      const { id, createdAt, forkedFrom } = to;
      return project.saveChat({ ...version, id, createdAt, forkedFrom }, to.stat, asked);
    };
    try {
      let saved: ProjectChat;
      try {
        saved = await save();
      } catch (err) {
        if (!(err instanceof FolderError && err.kind === 'changed')) throw err;
        // Someone else's browser wrote this file meanwhile (the same person on another computer). The copy has no file
        // yet, also if writing it fails.
        Object.assign(to, {
          id: crypto.randomUUID(),
          createdAt: now(),
          forkedFrom: to.id,
          stat: null,
        } satisfies Partial<ChatTarget>);
        if (to === target) chatId.value = to.id;
        saved = await save();
      }
      to.stat = saved.stat;
      to.dirty = false;
      if (to === target) saveError.value = null;
    } catch {
      to.dirty = true;
      if (to === target) saveError.value = CHAT_MESSAGES.notSaved;
    }
  }

  /**
   * Saves the open chat as it is now, after any save already under way. A colleague's chat becomes a copy of your
   * own first. Nothing is saved before an answer has ended.
   */
  function persist(): void {
    const kept = settledMessages(chat.messages());
    const current = project.project;
    const sessionKeys = chat.sessionKeys();
    const first = kept.find((m): m is ChatFileQuestion => m.role === 'user');
    if (!first || !current || !sessionKeys) return;
    const author = settings.chatAuthor;
    if (!target || target.author.id !== author.id) {
      target = {
        id: crypto.randomUUID(),
        // A copy of a colleague's chat starts now; a new chat, at its first question.
        createdAt: target ? now() : first.at,
        title: target?.title ?? chatTitle(first.text),
        author,
        forkedFrom: target?.id ?? null,
        stat: null,
        dirty: false,
        opened: null,
      };
      chatId.value = target.id;
      owner.value = author;
    }
    const to = target;
    to.author = author; // Your name may have changed.
    const file: ChatFile = {
      ...to.opened,
      kind: 'describe.chat',
      schemaVersion: CHAT_SCHEMA_VERSION,
      id: to.id,
      projectId: current.id,
      title: to.title,
      createdAt: to.createdAt,
      updatedAt: now(),
      author: { ...to.opened?.author, id: author.id, name: author.name },
      forkedFrom: to.forkedFrom,
      sessionKeys: { ...sessionKeys },
      // A saved message never changes, so the one that was read is written back as it was.
      messages: kept.map((m) => openedMessages.get(m.id) ?? m),
    };
    const asked = project.here();
    saving = saving.then(() => write(to, file, asked));
  }

  /** **Try again** after a save failed. */
  function saveAgain(): Promise<void> {
    persist();
    return saving;
  }

  // Access came back after it was lost: save what couldn't be saved.
  watch(
    () => project.status,
    (status) => {
      if (status === 'ready' && target?.dirty) persist();
    },
  );

  /** Whether `saved`, a version of the open chat, may replace it: its file changed, and nothing here is unsaved. */
  function isNewer(saved: ProjectChat): boolean {
    if (target === null || target.dirty) return false;
    return target.stat === null || !sameStat(target.stat, saved.stat);
  }

  /** The chat on screen is now this saved one. */
  function open({ file, stat }: ProjectChat): void {
    target = {
      id: file.id,
      createdAt: file.createdAt,
      title: file.title,
      author: file.author,
      forkedFrom: file.forkedFrom,
      stat,
      dirty: false,
      opened: file,
    };
    openedMessages = new Map(file.messages.map((m) => [m.id, m]));
    chatId.value = file.id;
    owner.value = file.author;
    saveError.value = null;
  }

  /** The chat on screen is a new one, with no file. A save under way still ends in its own file. */
  function clear(): void {
    openedMessages = new Map();
    target = null;
    chatId.value = null;
    owner.value = null;
    saveError.value = null;
  }

  return { chatId, owner, saveError, persist, saveAgain, isNewer, open, clear };
}
