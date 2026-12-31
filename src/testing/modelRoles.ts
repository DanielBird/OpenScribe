// Test only: the cloud models by the part they play, so a spec that needs "a Claude model" or "the stronger one" doesn't
// name a version (Phase 50, decision 9). Made from the records, so a model update changes nothing here. Playwright's
// specs use it too, so it imports only modelFacts.ts, never models.ts, which reads `__DESKTOP__`; modelRoles.spec.ts
// checks that the two agree. A spec about what is offered, or about data an earlier version saved, writes the ids out.
import { OFFERED, type ModelFacts, type ModelPrices } from '../providers/llm/modelFacts';

/** The one with the dearest output. Keeps the union of ids, which the Foundry settings take. */
const strongest = <M extends ModelFacts & { prices: ModelPrices }>(models: readonly M[]): M =>
  models.reduce((a, b) => (b.prices.output > a.prices.output ? b : a));

/** A Claude model as Foundry offers it: `id` is what work records, `projectId` what the project's list and a chat use. */
const inFoundry = <M extends ModelFacts>(model: M) => ({
  ...model,
  projectId: `foundry:${model.id}` as const,
  projectLabel: `${model.label} in Foundry`,
});

/** The project's default model, and the cheaper Claude. */
export const DEFAULT_CLAUDE = OFFERED.claude[0];
/** The stronger Claude: the Translate dialog's default. */
export const STRONG_CLAUDE = strongest(OFFERED.claude);

/** Gemini's default, and the only one that the Translate dialog offers. */
export const DEFAULT_GEMINI = OFFERED.gemini[0];
export const STRONG_GEMINI = strongest(OFFERED.gemini);

/** Foundry's default. It and the next can be other versions than Anthropic's. */
export const DEFAULT_FOUNDRY = inFoundry(OFFERED.foundry[0]);
export const STRONG_FOUNDRY = inFoundry(strongest(OFFERED.foundry));

/** The names in the project's list, in order, without Gemma. */
export const PROJECT_LABELS: readonly string[] = [
  ...[...OFFERED.claude, ...OFFERED.gemini].map((m) => m.label),
  ...OFFERED.foundry.map((m) => inFoundry(m).projectLabel),
];
