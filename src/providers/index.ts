// Which provider the app uses for each job. One place to change, and one place for tests to swap.
import type { LlmProviderId, TranscriptionProviderId } from '../domain/transcript';
import { FOUNDRY_MESSAGES } from './foundry/errors';
import {
  FOUNDRY_CLAUDE_MODELS,
  isFoundryClaudeModel,
  type FoundryClaudeModel,
  type FoundryConnection,
  type FoundryDeployment,
  type FoundrySetup,
} from './foundry/types';
import { claudeProviderOn, createClaudeProvider, verifyClaudeKey } from './llm/claude';
import { claudeAgentOn, createClaudeAgent } from './llm/claudeAgent';
import type { ClaudeService } from './llm/claudeService';
import { foundryService, verifyFoundryClaude } from './llm/foundry/service';
import { createGeminiProvider, verifyGeminiKey } from './llm/gemini';
import { createGeminiAgent } from './llm/geminiAgent';
import { createLocalAgent } from './llm/local/agent';
import { createTauriLlmBridge, type LocalLlmBridge } from './llm/local/bridge';
import { createLocalLlmProvider, type LocalLlmOptions } from './llm/local/provider';
import { recordedModel, type CatalogProviderId } from './llm/models';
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
 * Asking for Gemma in the web build is a programming error: nothing there offers it. Each `local` case below sits
 * behind `__DESKTOP__`, as the local transcription provider's does, so the web build leaves Gemma's code out.
 */
const GEMMA_IS_DESKTOP_ONLY = 'Gemma on this computer is only in the desktop app';

const FOUNDRY_IS_DESKTOP_ONLY = 'Claude in Foundry is only in the desktop app';

/** What one provider needs beyond a key and a model. The others ignore it. */
export interface LlmProviderOptions {
  /** Gemma on this computer (Phase 40): the card to run on and what the request is doing. */
  local?: LocalLlmOptions;
  /** Claude in Foundry (Phase 42): the resource, how to sign in to it, and its deployments. Its key isn't in `apiKey`. */
  foundry?: FoundrySetup;
}

/** The deployment of `model`, or `null` when the user has set none up. */
function deploymentOf(
  { deployments }: FoundrySetup,
  model: FoundryClaudeModel,
): FoundryDeployment | null {
  const name = deployments[model];
  return name === undefined ? null : { name, model };
}

/**
 * Claude on the deployment that runs `model`, a Claude model's own id. Work records `model`, so one without a deployment
 * is a programming error: the caller says what Settings lacks before it asks.
 */
function foundryServiceFor(model: string, setup: FoundrySetup | undefined): ClaudeService {
  if (!setup) throw new Error('Claude in Foundry needs its setup');
  const deployment = isFoundryClaudeModel(model) ? deploymentOf(setup, model) : null;
  if (!deployment) throw new Error(`Foundry has no deployment of ${model}`);
  return foundryService(setup, deployment);
}

export type LlmProviderFactory = (
  id: LlmProviderId,
  apiKey: string,
  model: string,
  options?: LlmProviderOptions,
) => LlmProvider;

const createLlmProvider: LlmProviderFactory = (id, apiKey, model, options = {}) => {
  switch (id) {
    case 'claude':
      return createClaudeProvider({ apiKey, model });
    case 'gemini':
      return createGeminiProvider({ apiKey, model });
    case 'foundry':
      if (__DESKTOP__) {
        return claudeProviderOn(foundryServiceFor(model, options.foundry), model);
      }
      throw new Error(FOUNDRY_IS_DESKTOP_ONLY);
    case 'local':
      if (__DESKTOP__) {
        const bridge = getLocalLlmBridge();
        if (bridge) return createLocalLlmProvider({ ...options.local, bridge, model });
      }
      throw new Error(GEMMA_IS_DESKTOP_ONLY);
  }
};

let llmFactoryOverride: LlmProviderFactory | null = null;

/**
 * Claude or Gemini (DECISIONS.md D7, D11), with the user's key; Claude in the user's Foundry resource (D66); or Gemma on
 * this computer (D63), with no key. `model` is the model that work records.
 */
export function getLlmProvider(
  id: LlmProviderId,
  apiKey: string,
  model: string,
  options?: LlmProviderOptions,
): LlmProvider {
  return (llmFactoryOverride ?? createLlmProvider)(id, apiKey, model, options);
}

/** Replaces the provider factory in tests; `null` restores the real one. */
export function setLlmProviderFactoryForTests(f: LlmProviderFactory | null): void {
  llmFactoryOverride = f;
}

export type AgentProviderFactory = (
  id: LlmProviderId,
  apiKey: string,
  model: string,
  options?: LlmProviderOptions,
) => AgentProvider;

const createAgentProvider: AgentProviderFactory = (id, apiKey, model, options = {}) => {
  switch (id) {
    case 'claude':
      return createClaudeAgent({ apiKey, model });
    case 'gemini':
      return createGeminiAgent({ apiKey, model });
    case 'foundry':
      if (__DESKTOP__) {
        return claudeAgentOn(foundryServiceFor(recordedModel(model), options.foundry), model);
      }
      throw new Error(FOUNDRY_IS_DESKTOP_ONLY);
    case 'local':
      if (__DESKTOP__) {
        const bridge = getLocalLlmBridge();
        if (bridge) return createLocalAgent({ ...options.local, bridge, model });
      }
      throw new Error(GEMMA_IS_DESKTOP_ONLY);
  }
};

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

let agentFactoryOverride: AgentProviderFactory | null = null;

/**
 * The project agent (PROJECTS.md §5.5): Claude or Gemini (DECISIONS.md D26), with the user's key; Claude in the
 * user's Foundry resource (D66), where `model` is a `foundryModelId(…)`; or Gemma on this computer (D63), with
 * no key.
 */
export function getAgentProvider(
  id: LlmProviderId,
  apiKey: string,
  model: string,
  options?: LlmProviderOptions,
): AgentProvider {
  return (agentFactoryOverride ?? createAgentProvider)(id, apiKey, model, options);
}

/** Replaces the agent factory in tests; `null` restores the real one. */
export function setAgentProviderFactoryForTests(f: AgentProviderFactory | null): void {
  agentFactoryOverride = f;
}
