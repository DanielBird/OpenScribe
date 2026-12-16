// What the desktop app has in localStorage about the API keys (Phase 43, DECISIONS.md D67). Only desktopKeys.ts uses it.
// - `key.<provider>`: a key 2.0.0 left there, until it has moved to Credential Manager, or a remembered key where the
//   user's organisation blocks that.
// - `keysUnencrypted`: a copy was written because of such a block, so the copies are newer than any entry.
// - `rememberKeys`: the checkbox as the user left it, or `true` once a key has been saved with it ticked. Missing while it
//   is only as it comes.
import { readJson, removeKey, writeJson } from './local';

const NEWER = 'keysUnencrypted';
const CHOICE = 'rememberKeys';

const copyName = (provider: string) => `key.${provider}`;
const isString = (v: unknown): v is string => typeof v === 'string';
const isBoolean = (v: unknown): v is boolean => typeof v === 'boolean';

/** `''` if there is none. */
export function readCopy(provider: string): string {
  return readJson('local', copyName(provider), '', isString);
}

/** Keeps a remembered key unencrypted, where Credential Manager is blocked. False if it couldn't be stored. */
export function writeCopy(provider: string, key: string): boolean {
  // The mark first: without it, a later start would take an older entry for the newer key.
  return writeJson('local', NEWER, true) && writeJson('local', copyName(provider), key);
}

/** Deletes `provider`'s copy, and the mark with the last one of `providers`. */
export function removeCopy(provider: string, providers: readonly string[]): void {
  removeKey('local', copyName(provider));
  if (providers.every((p) => readCopy(p) === '')) removeKey('local', NEWER);
}

/** Whether the copies are newer than any entry in Credential Manager. */
export function copiesAreNewer(): boolean {
  return readJson('local', NEWER, false, isBoolean);
}

/** The checkbox's last choice. `null` if there is none. */
export function readChoice(): boolean | null {
  const choice = readJson<unknown>('local', CHOICE, null);
  return isBoolean(choice) ? choice : null;
}

export function writeChoice(remember: boolean): void {
  if (readJson<unknown>('local', CHOICE, null) !== remember) writeJson('local', CHOICE, remember);
}

export function removeChoice(): void {
  removeKey('local', CHOICE);
}
