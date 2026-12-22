// The desktop app's API keys (Phase 43, DECISIONS.md D67): a copy in memory, read once when the app starts, and the writes
// that keep Windows Credential Manager in step with it. Only secrets.ts uses it.
//
// The rule that matters most: a key that couldn't be read is never taken for an empty one, so only the user's own edit or
// "Forget all keys" replaces or deletes it.
import { KeyBridgeError, type KeyBridge, type LoadedKey, type LoadedKeys } from '../desktop/keys';
import {
  copiesAreNewer,
  readChoice,
  readCopy,
  removeChoice,
  removeCopy,
  writeChoice,
  writeCopy,
} from './keyCopies';
import type { KeyFault, KeyProvider, KeyStatus } from './secrets';

/** How long the app's start waits for the keys. */
const LOAD_WAIT_MS = 3000;

// Windows error codes.
const INVALID_DATA = 13;
const GEN_FAILURE = 31;
const TIMEOUT = 1460;

/** What the user wants kept for a provider. No key is `''`. */
interface Wanted {
  readonly key: string;
  readonly remember: boolean;
}
interface Write extends Wanted {
  /** Moves an old copy to Credential Manager. If it fails the copy stays, so the key is still stored. */
  readonly move?: true;
}
const NO_KEY: Wanted = { key: '', remember: false };

interface Slot {
  wanted: Wanted;
  /** There may be a key, but it couldn't be read. */
  unread: boolean;
  /** What is stored now. `null` if a write failed or is under way: the next request is then never skipped. */
  done: Wanted | null;
  running: Write | null;
  /** The newest request, while another runs. */
  pending: Write | null;
  fault: KeyFault | null;
  /** Done when nothing runs or waits. */
  writes: Promise<void>;
}

const slotFor = (wanted: Wanted, rest: Partial<Slot> = {}): Slot => ({
  wanted,
  unread: false,
  done: wanted,
  running: null,
  pending: null,
  fault: null,
  writes: Promise.resolve(),
  ...rest,
});

const same = (a: Wanted | null, b: Wanted) => a?.key === b.key && a.remember === b.remember;

/** What secrets.ts needs from the desktop app. `secrets.ts` describes each function. */
export interface DesktopKeys {
  open(): Promise<void>;
  load(p: KeyProvider): string;
  save(p: KeyProvider, value: string, remember: boolean): void;
  isRemembered(p: KeyProvider): boolean;
  remembers(): boolean;
  choose(remember: boolean): void;
  chosen(): boolean;
  forget(p: KeyProvider): void;
  retryDeletes(): void;
  settled(): Promise<void>;
  onStatus(listener: (status: KeyStatus) => void): () => void;
}

