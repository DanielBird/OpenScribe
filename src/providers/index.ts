// Which provider the app uses for each job. One place to change, and one place for tests to swap.
import type { LlmProviderId, TranscriptionProviderId } from '../domain/transcript';
import { createClaudeProvider, verifyClaudeKey } from './llm/claude';
import { createClaudeAgent } from './llm/claudeAgent';
import { createGeminiProvider, verifyGeminiKey } from './llm/gemini';
import { createGeminiAgent } from './llm/geminiAgent';
import { createLocalAgent } from './llm/local/agent';
import { createTauriLlmBridge, type LocalLlmBridge } from './llm/local/bridge';
import { createLocalLlmProvider, type LocalLlmOptions } from './llm/local/provider';
import type { CatalogProviderId } from './llm/models';
import type { AgentProvider, LlmProvider } from './llm/types';
import { createElevenLabsProvider } from './transcription/elevenlabs/provider';
import { createTauriSttBridge, type LocalSttBridge } from './transcription/local/bridge';
import { createLocalProvider } from './transcription/local/provider';
import type { KeyCheckResult, TranscriptionProvider } from './transcription/types';

const transcription: Partial<Record<TranscriptionProviderId, TranscriptionProvider>> = {};
const transcriptionOverrides: Partial<Record<TranscriptionProviderId, TranscriptionProvider>> = {};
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

/** Nothing offers Foundry until its providers are built (Phase 42, tasks 3 and 7), and the web build never does. */
const FOUNDRY_UNAVAILABLE = 'Microsoft Foundry is not available in this build';

/**
 * ElevenLabs, or this computer's speech models in the desktop app (DECISIONS.md D11, D50). The web build has only
 * ElevenLabs: `__DESKTOP__` is false there, so the local provider and its Tauri code are left out of the bundle.
 * Foundry throws rather than fall back: a recording meant for the user's own resource must not go to ElevenLabs.
 */
export function getTranscriptionProvider(
  id: TranscriptionProviderId = 'elevenlabs',
): TranscriptionProvider {
  const override = transcriptionOverrides[id];
  if (override) return override;
  if (__DESKTOP__ && id === 'local') {
    const bridge = getLocalSttBridge();
    if (bridge) return (transcription.local ??= createLocalProvider(bridge));
  }
  if (id === 'foundry') throw new Error(FOUNDRY_UNAVAILABLE);
  return (transcription.elevenlabs ??= createElevenLabsProvider());
}

/** Replaces a provider in tests (ElevenLabs if no id is given); `null` restores the real one. */
export function setTranscriptionProviderForTests(
  p: TranscriptionProvider | null,
  id: TranscriptionProviderId = 'elevenlabs',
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

/**
 * `local` is for Gemma on this computer (Phase 40): the card to run on and what the request is doing. The cloud
 * providers ignore it.
 */
export type LlmProviderFactory = (
  id: LlmProviderId,
  apiKey: string,
  model: string,
  local?: LocalLlmOptions,
) => LlmProvider;

const createLlmProvider: LlmProviderFactory = (id, apiKey, model, local = {}) => {
  switch (id) {
    case 'claude':
      return createClaudeProvider({ apiKey, model });
    case 'gemini':
      return createGeminiProvider({ apiKey, model });
    case 'foundry':
      throw new Error(FOUNDRY_UNAVAILABLE);
    case 'local':
      if (__DESKTOP__) {
        const bridge = getLocalLlmBridge();
        if (bridge) return createLocalLlmProvider({ ...local, bridge, model });
      }
      throw new Error(GEMMA_IS_DESKTOP_ONLY);
  }
};

let llmFactoryOverride: LlmProviderFactory | null = null;

/** Claude or Gemini (DECISIONS.md D7, D11), with the user's key, or Gemma on this computer (D63), with none. */
export function getLlmProvider(
  id: LlmProviderId,
  apiKey: string,
  model: string,
  local?: LocalLlmOptions,
): LlmProvider {
  return (llmFactoryOverride ?? createLlmProvider)(id, apiKey, model, local);
}

/** Replaces the provider factory in tests; `null` restores the real one. */
export function setLlmProviderFactoryForTests(f: LlmProviderFactory | null): void {
  llmFactoryOverride = f;
}

export type AgentProviderFactory = (
  id: LlmProviderId,
  apiKey: string,
  model: string,
  local?: LocalLlmOptions,
) => AgentProvider;

const createAgentProvider: AgentProviderFactory = (id, apiKey, model, local = {}) => {
  switch (id) {
    case 'claude':
      return createClaudeAgent({ apiKey, model });
    case 'gemini':
      return createGeminiAgent({ apiKey, model });
    case 'foundry':
      throw new Error(FOUNDRY_UNAVAILABLE);
    case 'local':
      if (__DESKTOP__) {
        const bridge = getLocalLlmBridge();
        if (bridge) return createLocalAgent({ ...local, bridge, model });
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

let agentFactoryOverride: AgentProviderFactory | null = null;

/**
 * The project agent (PROJECTS.md §5.5): Claude or Gemini (DECISIONS.md D26), with the user's key, or Gemma on this
 * computer (D63), with none.
 */
export function getAgentProvider(
  id: LlmProviderId,
  apiKey: string,
  model: string,
  local?: LocalLlmOptions,
): AgentProvider {
  return (agentFactoryOverride ?? createAgentProvider)(id, apiKey, model, local);
}

/** Replaces the agent factory in tests; `null` restores the real one. */
export function setAgentProviderFactoryForTests(f: AgentProviderFactory | null): void {
  agentFactoryOverride = f;
}
