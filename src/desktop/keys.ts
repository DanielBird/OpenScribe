// The user's API keys, kept by the desktop app's Rust side in Windows Credential Manager, or in its memory until the app
// closes (src-tauri/src/keys/commands.rs; DECISIONS.md D67). This only translates: src/storage/secrets.ts has the rules,
// and is the only module that may use it (AGENTS.md rule 3). Nothing Rust sends is trusted as typed (rule 6).
//
// A key never ends up in an error or the console: what Rust or zod said is dropped, and only a kind and a code are kept.
import { z } from '../lib/zod';
import { invokeCommand } from './ipc';

/** `ERROR_INVALID_DATA`: an entry that came in a form the page can't read. */
const INVALID_DATA = 13;
/** `ERROR_GEN_FAILURE`: a failure without a code of its own, as in Rust (`WindowsError::GEN_FAILURE`). */
const GEN_FAILURE = 31;

/** One provider's key when the app starts. `code` is a Windows error code. */
export type LoadedKey =
  | { state: 'none' }
  /** `remember` is what the user asked for. `saved` is whether Credential Manager agrees. */
  | { state: 'known'; key: string; remember: boolean; saved: boolean }
  /** There may be a key, but it couldn't be read. Never take it for `none`. */
  | { state: 'unread'; code: number }
  /** The user forgot the key, but its entry couldn't be deleted and is still there. There is no key to use. */
  | { state: 'undeleted'; code: number };

export interface LoadedKeys {
  /** The organisation blocks Credential Manager: remembered keys stay in localStorage (decision 15). */
  blocked: boolean;
  /** By provider, as Rust names them. One that is missing is unread. */
  keys: ReadonlyMap<string, LoadedKey>;
}

/** `load` is the page's own: the command failed, or its reply was unreadable. The others are Rust's. */
export type KeyBridgeErrorKind = 'load' | 'save' | 'forget' | 'blocked';

/** Why a command failed: a kind and a Windows error code. It never holds a key, or any text from Rust. */
export class KeyBridgeError extends Error {
  constructor(
    public readonly kind: KeyBridgeErrorKind,
    public readonly code: number,
  ) {
    super(`${kind}: Windows error ${code}`);
    this.name = 'KeyBridgeError';
  }
}

/** Each method rejects only with a KeyBridgeError. */
export interface KeyBridge {
  /** Every saved key. One that can't be read is that provider's alone. */
  load(): Promise<LoadedKeys>;
  /**
   * Keeps the key: in Credential Manager if `remember`, otherwise in memory until the app closes. Fails with `save`,
   * with `forget` if an unticked key's entry couldn't be deleted, or with `blocked`. The key is then in memory. After
   * `blocked`, store it and then call `forget`.
   */
  save(provider: string, key: string, remember: boolean): Promise<void>;
  /** Deletes the key from both. One that isn't there is fine. */
  forget(provider: string): Promise<void>;
}

// Made when first used, never at import, so the web build leaves this module out (AGENTS.md rule 1).
function makeSchemas() {
  const code = z.number().int().nonnegative();
  return {
    reply: z.object({ blocked: z.boolean(), keys: z.record(z.string(), z.unknown()) }),
    key: z.discriminatedUnion('state', [
      z.object({ state: z.literal('none') }),
      z.object({
        state: z.literal('known'),
        key: z.string(),
        remember: z.boolean(),
        saved: z.boolean(),
      }),
      z.object({ state: z.literal('unread'), code }),
      z.object({ state: z.literal('undeleted'), code }),
    ]),
    error: z.object({ kind: z.enum(['save', 'forget', 'blocked']), code }),
  };
}
let cachedSchemas: ReturnType<typeof makeSchemas> | null = null;
const schemas = () => (cachedSchemas ??= makeSchemas());

function toLoadedKey(raw: unknown): LoadedKey {
  const parsed = schemas().key.safeParse(raw);
  return parsed.success ? parsed.data : { state: 'unread', code: INVALID_DATA };
}

/** What Rust rejected with. Anything but its own error, such as Tauri's text, is `kind` without a code of its own. */
function toKeyError(raw: unknown, kind: KeyBridgeErrorKind): KeyBridgeError {
  const parsed = schemas().error.safeParse(raw);
  return parsed.success
    ? new KeyBridgeError(parsed.data.kind, parsed.data.code)
    : new KeyBridgeError(kind, GEN_FAILURE);
}

/** The bridge to the desktop app's commands. */
export function createTauriKeyBridge(): KeyBridge {
  return {
    async load() {
      let reply: unknown;
      try {
        reply = await invokeCommand('keys_load');
      } catch {
        throw new KeyBridgeError('load', GEN_FAILURE);
      }
      const parsed = schemas().reply.safeParse(reply);
      if (!parsed.success) throw new KeyBridgeError('load', INVALID_DATA);
      const { blocked, keys } = parsed.data;
      return {
        blocked,
        keys: new Map(Object.entries(keys).map(([name, key]) => [name, toLoadedKey(key)])),
      };
    },

    async save(provider, key, remember) {
      try {
        await invokeCommand('keys_save', { provider, key, remember });
      } catch (error) {
        throw toKeyError(error, 'save');
      }
    },

    async forget(provider) {
      try {
        await invokeCommand('keys_forget', { provider });
      } catch (error) {
        throw toKeyError(error, 'forget');
      }
    },
  };
}