export function createDesktopKeys(
  providers: readonly KeyProvider[],
  bridge: KeyBridge,
): DesktopKeys {
  const slots = new Map(providers.map((p) => [p, slotFor(NO_KEY)]));
  const listeners = new Set<(status: KeyStatus) => void>();
  /** Until `open` has run, keys are in memory only. */
  let opened = false;
  let blocked = false;
  /** **Remember keys** as the user left it, or ticked because a key is saved. `null` while it is only as it comes. */
  let choice: boolean | null = null;
  /** The box was ticked when the app last ran, and no key has been stored unencrypted since. */
  let tickedBefore = false;

  function slotOf(p: KeyProvider): Slot {
    const slot = slots.get(p);
    if (!slot) throw new Error(`no such key: ${p}`);
    return slot;
  }

  // --- The box ------------------------------------------------------------------------------------

  function choose(remember: boolean | null): void {
    choice = remember;
    if (remember === null) removeChoice();
    else writeChoice(remember);
  }

  /** It comes ticked, but not where that would store keys unencrypted: the user has to ask for that (decision 15). */
  const ticked = () => choice ?? !blocked;

  /**
   * No key is stored unencrypted without the user's own tick (decision 15): where Credential Manager is blocked, one that
   * is ticked only because the box comes so is kept in Rust's memory, as an unticked key is.
   */
  const allowed = (wanted: Wanted): Wanted =>
    blocked && wanted.remember && choice !== true ? { ...wanted, remember: false } : wanted;

  const remembered = (slot: Slot) => (slot.unread ? ticked() : slot.wanted.remember);

  // --- Status -------------------------------------------------------------------------------------

  function status(): KeyStatus {
    const faults = new Map<KeyProvider, KeyFault>();
    for (const [p, { fault }] of slots) if (fault) faults.set(p, fault);
    return blocked ? { blocked, faults, beforeBlock: beforeBlock() } : { blocked, faults };
  }

  /** What became of the keys that were in Credential Manager before it was blocked. */
  function beforeBlock(): KeyStatus['beforeBlock'] {
    const all = [...slots];
    // Where it is blocked any key may look unread, so only if there were probably some.
    if (tickedBefore && all.some(([, slot]) => slot.unread)) return 'lost';
    const kept = all.some(([p, { done }]) => done?.remember && done.key !== '' && !readCopy(p));
    return kept ? 'kept' : undefined;
  }

  function publish(): void {
    const now = status();
    for (const listener of listeners) listener(now);
  }

  /** Never with the key: only whose it is, what failed and Windows' code. */
  function warn(p: KeyProvider, fault: KeyFault, code: number): void {
    console.warn(`The ${p} key: ${fault} failed (Windows error ${code})`);
  }

  // --- Reading, once ------------------------------------------------------------------------------

  const allUnread = (code: number): LoadedKeys => ({
    blocked: false,
    keys: new Map(providers.map((p) => [p, { state: 'unread', code }])),
  });

  /** `late` is the reply that didn't come in time. */
  async function loadInTime(): Promise<{ loaded: LoadedKeys; late?: Promise<LoadedKeys> }> {
    let timer: ReturnType<typeof setTimeout> | undefined;
    const timeUp = new Promise<null>((resolve) => {
      timer = setTimeout(() => resolve(null), LOAD_WAIT_MS);
    });
    try {
      const reply = bridge.load();
      const loaded = await Promise.race([reply, timeUp]);
      return loaded ? { loaded } : { loaded: allUnread(TIMEOUT), late: reply };
    } catch (error) {
      return { loaded: allUnread(codeOf(error)) };
    } finally {
      clearTimeout(timer);
    }
  }

  /**
   * A reply after the 3 seconds gives no key: the app has started without them. It only says which providers have none, so
   * that those aren't reported as unread.
   */
  async function takeLate(reply: Promise<LoadedKeys>): Promise<void> {
    let keys: LoadedKeys['keys'];
    try {
      ({ keys } = await reply);
    } catch {
      return; // They stay unread.
    }
    for (const [p, slot] of slots) {
      // Not one the user has entered or forgotten since.
      if (!slot.unread || keys.get(p)?.state !== 'none') continue;
      slot.unread = false;
      slot.done = NO_KEY;
      slot.fault = null;
    }
    publish();
  }

  /**
   * Whether the user unticked the box since the app started: Rust's memory has an unticked key, and the box's last choice
   * agrees. An entry can still be there, if it couldn't be read then. It mustn't tick the box again after F5, since the
   * settings store would then save the unticked keys too.
   */
  function untickedSinceStart({ keys }: LoadedKeys): boolean {
    return (
      !choice &&
      providers.some((p) => {
        const key = keys.get(p);
        return key?.state === 'known' && !key.remember && readCopy(p) === '';
      })
    );
  }

  /** A provider with no copy in localStorage, or whose copy is older than what was loaded. */
  function fromLoaded(p: KeyProvider, loaded: LoadedKey, unticked: boolean): Slot {
    switch (loaded.state) {
      case 'none':
        return slotFor(NO_KEY);
      case 'known': {
        const kept = { key: loaded.key, remember: loaded.remember && !unticked };
        // One that Rust couldn't save before F5 is stored anew, so it needs the user's own tick where that is unencrypted.
        // A copy in localStorage shows that they ticked it, also in 2.0.0, which kept no record of that.
        const agreed = loaded.saved || providers.some((other) => readCopy(other) !== '');
        const wanted = agreed ? kept : allowed(kept);
        // If that isn't how it is stored, the settings store's start asks for it again.
        const stored = loaded.saved && wanted.remember === loaded.remember;
        return slotFor(wanted, { done: stored ? wanted : null });
      }
      case 'unread':
        warn(p, 'read', loaded.code);
        return slotFor(NO_KEY, { unread: true, done: null, fault: 'read' });
      case 'undeleted':
        // The store's start asks for this again too.
        return slotFor(NO_KEY, { done: null, fault: 'forget' });
    }
  }

  async function open(): Promise<void> {
    const { loaded, late } = await loadInTime();
    blocked = loaded.blocked;
    const newer = copiesAreNewer();
    choice = readChoice();
    tickedBefore = choice === true && !newer;
    const unticked = untickedSinceStart(loaded);
    const moves: KeyProvider[] = [];
    for (const p of providers) {
      const key = loaded.keys.get(p) ?? { state: 'unread', code: INVALID_DATA };
      const copy = readCopy(p);
      if (copy === '') {
        slots.set(p, fromLoaded(p, key, unticked));
        continue;
      }
      if (key.state === 'known' && key.remember) {
        // Credential Manager's, which is newer unless the copy was written because of a block.
        if (key.saved && !newer) {
          slots.set(p, fromLoaded(p, key, unticked));
          removeCopy(p, providers);
          continue;
        }
        // Rust's memory has what couldn't be saved before F5. The copy stays until it is. If they are the same, it was
        // the move that failed, and moving goes on below.
        if (!key.saved && (blocked || key.key !== copy)) {
          slots.set(p, fromLoaded(p, key, unticked));
          continue;
        }
      }
      // The copy is the key. It counts as stored, so the store's start writes nothing.
      const slot = slotFor({ key: copy, remember: true });
      slots.set(p, slot);
      if (blocked) continue;
      if (key.state === 'unread' && !newer) {
        // A newer entry may exist, so it isn't replaced.
        warn(p, 'move', key.code);
        slot.fault = 'move';
      } else {
        moves.push(p);
      }
    }
    opened = true;
    // Such as 2.0.0's keys, which are there only because the user ticked its box.
    if (!choice && [...slots.values()].some((slot) => slot.wanted.remember)) choose(true);
    publish();
    if (late) void takeLate(late);
    // After the app has mounted, which the caller does as soon as this resolves.
    if (moves.length > 0) startMovesSoon(moves);
  }

  function startMovesSoon(moves: readonly KeyProvider[]): void {
    const copies = moves.map((p) => ({ p, copy: slotOf(p).wanted }));
    setTimeout(() => {
      for (const { p, copy } of copies) {
        const slot = slotOf(p);
        if (slot.wanted === copy) enqueue(p, slot, { ...copy, move: true });
      }
    }, 0);
  }

  // --- Writing ------------------------------------------------------------------------------------

  /** Asks for `wanted` to be stored. `always`: also if it is stored already. */
  function request(p: KeyProvider, asked: Wanted, always = false): void {
    const wanted = allowed(asked);
    const slot = slotOf(p);
    const latest = slot.pending ?? slot.running ?? (always ? null : slot.done);
    slot.unread = false;
    if (!opened) {
      slot.wanted = slot.done = wanted;
      return;
    }
    if (same(latest, wanted)) return;
    slot.wanted = wanted;
    // At once, before Rust is asked and whatever it answers: an old copy never outlives the user's choice, and where
    // Credential Manager is blocked, closing the window now loses nothing.
    if (!wanted.remember) removeCopy(p, providers);
    else if (blocked) writeCopy(p, wanted.key);
    enqueue(p, slot, wanted);
  }

  function enqueue(p: KeyProvider, slot: Slot, write: Write): void {
    slot.pending = write;
    if (!slot.running) slot.writes = runWrites(p, slot);
  }

  /** One at a time, and only the newest of those that waited. The first call to Rust is made at once. */
  async function runWrites(p: KeyProvider, slot: Slot): Promise<void> {
    for (let write = slot.pending; write; write = slot.pending) {
      slot.running = write;
      slot.pending = null;
      if (!write.move) slot.done = null;
      const fault = await store(p, slot, write);
      slot.running = null;
      // A newer request decides what is shown and what is stored.
      if (hasNewer(slot)) continue;
      slot.fault = fault;
      if (!fault) slot.done = write;
      publish();
    }
  }

  async function store(p: KeyProvider, slot: Slot, write: Write): Promise<KeyFault | null> {
    try {
      if (write.key === '') await bridge.forget(p);
      else if (!write.remember) await bridge.save(p, write.key, false);
      else if (blocked || !(await saveEntry(p, write.key))) await keepUnencrypted(p, slot, write);
      return null;
    } catch (error) {
      const failed = error instanceof KeyBridgeError && error.kind === 'forget' ? 'forget' : 'save';
      const fault = write.move ? 'move' : failed;
      warn(p, fault, codeOf(error));
      return fault;
    }
  }

  /** False if Credential Manager turns out to be blocked. */
  async function saveEntry(p: KeyProvider, key: string): Promise<boolean> {
    try {
      await bridge.save(p, key, true);
    } catch (error) {
      if (!(error instanceof KeyBridgeError) || error.kind !== 'blocked') throw error;
      blocked = true;
      publish();
      return false;
    }
    removeCopy(p, providers);
    // Not over the user's own: they may have unticked the box since.
    if (choice === null) choose(true);
    return true;
  }

  /** Where it is blocked (decision 15): in localStorage first, and then out of Rust's memory. */
  async function keepUnencrypted(p: KeyProvider, slot: Slot, write: Write): Promise<void> {
    // The user may have unticked or forgotten the key since: then it must not reach localStorage.
    if (hasNewer(slot)) return;
    // This save found the block, and the user never ticked the box: it is stored again as an unticked key.
    if (!allowed(write).remember) {
      request(p, write);
      return;
    }
    if (writeCopy(p, write.key)) {
      await bridge.forget(p);
      return;
    }
    // localStorage refuses it too. Rust keeps what it can't save, so the key is still there after F5.
    if (!(await saveEntry(p, write.key))) throw new KeyBridgeError('save', GEN_FAILURE);
  }

  return {
    open,
    load: (p) => slotOf(p).wanted.key,

    save(p, value, remember) {
      const key = value.trim();
      if (key === '' && slotOf(p).unread) return;
      request(p, key === '' ? NO_KEY : { key, remember });
    },

    isRemembered: (p) => remembered(slotOf(p)),

    remembers() {
      const all = [...slots.values()];
      if (all.some(remembered)) return true;
      // Unticked keys, still in Rust's memory after F5. A block that a save found may have unticked them, not the user.
      if (all.some((slot) => slot.wanted.key !== '')) return false;
      return ticked();
    },

    choose(remember) {
      if (opened) choose(remember);
    },

    chosen: () => choice === true,

    forget(p) {
      request(p, NO_KEY, true);
      // With the last key, "Forget all keys" forgets that the box was ticked too: a later block then has no keys to report
      // as lost. An untick stays, since the next key entered must not be saved.
      const left = [...slots.values()].some((slot) => slot.unread || slot.wanted.key !== '');
      if (opened && !left && choice) choose(null);
    },

    retryDeletes() {
      for (const [p, slot] of slots) {
        if (slot.fault === 'forget' && !slot.running) enqueue(p, slot, slot.wanted);
      }
    },

    async settled() {
      await Promise.all([...slots.values()].map((slot) => slot.writes));
    },

    onStatus(listener) {
      listeners.add(listener);
      listener(status());
      return () => listeners.delete(listener);
    },
  };
}

/** Whether something newer was asked for while this write ran. */
const hasNewer = (slot: Slot) => slot.pending !== null;

const codeOf = (error: unknown) => (error instanceof KeyBridgeError ? error.code : GEN_FAILURE);
