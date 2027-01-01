// The saved preferences of the settings store (DECISIONS.md D87). A field of `PrefsSchema` is loaded, saved on every change
// and reset by what is here, so a new preference needs no more than its line in the schema, and one in what settings.ts
// returns. Two kinds need more: preferences that load only together (`SAVED_WITH`), and one with parts that change
// separately (`mergeFoundry`).
import { shallowRef, watch, type ShallowRef } from 'vue';
import { BUDGET_LEVELS } from '../../features/agent/limits';
import type { LlmProviderId } from '../../domain/transcript';
import { z } from '../../lib/zod';
import { isFoundryResourceName } from '../../providers/foundry/resource';
import {
  AGENT_EFFORTS,
  DEFAULT_AGENT_EFFORT,
  defaultProjectModelFor,
  FOUNDRY_CLAUDE_MODELS,
  isKnownModel,
  isProjectModel,
  projectReplacementOf,
  replacementOf,
  TRANSLATION_MODELS,
} from '../../providers/llm/models';
import { readJson, removeKey, writeJson } from '../../storage/local';

const PREFS_KEY = 'prefs';

const DeploymentNameSchema = z.string().optional().catch(undefined);

/** Persisted preferences. Each field falls back on its own, so one bad value doesn't reset the rest. */
const PrefsSchema = z.object({
  /** The page's colours: light unless the user chooses otherwise, also after an update. `system` follows Windows (D99). */
  theme: z.enum(['system', 'light', 'dark']).catch('light'),
  /** `'auto'` or a language code; the store falls back to Auto for one the provider doesn't offer. */
  languageHint: z.string().catch('auto'),
  /** Auto-detect was replaced by English for This computer, so ElevenLabs gives it back (D56). */
  languageAutoReplaced: z.boolean().catch(false),
  zeroRetention: z.boolean().catch(false),
  /**
   * The provider and model of the last translation, offered first next time. `'local'` is Gemma, in the desktop app
   * only (Phase 40, decision 10); the web build reads it as Claude. `'foundry'` is Claude in Foundry (D66, D70).
   */
  translationProvider: z.enum(['claude', 'gemini', 'local', 'foundry']).catch('claude'),
  translationModel: z.string().optional().catch(undefined),
  /** "Don't show again" on the translation data notice. */
  hideTranslationNotice: z.boolean().catch(false),
  /** Scroll the transcript to the turn being played. */
  followPlayback: z.boolean().catch(true),
  /** The model for project work (DECISIONS.md D23). */
  projectModel: z.string().optional().catch(undefined),
  /** The chat's effort and budgets per question (D48). */
  agentEffort: z.enum(AGENT_EFFORTS).catch(DEFAULT_AGENT_EFFORT),
  agentToolBudget: z.enum(BUDGET_LEVELS).catch('medium'),
  agentReadingBudget: z.enum(BUDGET_LEVELS).catch('medium'),
  /** The name saved with your chats (D29); empty for the one made up for this browser. */
  userName: z.string().catch(''),
  /**
   * Where recordings are transcribed, as chosen on Setup (DECISIONS.md D53, D70). `'local'` is used only in the desktop
   * app, while the speech models are ready; otherwise it reads as ElevenLabs.
   */
  transcriptionEngine: z.enum(['elevenlabs', 'local', 'foundry']).catch('elevenlabs'),
  /** Drop fillers and doubled words from a local transcript (the maintainer, 2026-11-15). No UI yet. */
  localTextCleanUp: z.boolean().catch(true),
  /**
   * Where the speech models run in the desktop app (Phase 37, decision 3): the processor, or a graphics card by its
   * name and which of the cards with that name it is. Kept while the card is gone, so it comes back with it.
   */
  localDevice: z
    .union([
      z.literal('cpu'),
      z.object({ name: z.string().min(1), nth: z.number().int().nonnegative() }),
    ])
    .catch('cpu'),
  /**
   * The card Gemma runs on in the desktop app (Phase 40, decision 5), by its name and place among the cards with that
   * name. Optional: without one, Rust uses the first dedicated card, else the first integrated one.
   */
  llmDevice: z
    .object({ name: z.string().min(1), nth: z.number().int().nonnegative() })
    .optional()
    .catch(undefined),
  /**
   * The user's Microsoft Foundry resource (Phase 42, decisions 2 and 3); its key is in secrets.ts. The resource becomes
   * part of a host, so a saved one is checked again.
   */
  foundry: z
    .object({
      resource: z.string().refine(isFoundryResourceName).catch(''),
      /** By model id. One that this version doesn't know is kept too: a retired model's, or a newer DeScribe's. */
      deployments: z.record(z.string(), DeploymentNameSchema).catch({}),
    })
    .optional()
    .catch(undefined),
});
type StoredPrefs = z.infer<typeof PrefsSchema>;

