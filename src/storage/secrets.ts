// API keys (AGENTS.md rule 3: the only module that reads or writes them). DECISIONS.md D3:
// "Remember keys on this computer" ticked → localStorage, unticked → sessionStorage (survives a reload,
// cleared when the tab closes or goes to another page). A tab with keys of its own reads no others, since any HTML file opened from disk can write
// to localStorage (security audit SEC-1). Never log a key or put it in an error message.
//
// The desktop app keeps them in Windows Credential Manager, or in Rust's memory, instead, and its box comes ticked (D67):
// desktopKeys.ts, behind `__DESKTOP__`. There the keys are read once, by `openKeys`, so these functions stay synchronous in both builds.
import { createTauriKeyBridge, type KeyBridge } from '../desktop/keys';
import { createDesktopKeys, type DesktopKeys } from './desktopKeys';
import { readJson, removeKey, writeJson } from './local';

/** `foundry` is the key of the user's Microsoft Foundry resource, in the desktop app (D66). */
export type KeyProvider = 'elevenlabs' | 'claude' | 'gemini' | 'foundry';

export const KEY_PROVIDERS: readonly KeyProvider[] = ['elevenlabs', 'claude', 'gemini', 'foundry'];

/** What went wrong with a saved key. Never says why. */
export type KeyFault = 'save' | 'forget' | 'read' | 'move';

/** How the desktop app's saved keys are doing. */
export interface KeyStatus {
  /** Remembered keys are in localStorage, unencrypted (decision 15). Also true from the first save that finds it. */
  blocked: boolean;
  /** Only the providers with a failure. */
  faults: ReadonlyMap<KeyProvider, KeyFault>;
  /**
   * Only where it is blocked, about keys saved before that: `kept` are still in Credential Manager and work, and `lost`
   * can't be read, so the user has to enter them again.
   */
  beforeBlock?: 'kept' | 'lost' | undefined;
}

let desktopKeys: DesktopKeys | null = null;
/** Only the desktop build calls it. */
const desktop = () => (desktopKeys ??= createDesktopKeys(KEY_PROVIDERS, createTauriKeyBridge()));

/**
 * Desktop only: reads the saved keys, then starts moving the old ones. Call it once, before any store. Never rejects,
 * and takes at most 3 seconds. Until then the desktop app's keys are in memory only.
 */
export async function openKeys(): Promise<void> {
  if (__DESKTOP__) await desktop().open();
}

/** Calls `listener` now and on each change. Returns a function that stops it. The web build never has anything to say. */
export function onKeyStatus(listener: (status: KeyStatus) => void): () => void {
  if (__DESKTOP__) return desktop().onStatus(listener);
  listener({ blocked: false, faults: new Map() });
  return () => {};
}

/**
 * Desktop only: tries again to delete what Windows couldn't. The user may have deleted the entry in Windows since, and
 * then that failure goes.
 */
export function retryKeyDeletes(): void {
  if (__DESKTOP__) desktop().retryDeletes();
}

/** Resolves once everything asked for has been stored or deleted, or has failed. In the HTML file, at once. */
export async function keysSettled(): Promise<void> {
  if (__DESKTOP__) await desktop().settled();
}

/** Test only: forgets what the desktop half has in memory, as a new page would, and uses `bridge` from then on. */
export function resetKeysForTests(bridge?: KeyBridge): void {
  desktopKeys = bridge ? createDesktopKeys(KEY_PROVIDERS, bridge) : null;
}

const storageKey = (p: KeyProvider) => `key.${p}`;
const isString = (v: unknown): v is string => typeof v === 'string';

/** HTML file only: whether this tab has a key of its own, for any provider. */
const tabHasKeys = () =>
  KEY_PROVIDERS.some((p) => readJson('session', storageKey(p), '', isString) !== '');

/**
 * HTML file only: whether what is in sessionStorage can be this tab's own. A page that another one opened starts with a copy
 * of that one's sessionStorage, and a page that follows another file in a tab shares it, so another local file can put keys
 * there (audit SEC-1). After a reload it can't have, nor when the browser reloads a tab that it discarded to save memory.
 */
function tabIsReloaded(): boolean {
  const [entry] = performance.getEntriesByType('navigation');
  const { wasDiscarded } = document as Document & { wasDiscarded?: boolean };
  return (
    !entry || (entry as PerformanceNavigationTiming).type === 'reload' || wasDiscarded === true
  );
}

/** Call it before the first `loadKey`. HTML file only: deletes the keys in sessionStorage unless the page was reloaded. */
export function dropForeignKeys(): void {
  if (__DESKTOP__ || tabIsReloaded()) return;
  for (const p of KEY_PROVIDERS) removeKey('session', storageKey(p));
}

/** The stored key, `''` if none: in the HTML file, from sessionStorage if this tab has any key there, else localStorage. */
export function loadKey(p: KeyProvider): string {
  if (__DESKTOP__) return desktop().load(p);
  return readJson(tabHasKeys() ? 'session' : 'local', storageKey(p), '', isString);
}

/**
 * Stores the trimmed key in exactly one place. An empty value deletes it from both. In the desktop app, one that couldn't
 * be read isn't deleted, and nothing is written if nothing changed. In the HTML file, a ticked key that localStorage
 * refuses (it is full) goes in sessionStorage, so a reload keeps it, but then shows only the keys kept there.
 */
export function saveKey(p: KeyProvider, value: string, remember: boolean): void {
  if (__DESKTOP__) return desktop().save(p, value, remember);
  const key = value.trim();
  if (key === '') {
    forgetKey(p);
    return;
  }
  const name = storageKey(p);
  // One that is there already stays there, even if it can't be written again.
  if (
    remember &&
    (writeJson('local', name, key) || readJson('local', name, '', isString) === key)
  ) {
    removeKey('session', name);
    return;
  }
  writeJson('session', name, key);
  // Always: an older key there would come back in a new tab, and an unticked one mustn't stay on the computer.
  removeKey('local', name);
}

/** Whether a key is stored "on this computer". For one that couldn't be read, whether the checkbox is ticked. */
export function isRemembered(p: KeyProvider): boolean {
  if (__DESKTOP__) return desktop().isRemembered(p);
  return readJson('local', storageKey(p), '', isString) !== '';
}

/**
 * Whether the checkbox is ticked when the app starts: if any key is remembered and, in the HTML file, this tab has none of
 * its own. Without a key the desktop app has it as the user left it, or ticked if they never changed it, unless Credential
 * Manager is blocked.
 */
export function remembersKeys(): boolean {
  if (__DESKTOP__) return desktop().remembers();
  return !tabHasKeys() && KEY_PROVIDERS.some(isRemembered);
}

/** The user ticked or unticked the checkbox. Moves no key: call `saveKey` for each. The HTML file needs no record of it. */
export function chooseToRemember(on: boolean): void {
  if (__DESKTOP__) desktop().choose(on);
}

/**
 * Desktop only: whether the checkbox is ticked because the user ticked it or has a key saved, and not only because it comes
 * ticked. Without that, no key may be stored unencrypted.
 */
export function choseToRemember(): boolean {
  return __DESKTOP__ && desktop().chosen();
}

/** Deletes the key, also one that couldn't be read. */
export function forgetKey(p: KeyProvider): void {
  if (__DESKTOP__) return desktop().forget(p);
  removeKey('local', storageKey(p));
  removeKey('session', storageKey(p));
}
