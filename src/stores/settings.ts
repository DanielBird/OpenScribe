import { defineStore } from 'pinia';
import { computed, shallowRef, watch } from 'vue';
import { randomAuthorName, type ChatAuthor } from '../domain/chat';
import { languageName, type LanguageHint, type LlmProviderId } from '../domain/transcript';
import { agentBudgetLimits, type AgentBudgetLimits } from '../features/agent/limits';
import { z } from '../lib/zod';
import { parseFoundryDeployment, parseFoundryResource } from '../providers/foundry/resource';
import { type FoundryDeployments, type FoundrySetup } from '../providers/foundry/types';
import { getTranscriptionProvider } from '../providers/index';
import type {
  TranscriptionEngine,
  TranscriptionProviderId,
} from '../providers/transcription/types';
import {
  chatLimitsOf,
  FOUNDRY_CLAUDE_MODELS,
  projectProviderOf,
  type FoundryClaudeModel,
} from '../providers/llm/models';
import { readJson, removeKey, writeJson } from '../storage/local';
import { llmSetupFor } from './llmRequest';
import { createDevices } from './settings/devices';
import { createApiKeys } from './settings/keys';
import { createPrefs, type SavedDeployments } from './settings/prefs';
import { applyTheme } from './settings/theme';
import { useSpeechPackStore } from './speechPack';
import { setupFor, type MissingSetup } from './transcriptionRequest';

export type { KeyProvider } from '../storage/secrets';
export type { KeyNotice } from './settings/keys';
export type { Theme } from './settings/prefs';
/** `main.ts` calls it before any store is created. Only stores use src/storage/ (AGENTS.md rule 4). */
export { openKeys } from '../storage/secrets';

/** One object, so that nothing seems to change while there are none. */
const NO_DEPLOYMENTS: SavedDeployments = {};

const CHAT_AUTHOR_KEY = 'chatAuthor';

/** Who this browser is in saved chats (D29): an id, not a person, and the name made up for it. */
const ChatAuthorSchema = z.object({ id: z.string().min(1), generatedName: z.string().min(1) });
type ChatAuthorIdentity = z.infer<typeof ChatAuthorSchema>;

/** This browser's chat identity, made and saved the first time it's needed. */
function loadChatAuthor(): ChatAuthorIdentity {
  const stored = ChatAuthorSchema.safeParse(readJson<unknown>('local', CHAT_AUTHOR_KEY, null));
  if (stored.success) return stored.data;
  const made = { id: crypto.randomUUID(), generatedName: randomAuthorName(Math.random) };
  writeJson('local', CHAT_AUTHOR_KEY, made);
  return made;
}