/** The preferences as the app uses them: both models are always ones it offers. */
export type Prefs = Omit<StoredPrefs, 'translationModel' | 'projectModel'> & {
  translationModel: string;
  projectModel: string;
};
export type Theme = Prefs['theme'];
export type PrefRefs = { [K in keyof Prefs]-?: ShallowRef<Prefs[K]> };

const isRecord = (v: unknown): v is Record<string, unknown> =>
  typeof v === 'object' && v !== null && !Array.isArray(v);

const readPrefs = (): StoredPrefs => PrefsSchema.parse(readJson('local', PREFS_KEY, {}, isRecord));

/** The saved theme, for the start: the settings store must not exist yet (DECISIONS.md D67). */
export const savedTheme = (): Theme => readPrefs().theme;

/** Merges into the stored object, so prefs saved elsewhere survive. */
function savePrefs(prefs: Partial<StoredPrefs>): void {
  writeJson('local', PREFS_KEY, { ...readJson('local', PREFS_KEY, {}, isRecord), ...prefs });
}

/** `saved` while it is offered, else what replaced it, or `undefined` for the default (D65). */
function offeredModel(
  saved: string | undefined,
  isOffered: (id: string) => boolean,
  replacementFor: (id: string) => string | undefined,
): string | undefined {
  if (saved === undefined || isOffered(saved)) return saved;
  const replacement = replacementFor(saved);
  return replacement !== undefined && isOffered(replacement) ? replacement : undefined;
}

/**
 * What the app uses for `stored`:
 * - **The translation provider:** Gemma only in the desktop app. The web build's storage is another browser's, but a
 *   saved Gemma reads as Claude.
 * - **The models:** one that its provider still offers stays. A retired one moves to its replacement at the same provider
 *   (D65), and a missing or unknown one is the default: the provider's for translation, and Foundry's for a project model
 *   in Foundry (D66). Foundry's may have no deployment: what needs one says so.
 *
 * Whether the language is offered depends on the engine, so settings.ts looks at that.
 */
function usable(stored: StoredPrefs): Prefs {
  const translationProvider: LlmProviderId =
    __DESKTOP__ || stored.translationProvider !== 'local' ? stored.translationProvider : 'claude';
  return {
    ...stored,
    translationProvider,
    translationModel:
      offeredModel(
        stored.translationModel,
        (id) => isKnownModel(translationProvider, id),
        (id) => replacementOf(translationProvider, id),
      ) ?? TRANSLATION_MODELS[translationProvider].default,
    projectModel:
      offeredModel(stored.projectModel, isProjectModel, projectReplacementOf) ??
      defaultProjectModelFor(stored.projectModel),
  };
}

/**
 * Saves a model that has moved to its replacement (D65), since the watchers don't run for the first value. A default in
 * place of an unknown model isn't saved: a newer DeScribe may know that one. Nor is Claude in place of Gemma in the web
 * build: the replacement is looked up at the provider that is stored.
 */
function saveReplaced(stored: StoredPrefs, loaded: Prefs): void {
  const { translationProvider, translationModel, projectModel } = stored;
  if (
    translationModel !== undefined &&
    loaded.translationModel === replacementOf(translationProvider, translationModel)
  )
    savePrefs({ translationModel: loaded.translationModel });
  if (projectModel !== undefined && loaded.projectModel === projectReplacementOf(projectModel))
    savePrefs({ projectModel: loaded.projectModel });
}

