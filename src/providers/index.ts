// Which provider the app uses for each job. One place to change, and one place for tests to swap.
import type { LlmProviderId, TranscriptionProviderId } from '../domain/transcript';
import { FOUNDRY_MESSAGES } from './foundry/errors';
import {
  deploymentOf,
  type FoundryClaudeSetup,
  type FoundryConnection,
  type FoundrySetup,
} from './foundry/types';
import { claudeProviderOn, createClaudeProvider, verifyClaudeKey } from './llm/claude';
import { claudeAgentOn, createClaudeAgent } from './llm/claudeAgent';
import { foundryService, verifyFoundryClaude } from './llm/foundry/service';
import { createGeminiProvider, verifyGeminiKey } from './llm/gemini';
import { createGeminiAgent } from './llm/geminiAgent';
import { createLocalAgent } from './llm/local/agent';
import { createTauriLlmBridge, type LocalLlmBridge } from './llm/local/bridge';
import { createLocalLlmProvider, type LocalLlmSetup } from './llm/local/provider';
import {
  FOUNDRY_CLAUDE_MODELS,
  foundryModelId,
  type CatalogProviderId,
  type FoundryClaudeModel,
} from './llm/models';
import type { AgentProvider, LlmProvider } from './llm/types';
import {
  createElevenLabsProvider,
  type ElevenLabsSetup,
} from './transcription/elevenlabs/provider';
import { createTauriFoundryBridge } from './transcription/foundry/bridge';
import { createFoundryProvider } from './transcription/foundry/provider';
import { verifyFoundrySpeech } from './transcription/foundry/verify';
import { createTauriSttBridge, type LocalSttBridge } from './transcription/local/bridge';
import { createLocalProvider, type LocalSetup } from './transcription/local/provider';
import type {
  KeyCheckResult,
  TranscriptionInput,
  TranscriptionProgress,
  TranscriptionProvider,
  TranscriptionRun,
} from './transcription/types';

/**
 * What each transcription engine needs to run, besides the recording and its options. Once `TranscriptionProviderId` has a
 * new engine, the code doesn't compile until it is here, in `transcriptionProviders` below and in `setupFor`
 * (stores/transcriptionRequest.ts).
 */
export interface EngineSetups {
  elevenlabs: ElevenLabsSetup;
  foundry: FoundryConnection;
  local: LocalSetup;
}

/** An engine with its own setup: one of `EngineSetups`, or the one of engine `E`. */
export type EngineSetup<E extends TranscriptionProviderId = TranscriptionProviderId> = {
  [K in E]: { id: K; setup: EngineSetups[K] };
}[E];

type TranscriptionProviders = {
  [E in TranscriptionProviderId]: TranscriptionProvider<EngineSetups[E]>;
};

const transcription: Partial<TranscriptionProviders> = {};
const transcriptionOverrides: Partial<TranscriptionProviders> = {};
let localBridge: LocalSttBridge | null = null;
let localBridgeOverride: LocalSttBridge | null = null;

/**
 * The desktop app's speech commands: the local provider's runs, and the speech models' status, download and removal
 * (Settings). One bridge for both. Only the desktop build calls it: `null` in the web build.
 */
export function getLocalSttBridge(): LocalSttBridge | null {
  if (localBridgeOverride) return localBridgeOverride;
  if (!__DESKTOP__) return null;
  return (localBridge ??= createTauriSttBridge());
}

/** Replaces the local bridge in tests; `null` restores the real one. */
export function setLocalSttBridgeForTests(bridge: LocalSttBridge | null): void {
  localBridgeOverride = bridge;
}

/**
 * The web build offers neither. There they throw rather than fall back to ElevenLabs: a recording meant for this computer
 * or the user's own resource must not go there.
 */
const LOCAL_SPEECH_IS_DESKTOP_ONLY = 'Transcription on this computer is only in the desktop app';
const FOUNDRY_SPEECH_IS_DESKTOP_ONLY =
  'Transcription with Microsoft Foundry is only in the desktop app';

/**
 * ElevenLabs, or in the desktop app this computer's speech models (DECISIONS.md D11, D50) or the user's Microsoft
 * Foundry resource (D66). The web build has only ElevenLabs: `__DESKTOP__` is false there, so the other providers and
 * their Tauri code are left out of the bundle.
 */
const transcriptionProviders: {
  [E in TranscriptionProviderId]: () => TranscriptionProviders[E];
} = {
  elevenlabs: () => (transcription.elevenlabs ??= createElevenLabsProvider()),
  foundry: () => {
    if (!__DESKTOP__) throw new Error(FOUNDRY_SPEECH_IS_DESKTOP_ONLY);
    return (transcription.foundry ??= createFoundryProvider(createTauriFoundryBridge()));
  },
  local: () => {
    const bridge = __DESKTOP__ ? getLocalSttBridge() : null;
    if (!__DESKTOP__ || !bridge) throw new Error(LOCAL_SPEECH_IS_DESKTOP_ONLY);
    return (transcription.local ??= createLocalProvider(bridge));
  },
};