export const useSettingsStore = defineStore('settings', () => {
  const prefs = createPrefs();
  const {
    languageHint,
    /** Set and cleared by the language's own rules, below. */
    languageAutoReplaced: autoReplaced,
    /** The engine chosen on Setup, kept while the models are gone, so downloading them again brings it back. */
    transcriptionEngine: preferredEngine,
    localTextCleanUp,
    localDevice,
    llmDevice,
    projectModel,
    agentToolBudget,
    agentReadingBudget,
    userName,
  } = prefs.refs;
  const speechPack = useSpeechPackStore();
  /** Whether This computer was the saved choice at start: fixed, so a click while Rust checks doesn't move Setup. */
  const startedLocal = preferredEngine.value === 'local';
  /**
   * Whether Setup offers This computer: the desktop app, with the speech models ready (Phase 36, decision 2). Until
   * Rust first answers, the saved choice is trusted, so Setup doesn't open with ElevenLabs' layout (audit BUG-6).
   */
  const localAvailable = computed(
    () => __DESKTOP__ && (speechPack.checked ? speechPack.status?.state === 'ready' : startedLocal),
  );
  /**
   * The engine that transcribes: ElevenLabs unless This computer is chosen and can run (decision 3). Microsoft Foundry
   * stays chosen while it isn't set up, as after a restart or in a new tab without its key: a recording meant for the
   * user's own resource must not go to ElevenLabs instead (D66, D70).
   */
  const transcriptionEngine = computed<TranscriptionProviderId>(() => {
    if (preferredEngine.value === 'foundry') return 'foundry';
    return localAvailable.value && preferredEngine.value === 'local' ? 'local' : 'elevenlabs';
  });
  function setTranscriptionEngine(engine: TranscriptionProviderId): void {
    preferredEngine.value = engine;
  }
  /** This computer is trusted but not yet confirmed: Next waits for Rust's answer. */
  const engineChecking = computed(
    () => __DESKTOP__ && !speechPack.checked && transcriptionEngine.value === 'local',
  );
  const devices = createDevices({ localDevice, llmDevice });

  const keys = createApiKeys();
  const { elevenLabsKey, claudeKey, geminiKey, foundryKey } = keys;

  const transcription = computed<TranscriptionEngine>(() =>
    getTranscriptionProvider(transcriptionEngine.value),
  );
  const limits = computed(() => transcription.value.limits);

  // --- Microsoft Foundry (D66; Phase 42, decisions 2–4) --------------------------------------------

  /** The resource's name, from the endpoint the user pasted; '' for none. */
  const foundryResource = computed<string>({
    get: () => prefs.refs.foundry.value?.resource ?? '',
    set: (resource) => {
      prefs.refs.foundry.value = { resource, deployments: savedDeployments.value };
    },
  });
  /**
   * The deployments as saved, also of models this version doesn't know. Not returned from the store: those are neither
   * shown nor requested. A computed of its own, so saving the same endpoint again changes nothing that is made from it.
   */
  const savedDeployments = computed<SavedDeployments>(
    () => prefs.refs.foundry.value?.deployments ?? NO_DEPLOYMENTS,
  );
  /** Whether any deployment is saved. One of a model this version doesn't know counts, so transcription goes on. */
  const hasFoundryDeployment = computed(() =>
    Object.values(savedDeployments.value).some((name) => name !== undefined),
  );
  /**
   * The Claude models the user says are deployed, each with its deployment's name. An empty name means the deployment is
   * named after its model, Foundry's default. None at first: prices, labels and saved work trust the user's word.
   */
  const foundryDeployments = computed<FoundryDeployments>(() => {
    const known: Partial<Record<FoundryClaudeModel, string>> = {};
    for (const model of FOUNDRY_CLAUDE_MODELS) known[model] = savedDeployments.value[model];
    return known;
  });
  /** Saves the name of `model`'s deployment, or `undefined` for none, beside the others. */
  function saveDeployment(model: FoundryClaudeModel, name: string | undefined): void {
    prefs.refs.foundry.value = {
      resource: foundryResource.value,
      deployments: { ...savedDeployments.value, [model]: name },
    };
  }
  /** Keeps the resource's name from `text`. Empty removes it; anything else is refused (`false`) and changes nothing. */
  function setFoundryEndpoint(text: string): boolean {
    const resource = text.trim() === '' ? '' : parseFoundryResource(text);
    if (resource === null) return false;
    foundryResource.value = resource;
    return true;
  }
  /** The user says whether `model` is deployed. One that no longer is loses its deployment's name. */
  function setFoundryDeployed(model: FoundryClaudeModel, deployed: boolean): void {
    if (deployed === (foundryDeployments.value[model] !== undefined)) return;
    saveDeployment(model, deployed ? '' : undefined);
  }
  /** Keeps the name of `model`'s deployment. Empty means the model's id. A key is refused (`false`) and changes nothing. */
  function setFoundryDeployment(model: FoundryClaudeModel, text: string): boolean {
    const name = parseFoundryDeployment(text);
    if (name === null || (name !== '' && name === foundryKey.value.trim())) return false;
    saveDeployment(model, name);
    return true;
  }
  /**
   * Foundry once it is set up: the endpoint, the key and a deployment are saved (decision 4). `deployments` has only the
   * models DeScribe offers, so it can be empty: transcription works, and Claude has no deployment.
   */
  const foundry = computed<FoundrySetup | null>(() => {
    const resource = foundryResource.value;
    const key = foundryKey.value.trim();
    const deployments: Partial<Record<FoundryClaudeModel, string>> = {};
    for (const model of FOUNDRY_CLAUDE_MODELS) {
      const name = foundryDeployments.value[model];
      if (name !== undefined) deployments[model] = name.trim() || model;
    }
    if (resource === '' || key === '' || !hasFoundryDeployment.value) return null;
    return { resource, auth: { kind: 'key', key }, deployments };
  });

  /** Whether `model` can run in Foundry: a Claude model's own id, or its project model's. */
  function foundryRuns(model: string): boolean {
    return llmMissing('foundry', model) === null;
  }

  /**
   * What `provider` still needs before a request to `model`: its key, or for Foundry its setup, which is more than a key
   * and includes the model's deployment. `null` for Gemma, whose own errors say that it isn't downloaded.
   */
  function llmMissing(provider: LlmProviderId, model: string): MissingSetup | null {
    return llmSetupFor(provider, model, {
      claudeKey: claudeKey.value,
      geminiKey: geminiKey.value,
      foundry: foundry.value,
      llmDevice: llmDevice.value,
    }).missing;
  }
  /**
   * What `engine` still needs before it can transcribe: ElevenLabs its key, Foundry its setup (decision 4). `null` when
   * it has everything.
   */
  function transcriptionMissing(engine: TranscriptionProviderId): MissingSetup | null {
    return setupFor(engine, {
      elevenLabsKey: elevenLabsKey.value,
      foundry: foundry.value,
      localDevice: localDevice.value,
      localTextCleanUp: localTextCleanUp.value,
    }).missing;
  }

  // --- Options ------------------------------------------------------------------------------------

  /** What can be chosen besides Auto-detect, A–Z by name (DECISIONS.md D37). */
  const languages = computed(() =>
    transcription.value.languages
      .map((code) => ({ code, label: languageName(code) }))
      .sort((a, b) => a.label.localeCompare(b.label, 'en')),
  );

  if (!transcription.value.languages.includes(languageHint.value)) languageHint.value = 'auto';
  // From here on every change is saved, also what the rules below do at once: the language and `autoReplaced` must agree
  // in storage, or the next start could replace a language chosen after this one.
  prefs.startSaving();
  // Not `immediate`: main.ts has already applied the saved one.
  watch(prefs.refs.theme, applyTheme, { flush: 'sync' });
  // When the engine changes, the language follows it (D37, Phase 36). One it doesn't offer becomes Auto-detect, or
  // English for an engine that can't report what it detected (this computer), which Setup then asks for. Auto-detect
  // replaced that way comes back with an engine that can, unless the language was changed in between. That is saved,
  // so it survives a restart (audit BUG-5). While Rust checks the models at start, the engine is the saved one, so a
  // language only this computer offers isn't dropped first (audit BUG-6).
  let settingHint = false;
  function setHint(hint: LanguageHint): void {
    settingHint = true;
    languageHint.value = hint;
    settingHint = false;
    if (hint === 'auto') autoReplaced.value = false;
  }
  watch(
    transcription,
    (provider) => {
      const hint = languageHint.value;
      const offered = hint === 'auto' || provider.languages.includes(hint);
      if (provider.supports.autoDetect) {
        if (!offered || autoReplaced.value) setHint('auto');
        return;
      }
      if (hint !== 'auto' && offered) return;
      setHint(provider.languages.includes('en') ? 'en' : (provider.languages[0] ?? 'auto'));
      autoReplaced.value = hint === 'auto';
    },
    { flush: 'sync', immediate: true },
  );
  watch(
    languageHint,
    () => {
      if (!settingHint) autoReplaced.value = false;
    },
    { flush: 'sync' },
  );

  // --- Project model (Project mode) --------------------------------------------------------------

  /** Whose key the pipeline and the summaries use (DECISIONS.md D26). */
  const projectProvider = computed<LlmProviderId>(() => projectProviderOf(projectModel.value));

  // --- Chat settings (D48) ------------------------------------------------------------------------

  /** What a question to `model` may use, from the two budget levels and the model's reading levels. */
  function agentLimitsFor(model: string): AgentBudgetLimits {
    return agentBudgetLimits(
      agentToolBudget.value,
      agentReadingBudget.value,
      chatLimitsOf(model).readingTokens,
    );
  }
  /** What a question to the project model may use. */
  const agentLimits = computed<AgentBudgetLimits>(() => agentLimitsFor(projectModel.value));

  // --- Chat author (D29) --------------------------------------------------------------------------

  const chatIdentity = shallowRef(loadChatAuthor());
  /** The name made up for this browser, used while **Your name** is empty. */
  const generatedName = computed(() => chatIdentity.value.generatedName);
  /** Who saves this browser's chats: its id, and **Your name** or else the made-up one. */
  const chatAuthor = computed<ChatAuthor>(() => ({
    id: chatIdentity.value.id,
    name: userName.value.trim() || chatIdentity.value.generatedName,
  }));

  /** Deletes the saved preferences and goes back to the defaults. */
  function resetPrefs(): void {
    prefs.reset();
    // A new chat identity: chats saved before read as someone else's (D29).
    removeKey('local', CHAT_AUTHOR_KEY);
    chatIdentity.value = loadChatAuthor();
  }

  return {
    ...keys,
    ...devices,
    foundryResource,
    foundryDeployments,
    hasFoundryDeployment,
    setFoundryEndpoint,
    setFoundryDeployment,
    setFoundryDeployed,
    foundryRuns,
    foundry,
    llmMissing,
    transcriptionMissing,
    languages,
    transcriptionEngine,
    localAvailable,
    engineChecking,
    setTranscriptionEngine,
    transcription,
    limits,
    theme: prefs.refs.theme,
    localTextCleanUp,
    localDevice,
    llmDevice,
    languageHint,
    zeroRetention: prefs.refs.zeroRetention,
    translationProvider: prefs.refs.translationProvider,
    translationModel: prefs.refs.translationModel,
    chooseTranslation: prefs.chooseTranslation,
    hideTranslationNotice: prefs.refs.hideTranslationNotice,
    followPlayback: prefs.refs.followPlayback,
    projectModel,
    projectProvider,
    agentEffort: prefs.refs.agentEffort,
    agentToolBudget,
    agentReadingBudget,
    agentLimits,
    agentLimitsFor,
    userName,
    generatedName,
    chatAuthor,
    resetPrefs,
  };
});
