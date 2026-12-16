// Test only: the desktop app's key commands, with the rules of src-tauri/src/keys/vault.rs. Keep the two the same.
// Entries stay after `restart()`, and memory doesn't: a new page on the same fake is F5.
import {
  KeyBridgeError,
  type KeyBridge,
  type KeyBridgeErrorKind,
  type LoadedKey,
} from '../desktop/keys';

const PROVIDERS = ['elevenlabs', 'claude', 'gemini', 'foundry'];
const NO_SUCH_LOGON_SESSION = 1312;

type Call = 'read' | 'write' | 'delete';
type Held = { key: string; remember: boolean } | { undeleted: number };

export interface FakeKeyBridge extends KeyBridge {
  /** Credential Manager's entries, by provider. */
  entries: Map<string, string>;
  /** What Rust has in memory, by provider. */
  memory: Map<string, Held>;
  /** Credential Manager is blocked: `load` already says so, or only a `save` finds out. */
  blocked: false | 'load' | 'save';
  /** Each command in order: `load`, `save foundry test-key ticked`, `forget foundry`. */
  calls: string[];
  /** The most commands that were open at once for one provider. */
  mostAtOnce: number;
  /** Replaces `load`'s whole answer. */
  loads: KeyBridge['load'] | null;
  /** Makes `call` fail for `provider`, until `works`. */
  fails(call: Call, provider: string, code?: number): void;
  works(): void;
  /** The next command waits until the function this returns is called, and those after it wait too. */
  hold(): () => void;
  /** The app closes and starts again. */
  restart(): void;
}

export function fakeKeyBridge(entries: Record<string, string> = {}): FakeKeyBridge {
  const failures = new Map<string, number>();
  const open = new Map<string, number>();
  let gate: Promise<void> | null = null;
  let queue: Promise<unknown> = Promise.resolve();

  function check(call: Call, provider: string, kind: KeyBridgeErrorKind): void {
    const code = failures.get(`${call} ${provider}`);
    if (code !== undefined) throw new KeyBridgeError(kind, code);
  }

  /** Rust's one thread: each command is done in the order it was asked. */
  function ask<T>(provider: string, job: () => T): Promise<T> {
    const held = gate;
    gate = null;
    const now = (open.get(provider) ?? 0) + 1;
    open.set(provider, now);
    bridge.mostAtOnce = Math.max(bridge.mostAtOnce, now);
    const result = queue
      .then(() => held)
      .then(job)
      .finally(() => open.set(provider, (open.get(provider) ?? 1) - 1));
    queue = result.catch(() => undefined);
    return result;
  }

  /** Where Credential Manager is blocked, a refusal is no error. */
  function remove(provider: string): void {
    if (bridge.blocked && failures.has(`delete ${provider}`)) return;
    check('delete', provider, 'forget');
    bridge.entries.delete(provider);
  }

  function loaded(provider: string): LoadedKey {
    const held = bridge.memory.get(provider);
    const code = failures.get(`read ${provider}`);
    const entry = code === undefined ? bridge.entries.get(provider) : undefined;
    if (held && 'key' in held) {
      const wanted = held.remember ? held.key : undefined;
      return { state: 'known', ...held, saved: code === undefined && entry === wanted };
    }
    if (code === undefined && entry === undefined) return { state: 'none' };
    if (held) return { state: 'undeleted', code: held.undeleted };
    if (code !== undefined) return { state: 'unread', code };
    return { state: 'known', key: entry ?? '', remember: true, saved: true };
  }

  const bridge: FakeKeyBridge = {
    entries: new Map(Object.entries(entries)),
    memory: new Map(),
    blocked: false,
    calls: [],
    mostAtOnce: 0,
    loads: null,
    fails: (call, provider, code = 5) => void failures.set(`${call} ${provider}`, code),
    works: () => failures.clear(),
    hold() {
      let release = () => {};
      gate = new Promise<void>((resolve) => (release = resolve));
      return release;
    },
    restart: () => bridge.memory.clear(),

    load() {
      bridge.calls.push('load');
      if (bridge.loads) return bridge.loads();
      return ask('load', () => ({
        blocked: bridge.blocked === 'load',
        keys: new Map(PROVIDERS.map((provider) => [provider, loaded(provider)])),
      }));
    },
    save(provider, key, remember) {
      bridge.calls.push(`save ${provider} ${key} ${remember ? 'ticked' : 'unticked'}`);
      return ask(provider, () => {
        bridge.memory.set(provider, { key, remember });
        if (!remember) return remove(provider);
        if (bridge.blocked) {
          const code = bridge.blocked === 'load' ? 0 : NO_SUCH_LOGON_SESSION;
          throw new KeyBridgeError('blocked', code);
        }
        check('write', provider, 'save');
        bridge.entries.set(provider, key);
        bridge.memory.delete(provider);
      });
    },
    forget(provider) {
      bridge.calls.push(`forget ${provider}`);
      return ask(provider, () => {
        bridge.memory.delete(provider);
        try {
          remove(provider);
        } catch (error) {
          bridge.memory.set(provider, { undeleted: (error as KeyBridgeError).code });
          throw error;
        }
      });
    },
  };
  return bridge;
}
