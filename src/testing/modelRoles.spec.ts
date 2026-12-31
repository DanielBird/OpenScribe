import { describe, expect, it } from 'vitest';
import {
  estimateCostUsd,
  foundryModelId,
  PROJECT_MODELS,
  projectModelLabel,
  projectProviderOf,
  TRANSLATION_MODELS,
} from '../providers/llm/models';
import * as roles from './modelRoles';

const { DEFAULT_CLAUDE, STRONG_CLAUDE, DEFAULT_GEMINI, STRONG_GEMINI } = roles;
const { DEFAULT_FOUNDRY, STRONG_FOUNDRY, PROJECT_LABELS } = roles;

describe('the roles that specs give the models', () => {
  it('are the defaults where they say so', () => {
    expect(PROJECT_MODELS.default).toBe(DEFAULT_CLAUDE.id);
    expect(TRANSLATION_MODELS.claude.default).toBe(STRONG_CLAUDE.id);
    expect(TRANSLATION_MODELS.gemini.options.map((o) => o.id)).toEqual([DEFAULT_GEMINI.id]);
    expect(TRANSLATION_MODELS.foundry.default).toBe(DEFAULT_FOUNDRY.id);
  });

  it.each([
    ['claude', DEFAULT_CLAUDE, STRONG_CLAUDE],
    ['gemini', DEFAULT_GEMINI, STRONG_GEMINI],
    ['foundry', DEFAULT_FOUNDRY, STRONG_FOUNDRY],
  ] as const)('are two models that the project offers from %s', (provider, usual, strong) => {
    expect(usual.id).not.toBe(strong.id);
    expect(strong.prices.output).toBeGreaterThan(usual.prices.output);
    for (const role of [usual, strong]) {
      const id = 'projectId' in role ? role.projectId : role.id;
      const label = 'projectLabel' in role ? role.projectLabel : role.label;
      expect(PROJECT_MODELS.options).toContainEqual({ id, provider, label });
    }
  });

  it('name Foundry’s models and the project’s list as the app does', () => {
    for (const role of [DEFAULT_FOUNDRY, STRONG_FOUNDRY]) {
      expect(role.projectId).toBe(foundryModelId(role.id));
      expect(role.projectLabel).toBe(projectModelLabel(role.projectId));
      expect(projectProviderOf(role.projectId)).toBe('foundry');
      expect(
        estimateCostUsd(role.projectId, {
          inputTokens: 1e6,
          outputTokens: 0,
          cacheReadTokens: 0,
          cacheWriteTokens: 0,
        }),
      ).toBe(role.prices.input);
    }
    expect(PROJECT_LABELS).toEqual(PROJECT_MODELS.options.map((o) => o.label));
  });
});
