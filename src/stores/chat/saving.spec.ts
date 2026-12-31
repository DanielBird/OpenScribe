import 'fake-indexeddb/auto';
import { createPinia, setActivePinia } from 'pinia';
import { describe, expect, it, vi } from 'vitest';
import { shallowReactive } from 'vue';
import type { ChatFile } from '../../domain/chat';
import { EMPTY_BRIEF } from '../../domain/project';
import { createCorpusReader } from '../../features/agent/corpus';
import { NO_USAGE } from '../../providers/llm/types';
import { FolderError, type FileStat } from '../../storage/folder';
import { handleFor, folderMocks, pickNext, resetFolderMocks } from '../../testing/folderMocks';
import { memoryFolder } from '../../testing/memoryFolder';
import {
  makeChatFile,
  projectFiles,
  withFutureChatFields,
  SAVED_MODEL,
} from '../../testing/projectSeed';
import { useProjectStore, type ProjectChat } from '../project';
import { messagesFromFile, type ChatMessage } from './messages';
import { createChatSaver } from './saving';

// The browser side of storage/folder.ts is replaced: a "handle" here carries the MemoryFolder it opens.
vi.mock('../../storage/folder', async (importOriginal) =>
  (await import('../../testing/folderMocks')).mockFolderModule(await importOriginal()),
);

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
    model: SAVED_MODEL.id,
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
    here: () => null,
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

  it("a copy of a colleague's chat keeps the sessions named in its questions", async () => {
    const { files, saver, show } = setUp();
    const mentions = [{ key: 's1', label: 'P01' }];
    const theirs = makeChatFile();
    theirs.messages[0] = { role: 'user', id: 'theirs-q1', text: 'And @P01?', at: AT, mentions };
    const file = withFutureChatFields(theirs);
    saver.open({ file, name: 'theirs.chat.json', stat: { size: 1, lastModified: 1 } });
    show(...messagesFromFile(file, createCorpusReader([], new Map())), ...exchange(2));
    await saver.saveAgain();

    const copy = files.get(saver.chatId.value!)!.file;
    expect(copy.forkedFrom).toBe(file.id);
    expect(copy.messages.slice(0, 2)).toStrictEqual(file.messages);
    expect(copy.messages[2]).not.toHaveProperty('mentions');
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

describe('a save that waited while its project was closed', () => {
  it.each(['another project opened', 'Clear saved data'] as const)(
    'still ends in its own project (%s)',
    async (how) => {
      setActivePinia(createPinia());
      resetFolderMocks();
      const a = memoryFolder('A', projectFiles([]));
      const b = memoryFolder('B', projectFiles([], { id: 'project-b', name: 'B' }));
      folderMocks.stored = { handle: handleFor(a), projectName: 'A' };
      folderMocks.permission = 'granted';
      const project = useProjectStore();
      await project.init();
      let messages = exchange(1);
      const saver = createChatSaver(
        project,
        { chatAuthor: ME },
        { messages: () => messages, sessionKeys: () => ({}) },
      );

      const release = a.holdWrites();
      saver.persist();
      await vi.waitFor(() => expect(a.writes).toHaveLength(1));
      messages = [...messages, ...exchange(2)];
      const saved = saver.saveAgain();
      if (how === 'Clear saved data') await project.forget();
      else {
        pickNext(b);
        await project.openProject();
      }
      saver.clear();
      release();
      await saved;

      const chats = a.paths().filter((path) => path.startsWith('chats/'));
      expect(chats).toHaveLength(1);
      expect((JSON.parse(a.text(chats[0]!)!) as ChatFile).messages).toHaveLength(4);
      expect(b.writes).toEqual([]);
      expect(project.chats).toEqual([]);
    },
  );
});
