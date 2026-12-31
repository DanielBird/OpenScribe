// Test only: a made-up Claude model that is retired in favour of another made-up one, since no Claude model has been
// retired yet (Phase 50, trials A and B). Both are only added to the tables of the modules it is given: the real models
// stay as they are, so an update of theirs changes nothing here, and the app's own functions run on the tables.
import type { LlmProviderId } from '../domain/transcript';
import * as sharedFacts from '../providers/llm/modelFacts';
import * as sharedModels from '../providers/llm/models';

const madeUp = (id: string, label: string): sharedFacts.ModelFacts => ({
  id,
  provider: 'claude',
  label,
  prices: { input: 1, output: 2, cacheRead: 3, cacheWrite: 4 },
  chat: sharedFacts.CLOUD_CHAT,
});
export const OLD_CLAUDE = madeUp('claude-made-up-8', 'Made-up 8');
export const NEW_CLAUDE = madeUp('claude-made-up-9', 'Made-up 9');

/** Where `OLD_CLAUDE` is retired. At Anthropic only, Foundry still offers it, and doesn't have `NEW_CLAUDE`. */
export type RetiredAt = 'everywhere' | 'anthropic';

/**
 * Adds the two to `models` and `facts`, which the spec imports after `vi.resetModules()`, before what it tests. It throws
 * for the modules that the spec's own imports share, whose tables must stay as they are.
 */
export function addRetiredClaude(
  models: typeof sharedModels,
  facts: typeof sharedFacts,
  at: RetiredAt,
): void {
  if (models.PROJECT_MODELS === sharedModels.PROJECT_MODELS || facts.MODELS === sharedFacts.MODELS)
    throw new Error('addRetiredClaude: call vi.resetModules() and import fresh modules first');

  const everywhere = at === 'everywhere';
  const inFoundry = everywhere ? NEW_CLAUDE : OLD_CLAUDE;
  const offer = (
    provider: LlmProviderId,
    { id, label }: sharedFacts.ModelFacts,
    projectId = id,
  ) => {
    (models.TRANSLATION_MODELS[provider].options as { id: string; label: string }[]).push({
      id,
      label,
    });
    (models.PROJECT_MODELS.options as sharedModels.ProjectModel[]).push({
      id: projectId,
      provider,
      label,
    });
  };
  offer('claude', NEW_CLAUDE);
  offer('foundry', inFoundry, `foundry:${inFoundry.id}`);
  (models.FOUNDRY_CLAUDE_MODELS as string[]).push(inFoundry.id);

  (facts.MODELS as sharedFacts.ModelFacts[]).push(NEW_CLAUDE, ...(everywhere ? [] : [OLD_CLAUDE]));
  (models.RETIRED_MODELS as Record<string, unknown>)[OLD_CLAUDE.id] = {
    provider: 'claude',
    ...(everywhere && { label: OLD_CLAUDE.label }),
    replacedBy: { claude: NEW_CLAUDE.id, ...(everywhere && { foundry: NEW_CLAUDE.id }) },
  };
}