/** Every field of the schema, in its order. */
const PREF_NAMES = Object.keys(PrefsSchema.shape) as (keyof Prefs)[];

/**
 * What is saved with a preference because it can't be loaded without it: each translation provider has its own default
 * model, so one of the two alone loads as another choice.
 */
const SAVED_WITH: { readonly [K in keyof Prefs]?: keyof Prefs } = {
  translationProvider: 'translationModel',
  translationModel: 'translationProvider',
};

type SavedFoundry = NonNullable<Prefs['foundry']>;
/** The deployments of any model id. Only settings.ts reads them: what is shown or requested is in `FoundryDeployments`. */
export type SavedDeployments = Readonly<SavedFoundry['deployments']>;
const NO_FOUNDRY: SavedFoundry = { resource: '', deployments: {} };

/**
 * What to store when this tab's Foundry goes from `before` to `value`: `stored`, with only the parts that changed. `null`
 * when none did. The user changes the endpoint and each deployment separately, and another tab may have saved the others
 * since this one read them. Its earlier endpoint must not come back: recordings, text and the key would go there.
 * A deployment of a model this version doesn't know is never changed here, so it stays as it is stored.
 */
function mergeFoundry(
  stored: SavedFoundry = NO_FOUNDRY,
  before: SavedFoundry = NO_FOUNDRY,
  value: SavedFoundry = NO_FOUNDRY,
): SavedFoundry | null {
  const newResource = value.resource !== before.resource;
  const changed = FOUNDRY_CLAUDE_MODELS.filter(
    (model) => value.deployments[model] !== before.deployments[model],
  );
  if (!newResource && changed.length === 0) return null;
  const deployments = { ...stored.deployments };
  for (const model of changed) deployments[model] = value.deployments[model];
  return { resource: newResource ? value.resource : stored.resource, deployments };
}

function saveFoundry(value: Prefs['foundry'], before: Prefs['foundry']): void {
  const { foundry: stored } = readPrefs();
  const foundry = mergeFoundry(stored, before, value);
  if (foundry) savePrefs({ foundry });
}

/**
 * Loads the preferences: `refs` has one ref for each. Changes are saved from `startSaving` on. Replace a value, never
 * change it in place: the refs are shallow.
 */
export function createPrefs() {
  const stored = readPrefs();
  const loaded = usable(stored);
  saveReplaced(stored, loaded);

  // TypeScript can't follow which value belongs to which name through a loop, so the names and the refs meet in casts.
  const refs = Object.fromEntries(
    PREF_NAMES.map((name) => [name, shallowRef(loaded[name])]),
  ) as unknown as PrefRefs;
  const refOf = (name: keyof Prefs) => refs[name] as ShallowRef<unknown>;

  /** Saves each preference whenever it changes. Until then the start can adjust one without storing that. */
  function startSaving(): void {
    for (const name of PREF_NAMES) {
      if (name === 'foundry') {
        // The one preference with parts that change separately, so only those that did are saved (`mergeFoundry`).
        watch(refs.foundry, saveFoundry, { flush: 'sync' });
        continue;
      }
      const other = SAVED_WITH[name];
      watch(
        refOf(name),
        (value) => savePrefs({ [name]: value, ...(other && { [other]: refOf(other).value }) }),
        { flush: 'sync' },
      );
    }
  }

  /**
   * The provider and model of a translation that starts, saved even if both stay as they are: the default may be shown in
   * place of a stored model that can't be used, and the watchers don't see that it has been chosen (audit UPD-1).
   */
  function chooseTranslation(translationProvider: LlmProviderId, translationModel: string): void {
    refs.translationProvider.value = translationProvider;
    refs.translationModel.value = translationModel;
    savePrefs({ translationProvider, translationModel });
  }

  /** Goes back to the defaults, and deletes what is saved. */
  function reset(): void {
    const defaults = usable(PrefsSchema.parse({}));
    for (const name of PREF_NAMES) refOf(name).value = defaults[name];
    // The watchers have just saved the defaults (flush: 'sync'); remove them instead.
    removeKey('local', PREFS_KEY);
  }

  return { refs, startSaving, chooseTranslation, reset };
}