/** The provider of engine `id`. To run one, use `transcribeWith`. */
export function getTranscriptionProvider<E extends TranscriptionProviderId>(
  id: E,
): TranscriptionProviders[E] {
  return transcriptionOverrides[id] ?? transcriptionProviders[id]();
}

/** Transcribes `input` with the engine `engine` sets up. */
export function transcribeWith<E extends TranscriptionProviderId>(
  engine: EngineSetup<E>,
  input: TranscriptionInput,
  opts: { signal: AbortSignal; onProgress: (p: TranscriptionProgress) => void },
): Promise<TranscriptionRun> {
  return getTranscriptionProvider(engine.id).transcribe(input, engine.setup, opts);
}

/** Replaces a provider in tests (ElevenLabs if no id is given); `null` restores the real one. */
export function setTranscriptionProviderForTests<E extends TranscriptionProviderId = 'elevenlabs'>(
  p: TranscriptionProviders[E] | null,
  id: E = 'elevenlabs' as E,
): void {
  if (p) transcriptionOverrides[id] = p;
  else delete transcriptionOverrides[id];
}

let localLlmBridge: LocalLlmBridge | null = null;
let localLlmBridgeOverride: LocalLlmBridge | null = null;

/**
 * The desktop app's Gemma commands: the local provider's requests, and Gemma's status, download and removal
 * (Settings). Only the desktop build calls it: `null` in the web build.
 */
export function getLocalLlmBridge(): LocalLlmBridge | null {
  if (localLlmBridgeOverride) return localLlmBridgeOverride;
  if (!__DESKTOP__) return null;
  return (localLlmBridge ??= createTauriLlmBridge());
}

/** Replaces Gemma's bridge in tests; `null` restores the real one. */
export function setLocalLlmBridgeForTests(bridge: LocalLlmBridge | null): void {
  localLlmBridgeOverride = bridge;
}

/**
 * Asking for Gemma in the web build is a programming error: nothing there offers it. Both `local` factories below sit
 * behind `__DESKTOP__`, as the local transcription provider does, so the web build leaves Gemma's code out.
 */
const GEMMA_IS_DESKTOP_ONLY = 'Gemma on this computer is only in the desktop app';

const FOUNDRY_IS_DESKTOP_ONLY = 'Claude in Foundry is only in the desktop app';

/** A provider that needs only the user's key. `model` is the model that work records. */
export interface KeyedLlmSetup {
  apiKey: string;
  model: string;
}

/**
 * What each language model provider needs to run, its model included. Once `LlmProviderId` has a new provider, the code
 * doesn't compile until it is here, in `llmFactories` below and in `llmSetupFor` (stores/llmRequest.ts).
 */
export interface LlmSetups {
  claude: KeyedLlmSetup;
  gemini: KeyedLlmSetup;
  /** Claude in Foundry (Phase 42). Its model is the one its deployment runs. */
  foundry: FoundryClaudeSetup;
  /** Gemma on this computer (Phase 40): the card to run on and what the request is doing. */
  local: LocalLlmSetup;
}

/** A provider with its own setup: one of `LlmSetups`, or the one of provider `P`. */
export type LlmSetup<P extends LlmProviderId = LlmProviderId> = {
  [K in P]: { id: K; setup: LlmSetups[K] };
}[P];

/** The two things a provider can be made as, from the same setup. */
interface LlmFactories<Setup> {
  /** For translation and summaries. */
  provider(setup: Setup): LlmProvider;
  /** For the project chat. */
  agent(setup: Setup): AgentProvider;
}

const llmFactories: { [P in LlmProviderId]: LlmFactories<LlmSetups[P]> } = {
  claude: { provider: createClaudeProvider, agent: createClaudeAgent },
  gemini: { provider: createGeminiProvider, agent: createGeminiAgent },
  foundry: {
    provider(setup) {
      if (!__DESKTOP__) throw new Error(FOUNDRY_IS_DESKTOP_ONLY);
      return claudeProviderOn(foundryService(setup, setup.deployment), setup.deployment.model);
    },
    // Its model says that it runs in Foundry, so a chat started there never goes on at Anthropic, or the other way round.
    agent(setup) {
      if (!__DESKTOP__) throw new Error(FOUNDRY_IS_DESKTOP_ONLY);
      const { deployment } = setup;
      return claudeAgentOn(foundryService(setup, deployment), foundryModelId(deployment.model));
    },
  },
  local: {
    provider(setup) {
      const bridge = __DESKTOP__ ? getLocalLlmBridge() : null;
      if (!__DESKTOP__ || !bridge) throw new Error(GEMMA_IS_DESKTOP_ONLY);
      return createLocalLlmProvider({ ...setup, bridge });
    },
    agent(setup) {
      const bridge = __DESKTOP__ ? getLocalLlmBridge() : null;
      if (!__DESKTOP__ || !bridge) throw new Error(GEMMA_IS_DESKTOP_ONLY);
      return createLocalAgent({ ...setup, bridge });
    },
  },
};

