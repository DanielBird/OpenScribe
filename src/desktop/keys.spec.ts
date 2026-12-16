import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createTauriKeyBridge, KeyBridgeError } from './keys';

// What Rust answers, faked (src-tauri/src/keys/commands.rs).
const ipc = vi.hoisted(() => ({
  invokeCommand: vi.fn<(command: string, args?: Record<string, unknown>) => Promise<unknown>>(),
}));
vi.mock('./ipc', () => ({ invokeCommand: ipc.invokeCommand }));

const KEY = 'test-key-secret';

/** The reply that Rust's own test expects (`the_page_gets_the_shapes_it_reads` in vault.rs). Keep the two the same. */
const reply = () => ({
  blocked: false,
  keys: {
    elevenlabs: { state: 'none' },
    claude: { state: 'known', key: 'test-key-c', remember: true, saved: true },
    gemini: { state: 'unread', code: 13 },
    foundry: { state: 'known', key: 'test-key-f', remember: false, saved: true },
  },
});

const bridge = createTauriKeyBridge();

/** The error `call` rejects with. */
async function failure(call: Promise<unknown>): Promise<KeyBridgeError> {
  const error = await call.then(
    () => null,
    (cause: unknown) => cause,
  );
  expect(error).toBeInstanceOf(KeyBridgeError);
  return error as KeyBridgeError;
}

beforeEach(() => {
  ipc.invokeCommand.mockReset().mockResolvedValue(null);
});

describe('load', () => {
  it('gives each provider’s key as Rust sent it', async () => {
    ipc.invokeCommand.mockResolvedValue(reply());
    const { blocked, keys } = await bridge.load();
    expect(ipc.invokeCommand.mock.calls).toEqual([['keys_load']]);
    expect(blocked).toBe(false);
    expect(Object.fromEntries(keys)).toEqual(reply().keys);
  });

  it('says when Credential Manager is blocked, and when a key isn’t saved yet', async () => {
    const unsaved = { state: 'known', key: KEY, remember: true, saved: false };
    ipc.invokeCommand.mockResolvedValue({ blocked: true, keys: { foundry: unsaved } });
    const { blocked, keys } = await bridge.load();
    expect(blocked).toBe(true);
    expect(keys.get('foundry')).toEqual(unsaved);
  });

  it('says when a forgotten key’s entry is still there', async () => {
    const undeleted = { state: 'undeleted', code: 5 };
    ipc.invokeCommand.mockResolvedValue({ blocked: false, keys: { claude: undeleted } });
    const { keys } = await bridge.load();
    expect(keys.get('claude')).toEqual(undeleted);
  });

  it.each([
    ['an unknown state', { state: 'locked' }],
    ['no choice', { state: 'known', key: KEY, saved: true }],
    ['a key that isn’t text', { state: 'known', key: 5, remember: true, saved: true }],
    ['a code that isn’t a number', { state: 'unread', code: 'x' }],
    ['nothing', null],
  ])('takes an entry with %s as unread, and still loads the others', async (_name, entry) => {
    const sent = reply();
    ipc.invokeCommand.mockResolvedValue({ ...sent, keys: { ...sent.keys, claude: entry } });
    const { keys } = await bridge.load();
    expect(Object.fromEntries(keys)).toEqual({
      ...sent.keys,
      claude: { state: 'unread', code: 13 },
    });
  });

  it.each([
    ['nothing', null],
    ['text', KEY],
    ['no blocked', { keys: reply().keys }],
    ['no keys', { blocked: false }],
    ['keys in a list', { blocked: false, keys: [KEY] }],
  ])('fails when the reply is unreadable: %s', async (_name, sent) => {
    ipc.invokeCommand.mockResolvedValue(sent);
    expect(await failure(bridge.load())).toMatchObject({ kind: 'load', code: 13 });
  });

  it('fails when the command does', async () => {
    ipc.invokeCommand.mockRejectedValue('the keys couldn’t be read');
    expect(await failure(bridge.load())).toMatchObject({ kind: 'load', code: 31 });
  });
});

describe('save and forget', () => {
  it('send what the commands take, with the key unchanged', async () => {
    await expect(bridge.save('foundry', ` ${KEY}é `, true)).resolves.toBeUndefined();
    await bridge.save('claude', KEY, false);
    await expect(bridge.forget('gemini')).resolves.toBeUndefined();
    expect(ipc.invokeCommand.mock.calls).toEqual([
      ['keys_save', { provider: 'foundry', key: ` ${KEY}é `, remember: true }],
      ['keys_save', { provider: 'claude', key: KEY, remember: false }],
      ['keys_forget', { provider: 'gemini' }],
    ]);
  });

  it.each([
    { kind: 'save', code: 1783 },
    { kind: 'forget', code: 5 },
    { kind: 'blocked', code: 1312 },
    { kind: 'blocked', code: 0 },
  ])('a save passes on why it failed: $kind, $code', async (thrown) => {
    ipc.invokeCommand.mockRejectedValue(thrown);
    expect(await failure(bridge.save('foundry', KEY, true))).toMatchObject(thrown);
  });

  it('forgetting passes on why it failed', async () => {
    ipc.invokeCommand.mockRejectedValue({ kind: 'forget', code: 5 });
    expect(await failure(bridge.forget('foundry'))).toMatchObject({ kind: 'forget', code: 5 });
  });

  it.each([
    ['Tauri’s text', 'invalid args `provider` for command `keys_save`'],
    ['an Error', new Error('no such command')],
    ['an unknown kind', { kind: 'disk', code: 5 }],
    ['no code', { kind: 'blocked' }],
    ['nothing', null],
  ])('anything else is the command’s own failure: %s', async (_name, thrown) => {
    ipc.invokeCommand.mockRejectedValue(thrown);
    const saving = await failure(bridge.save('foundry', KEY, true));
    expect(saving).toMatchObject({ kind: 'save', code: 31 });
    const forgetting = await failure(bridge.forget('foundry'));
    expect(forgetting).toMatchObject({ kind: 'forget', code: 31 });
  });
});

describe('a key', () => {
  const METHODS = ['log', 'info', 'debug', 'warn', 'error'] as const;

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('is never in an error or the console', async () => {
    const consoles = METHODS.map((name) => vi.spyOn(console, name).mockImplementation(() => {}));
    const errors: KeyBridgeError[] = [];
    for (const sent of [KEY, { blocked: KEY, keys: {} }, { blocked: false, keys: KEY }]) {
      ipc.invokeCommand.mockResolvedValue(sent);
      errors.push(await failure(bridge.load()));
    }
    for (const thrown of [
      KEY,
      new Error(KEY),
      { kind: KEY, code: 5 },
      { kind: 'save', code: KEY },
    ]) {
      ipc.invokeCommand.mockRejectedValue(thrown);
      errors.push(await failure(bridge.load()));
      errors.push(await failure(bridge.save('foundry', KEY, true)));
      errors.push(await failure(bridge.forget('foundry')));
    }
    for (const error of errors) {
      expect(`${error} ${error.stack} ${JSON.stringify(error)}`).not.toContain(KEY);
      expect(error.cause).toBeUndefined();
    }
    for (const spy of consoles) expect(spy).not.toHaveBeenCalled();
  });
});
