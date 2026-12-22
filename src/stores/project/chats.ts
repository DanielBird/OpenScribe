// The saved chats of the open project, in `chats/` (DECISIONS.md D29).
import { shallowRef, ref } from 'vue';
import type { ChatFile } from '../../domain/chat';
import { listChatFiles, readChatFile, writeChatFile } from '../../storage/chatFiles';
import type { FileStat, ProjectFolder } from '../../storage/folder';
import { sameStat } from '../../storage/projectFiles';
import { groupChats, type KnownChat } from './grouping';
import { isPermissionError, messageOf, sameProblems } from './messages';
import type { ProjectAccess, ProjectConnection } from './openProject';
import type { FileProblem, ProjectChat } from './types';

export function createChatRepository(access: ProjectAccess) {
  /** The saved chats, newest activity first, and the chat files that couldn't be read. */
  const chats = shallowRef<ProjectChat[]>([]);
  const chatProblems = shallowRef<FileProblem[]>([]);
  /** Whether the chats have been read since the project opened, so "No chats yet" isn't shown too soon. */
  const chatsLoaded = ref(false);
  /** Chat files read or written so far, by file name. */
  let knownChats = new Map<string, KnownChat>();

  function clear(): void {
    knownChats = new Map();
    chats.value = [];
    chatProblems.value = [];
    chatsLoaded.value = false;
  }

  /**
   * Reads the chat files that are new or changed since the last look, one at a time, and publishes the list. A lost
   * permission is passed on. If Describe saved a chat meanwhile, nothing is published and a rescan follows.
   */
  async function scan(f: ProjectFolder, stale: () => boolean): Promise<void> {
    const writesAtStart = access.writeCount();
    const files = await listChatFiles(f);
    if (stale()) return;
    const next = new Map<string, KnownChat>();
    const failed: FileProblem[] = [];
    for (const info of files) {
      const prior = knownChats.get(info.name);
      if (prior && sameStat(prior.stat, info.stat)) {
        next.set(info.name, prior);
        continue;
      }
      try {
        const { file, stat } = await readChatFile(f, info.name);
        next.set(info.name, { file, stat, conflictCopy: info.conflictCopy });
      } catch (err) {
        if (isPermissionError(err)) throw err;
        failed.push({ file: info.name, message: messageOf(err) });
      }
      if (stale()) return;
    }
    if (access.writeCount() !== writesAtStart) {
      access.scheduleRefresh();
      return;
    }
    const unchanged =
      chatsLoaded.value &&
      next.size === knownChats.size &&
      [...next].every(([name, chat]) => knownChats.get(name) === chat) &&
      sameProblems(failed, chatProblems.value);
    knownChats = next;
    chatsLoaded.value = true;
    if (unchanged) return;
    chatProblems.value = failed;
    chats.value = groupChats(next);
  }

  /**
   * Saves a chat to its file in `chats/` (D29). `expected` is `null` for a chat that has no file yet, or the stat it
   * was last saved with: `changed` if the file isn't as it was. A save that had to wait gives the project it was asked for
   * in as `asked` (the store's `here()` at the time), and is written there, whatever is open by now.
   */
  async function saveChat(
    file: ChatFile,
    expected: FileStat | null,
    asked: ProjectConnection | null = null,
  ): Promise<ProjectChat> {
    const p = access.ready(asked);
    try {
      const { name, stat } = await writeChatFile(p.folder, file, expected);
      if (access.isCurrent(p)) {
        access.noteWrite();
        knownChats = new Map(knownChats).set(name, { file, stat, conflictCopy: false });
        chats.value = groupChats(knownChats);
      } else {
        access.scheduleRefresh();
      }
      return { file, name, stat };
    } catch (err) {
      access.fail(err, p);
    }
  }

  return { chats, chatProblems, chatsLoaded, clear, scan, saveChat };
}
