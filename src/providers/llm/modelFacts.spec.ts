import { afterEach, describe, expect, it, vi } from 'vitest';

describe("the models' records", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.resetModules();
  });

  it('load where __DESKTOP__ is not defined, as in Playwright, and have an id each', async () => {
    vi.stubGlobal('__DESKTOP__', false); // so that afterEach restores it
    Reflect.deleteProperty(globalThis, '__DESKTOP__');
    expect(typeof __DESKTOP__).toBe('undefined');
    vi.resetModules();
    const { MODELS } = await import('./modelFacts');
    expect(MODELS.length).toBeGreaterThan(0);
    expect(new Set(MODELS.map((m) => m.id)).size).toBe(MODELS.length);
  });
});