const createLlmProvider = <P extends LlmProviderId>(llm: LlmSetup<P>): LlmProvider =>
  llmFactories[llm.id].provider(llm.setup);

export type LlmProviderFactory = (llm: LlmSetup) => LlmProvider;
let llmFactoryOverride: LlmProviderFactory | null = null;

/**
 * Claude or Gemini (DECISIONS.md D7, D11), with the user's key; Claude in the user's Foundry resource (D66); or Gemma on
 * this computer (D63), with no key.
 */
export function getLlmProvider(llm: LlmSetup): LlmProvider {
  return (llmFactoryOverride ?? createLlmProvider)(llm);
}

/** Replaces the provider factory in tests; `null` restores the real one. */
export function setLlmProviderFactoryForTests(f: LlmProviderFactory | null): void {
  llmFactoryOverride = f;
}

const createAgentProvider = <P extends LlmProviderId>(llm: LlmSetup<P>): AgentProvider =>
  llmFactories[llm.id].agent(llm.setup);

export type AgentProviderFactory = (llm: LlmSetup) => AgentProvider;
let agentFactoryOverride: AgentProviderFactory | null = null;

/** The project agent (PROJECTS.md §5.5) on the same providers as `getLlmProvider` (DECISIONS.md D26, D63, D66). */
export function getAgentProvider(llm: LlmSetup): AgentProvider {
  return (agentFactoryOverride ?? createAgentProvider)(llm);
}

/** Replaces the agent factory in tests; `null` restores the real one. */
export function setAgentProviderFactoryForTests(f: AgentProviderFactory | null): void {
  agentFactoryOverride = f;
}

/** Checks a Claude or Gemini key without sending any text. Rejects only when `signal` aborts. */
export function verifyLlmKey(
  id: CatalogProviderId,
  apiKey: string,
  signal: AbortSignal,
): Promise<KeyCheckResult> {
  return id === 'claude' ? verifyClaudeKey(apiKey, signal) : verifyGeminiKey(apiKey, signal);
}

/** Each of Verify's checks sends next to nothing, so no answer by then means that none is coming. */
const FOUNDRY_CHECK_LIMIT_MS = 30_000;

/** `check`, ended and explained when it takes too long. Rejects only when `signal` aborts. */
async function withinLimit(
  check: (signal: AbortSignal) => Promise<KeyCheckResult>,
  signal: AbortSignal,
): Promise<KeyCheckResult> {
  const late = new AbortController();
  const timer = setTimeout(() => late.abort(), FOUNDRY_CHECK_LIMIT_MS);
  try {
    return await check(AbortSignal.any([signal, late.signal]));
  } catch (err) {
    if (signal.aborted || !late.signal.aborted) throw err;
    return { ok: false, message: FOUNDRY_MESSAGES.noAnswer };
  } finally {
    clearTimeout(timer);
  }
}

/** What Verify found: transcription, and each Claude model that has a deployment. */
export interface FoundryCheckResults {
  speech: KeyCheckResult;
  claude: readonly { model: FoundryClaudeModel; result: KeyCheckResult }[];
}

/**
 * Checks transcription and every Claude deployment of the user's Foundry resource, for Settings' Verify (Phase 42,
 * decision 3). The results come together, so each check has a time limit: one that gets no answer can't hide the others'.
 * Rejects only when `signal` aborts.
 */
export async function verifyFoundry(
  setup: FoundrySetup,
  signal: AbortSignal,
): Promise<FoundryCheckResults> {
  if (!__DESKTOP__) throw new Error(FOUNDRY_IS_DESKTOP_ONLY);
  const deployed = FOUNDRY_CLAUDE_MODELS.flatMap((model) => deploymentOf(setup, model) ?? []);
  const [speech, claude] = await Promise.all([
    withinLimit((s) => verifyFoundrySpeech(setup, s), signal),
    Promise.all(
      deployed.map(async (deployment) => ({
        model: deployment.model,
        result: await withinLimit((s) => verifyFoundryClaude(setup, deployment, s), signal),
      })),
    ),
  ]);
  return { speech, claude };
}
