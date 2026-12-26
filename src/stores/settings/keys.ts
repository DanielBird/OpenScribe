// The API keys of the settings store (DECISIONS.md D3, D67): each one's value, whether they are remembered, how their saving
// went, and the check of a key. Kept and read only through storage/secrets.ts (AGENTS.md rule 3).
import { computed, ref, shallowRef, watch, type Ref } from 'vue';
import { getTranscriptionProvider, verifyLlmKey } from '../../providers/index';
import type { KeyCheckResult } from '../../providers/transcription/types';
import * as secrets from '../../storage/secrets';
import {
  KEY_PROVIDERS,
  type KeyFault,
  type KeyProvider,
  type KeyStatus,
} from '../../storage/secrets';

/**
 * What Settings says about the saved keys, in the desktop app only: one thing at a time (Phase 43, decisions 10 and 15).
 * `blockedKept` and `blockedLost` are `blocked` with keys saved before that (`KeyStatus.beforeBlock`).
 */
export type KeyNotice = 'blocked' | 'blockedKept' | 'blockedLost' | KeyFault;
/** Which failure is shown when there are several. */
const FAULT_ORDER: readonly KeyFault[] = ['save', 'forget', 'read', 'move'];

interface KeyCheckState {
  status: 'idle' | 'checking' | 'done';
  result: KeyCheckResult | null;
}

type KeyVerifier = (apiKey: string, signal: AbortSignal) => Promise<KeyCheckResult>;

function perProvider<T>(make: (p: KeyProvider) => T): Record<KeyProvider, T> {
  return {
    elevenlabs: make('elevenlabs'),
    claude: make('claude'),
    gemini: make('gemini'),
    foundry: make('foundry'),
  };
}

const CHECK_FAILED: KeyCheckResult = {
  ok: false,
  message: "The key couldn't be checked. Try again.",
};

