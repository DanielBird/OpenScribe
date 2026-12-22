import { describe, expect, it, vi } from 'vitest';
import { shallowReactive } from 'vue';
import type { ChatFile } from '../../domain/chat';
import { EMPTY_BRIEF } from '../../domain/project';
import { NO_USAGE } from '../../providers/llm/types';
import { FolderError, type FileStat } from '../../storage/folder';
import { makeChatFile } from '../../testing/projectSeed';
import type { ProjectChat } from '../project';
import type { ChatMessage } from './messages';
import { createChatSaver } from './saving';

const ME = { id: 'me', name: 'Amber Heron' };
const AT = '2026-12-22T10:00:00.000Z';
const changed = () => new FolderError('changed', 'Changed.');

const exchange = (n: number): ChatMessage[] => [
  { role: 'user', id: `q${n}`, text: `Question ${n}`, at: AT },
  {
    role: 'assistant',
    id: `a${n}`,
    text: `Answer ${n}`,
    blocks: [],
    activity: [],
    usage: NO_USAGE,
    costUsd: 0,
    status: 'done',
    error: null,
    at: AT,
    model: 'claude-sonnet-5-5',
  },
];

/**
 * A saver on a folder that keeps files by chat id and checks stats as the real one does. `failNext` makes the next
 * writes that would have worked fail.
 */
function setUp() {
  const files = new Map<string, { file: ChatFile; stat: FileStat }>();
  let n = 0;
  let failNext = 0;
  const put = (file: ChatFile): FileStat => {
    n++;
    const stat = { size: n, lastModified: n };
    files.set(file.id, { file, stat });
    return stat;
  };
  const saveChat = vi.fn(
    async (file: ChatFile, expected: FileStat | null): Promise<ProjectChat> => {
      await Promise.resolve();
      if ((files.get(file.id)?.stat.size ?? null) !== (expected?.size ?? null)) throw changed();
      if (failNext > 0) {
        failNext--;
        throw new FolderError('io', 'Failed.');
      }
      return { file, name: `${file.id}.chat.json`, stat: put(file) };
    },
  );
  let messages: ChatMessage[] = [];
  const project = shallowReactive({
    project: {
      kind: 'describe.project' as const,
      schemaVersion: 1 as const,
      id: 'project-1',
      name: 'Hearing at home',
      createdAt: AT,
      updatedAt: AT,
      brief: EMPTY_BRIEF,
    },
    status: 'ready' as const,
    saveChat,
  });
  const saver = createChatSaver(
    project,
    { chatAuthor: ME },
    { messages: () => messages, sessionKeys: () => ({ 'session-1': 's1' }) },
  );
  /** Opens my own chat from the folder, which another computer then saves again. */
  const openThenChange = () => {
    const file = makeChatFile({ author: ME, messages: [] });
    saver.open({ file, name: 'mine.chat.json', stat: put(file) });
    put(file);
    return file;
  };
  return {
    files,
    saver,
    saveChat,
    openThenChange,
    show: (...list: ChatMessage[]) => void (messages = list),
    fail: (times: number) => void (failNext = times),
  };
}

describe('createChatSaver', () => {
  it('saves one version after another in the same file', async () => {
    const { files, saver, show } = setUp();
    show(...exchange(1));
    saver.persist();
    show(...exchange(1), ...exchange(2));
    await saver.saveAgain();
    expect(files.size).toBe(1);
    expect(files.get(saver.chatId.value!)?.file.messages).toHaveLength(4);
  });

  it('makes one copy when two saves were waiting and the file changed elsewhere (audit DES-4)', async () => {
    const { files, saver, openThenChange, show } = setUp();
    const original = openThenChange();
    show(...exchange(1));
    saver.persist();
    show(...exchange(1), ...exchange(2));
    await saver.saveAgain();

    expect([...files.keys()]).toEqual([original.id, saver.chatId.value]);
    const copy = files.get(saver.chatId.value!)!.file;
    expect(copy.forkedFrom).toBe(original.id);
    expect(copy.messages).toHaveLength(4);
  });

  it('a copy that failed to save is the same copy on Try again (audit DES-4)', async () => {
    const { files, saver, openThenChange, show, fail } = setUp();
    const original = openThenChange();
    show(...exchange(1));
    fail(1);
    await saver.saveAgain();
    expect(saver.saveError.value).not.toBeNull();
    const copyId = saver.chatId.value;

    await saver.saveAgain();
    expect(saver.saveError.value).toBeNull();
    expect(saver.chatId.value).toBe(copyId);
    expect([...files.keys()]).toEqual([original.id, copyId]);
    expect(files.get(copyId!)?.file.forkedFrom).toBe(original.id);
  });

  it('a save that ends after New chat leaves the new chat alone', async () => {
    const { files, saver, show } = setUp();
    show(...exchange(1));
    const saved = saver.saveAgain();
    const id = saver.chatId.value!;
    saver.clear();
    await saved;
    expect(files.has(id)).toBe(true);
    expect(saver.chatId.value).toBeNull();
  });
});