/** Loads the keys. In the desktop app it also saves them again, so `openKeys` must have finished (main.ts). */
export function createApiKeys() {
  // Providers whose keys can be tested. The ElevenLabs key is tested whichever engine transcribes.
  const verifiers: Partial<Record<KeyProvider, KeyVerifier>> = {
    claude: (key, signal) => verifyLlmKey('claude', key, signal),
    gemini: (key, signal) => verifyLlmKey('gemini', key, signal),
  };
  const elevenLabs = getTranscriptionProvider('elevenlabs');
  if (elevenLabs.verifyKey) verifiers.elevenlabs = elevenLabs.verifyKey;

  secrets.dropForeignKeys();
  const elevenLabsKey = ref(secrets.loadKey('elevenlabs'));
  const claudeKey = ref(secrets.loadKey('claude'));
  const geminiKey = ref(secrets.loadKey('gemini'));
  const foundryKey = ref(secrets.loadKey('foundry'));
  const keyRefs: Record<KeyProvider, Ref<string>> = {
    elevenlabs: elevenLabsKey,
    claude: claudeKey,
    gemini: geminiKey,
    foundry: foundryKey,
  };
  // One setting for all keys. In the desktop app it comes on, and at the start every key joins it (D67). The HTML file moves
  // none until the user changes the box: another local file may have put a key in localStorage (security audit SEC-1).
  const rememberKeys = ref(secrets.remembersKeys());
  if (__DESKTOP__) {
    for (const p of KEY_PROVIDERS) secrets.saveKey(p, keyRefs[p].value, rememberKeys.value);
  }
  /**
   * HTML file only: whether a remembered key isn't in its field, because this tab has keys of its own or had them when it
   * opened (D3). Storage isn't reactive, so whatever changes it here calls `lookForHidden`.
   */
  const hasHiddenKeys = ref(false);
  function lookForHidden(): void {
    if (__DESKTOP__) return;
    hasHiddenKeys.value = KEY_PROVIDERS.some(
      (p) => keyRefs[p].value.trim() === '' && secrets.isRemembered(p),
    );
  }
  lookForHidden();
  const keyChecks = ref(perProvider<KeyCheckState>(() => ({ status: 'idle', result: null })));
  const checkControllers: Partial<Record<KeyProvider, AbortController>> = {};

  function resetKeyCheck(p: KeyProvider): void {
    checkControllers[p]?.abort();
    delete checkControllers[p];
    keyChecks.value[p] = { status: 'idle', result: null };
  }

  // Every change is saved at once, including plain assignments such as `settings.elevenLabsKey = …`.
  // A check result belongs to the key it tested, so editing the key clears it.
  for (const p of KEY_PROVIDERS) {
    watch(
      keyRefs[p],
      (value) => {
        secrets.saveKey(p, value, rememberKeys.value);
        lookForHidden();
        resetKeyCheck(p);
      },
      { flush: 'sync' },
    );
  }

  function keyFor(p: KeyProvider): string {
    return keyRefs[p].value;
  }

  function setKey(p: KeyProvider, value: string): void {
    keyRefs[p].value = value;
  }

  /** Moves every key at once to where `on` says it is kept (secrets.ts). */
  function keepKeys(on: boolean): void {
    rememberKeys.value = on;
    for (const p of KEY_PROVIDERS) secrets.saveKey(p, keyRefs[p].value, on);
  }

  /**
   * HTML file only: this tab's keys join the remembered ones, which then show in the fields that were empty. Saving an empty
   * field would delete the remembered key instead.
   */
  function joinRemembered(): void {
    rememberKeys.value = true;
    const empty = KEY_PROVIDERS.filter((p) => keyRefs[p].value.trim() === '');
    for (const p of KEY_PROVIDERS) {
      if (!empty.includes(p)) secrets.saveKey(p, keyRefs[p].value, true);
    }
    for (const p of empty) {
      const remembered = secrets.loadKey(p);
      if (remembered !== '') keyRefs[p].value = remembered;
    }
  }

  /** The user ticks or unticks the box. Unticking leaves no key on the computer, also none that this tab doesn't show. */
  function setRememberKeys(on: boolean): void {
    secrets.chooseToRemember(on);
    if (!__DESKTOP__ && on) joinRemembered();
    else keepKeys(on);
    lookForHidden();
  }

  /** Resolves once they are gone, or with `false` if Windows couldn't delete one. The fields are empty at once. */
  async function forgetAllKeys(): Promise<boolean> {
    for (const p of KEY_PROVIDERS) {
      keyRefs[p].value = '';
      secrets.forgetKey(p);
    }
    lookForHidden();
    // Off in the HTML file. In the desktop app the next key entered is remembered, unless the user had unticked the box.
    rememberKeys.value = secrets.remembersKeys();
    await secrets.keysSettled();
    return undeletedKeys.value.length === 0;
  }

  /** How the desktop app's saved keys are doing. The HTML file's never has anything to say. */
  const keyStatus = shallowRef<KeyStatus>({ blocked: false, faults: new Map() });
  secrets.onKeyStatus((status) => {
    keyStatus.value = status;
    // The box came ticked, and a save has now found Credential Manager blocked. Storing keys unencrypted takes the user's
    // own tick (decision 15), which desktopKeys.ts sees to: this shows the box as it now is.
    if (status.blocked && rememberKeys.value && !secrets.choseToRemember()) keepKeys(false);
  });

  const keyNotice = computed<KeyNotice | null>(() => {
    const { blocked, faults, beforeBlock } = keyStatus.value;
    const shown = new Set(faults.values());
    // A block explains every failure but this one: then the key isn't in localStorage either.
    if (blocked && !shown.has('save')) {
      if (beforeBlock === 'lost') return 'blockedLost';
      return beforeBlock === 'kept' ? 'blockedKept' : 'blocked';
    }
    return FAULT_ORDER.find((fault) => shown.has(fault)) ?? null;
  });

  /** Whose saved key Windows couldn't delete. */
  const undeletedKeys = computed(() =>
    KEY_PROVIDERS.filter((p) => keyStatus.value.faults.get(p) === 'forget'),
  );

  /**
   * Whether there is a key to forget: one in a field, or a saved one the user can't see, because this tab doesn't show it, or
   * because Windows couldn't read or delete it. Where Credential Manager is blocked every key may look unread, so that doesn't count there (decision 15).
   */
  const canForgetKeys = computed(() => {
    if (hasHiddenKeys.value) return true;
    const { blocked, faults } = keyStatus.value;
    return KEY_PROVIDERS.some((p) => {
      const fault = faults.get(p);
      return keyRefs[p].value.trim() !== '' || fault === 'forget' || (fault === 'read' && !blocked);
    });
  });

  function canTestKey(p: KeyProvider): boolean {
    return verifiers[p] !== undefined;
  }

  async function testKey(p: KeyProvider): Promise<void> {
    const verify = verifiers[p];
    if (!verify) return;
    resetKeyCheck(p);
    const controller = new AbortController();
    checkControllers[p] = controller;
    keyChecks.value[p] = { status: 'checking', result: null };
    let result: KeyCheckResult;
    try {
      result = await verify(keyRefs[p].value, controller.signal);
    } catch {
      // verifyKey rejects only when aborted; anything else is unexpected.
      result = CHECK_FAILED;
    }
    if (controller.signal.aborted) return; // the key changed or a newer check started
    delete checkControllers[p];
    keyChecks.value[p] = { status: 'done', result };
  }

  return {
    elevenLabsKey,
    claudeKey,
    geminiKey,
    foundryKey,
    rememberKeys,
    keyNotice,
    undeletedKeys,
    canForgetKeys,
    keyChecks,
    keyFor,
    setKey,
    setRememberKeys,
    forgetAllKeys,
    retryKeyDeletes: secrets.retryKeyDeletes,
    canTestKey,
    testKey,
  };
}
