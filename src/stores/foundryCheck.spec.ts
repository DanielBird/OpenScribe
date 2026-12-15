import { createPinia, setActivePinia } from 'pinia';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { verifyFoundry } from '../providers';
import { setUpFoundry, TEST_DEPLOYMENT } from '../testing/foundry';
import { useFoundryCheckStore, type FoundryCheckResults } from './foundryCheck';
import { useSettingsStore } from './settings';

const mocks = vi.hoisted(() => ({ verifyFoundry: vi.fn<typeof verifyFoundry>() }));
vi.mock('../providers', async (original) => ({
  ...(await original<typeof import('../providers')>()),
  verifyFoundry: mocks.verifyFoundry,
}));

const OK = { ok: true, message: 'It works.' };
const WORKS: FoundryCheckResults = { speech: OK, claude: OK };
const FAILS: FoundryCheckResults = {
  speech: OK,
  claude: { ok: false, message: 'No such deployment.' },
};

describe('foundryCheck store (Phase 42)', () => {
  beforeEach(() => {
    localStorage.clear();
    sessionStorage.clear();
    mocks.verifyFoundry.mockReset();
    vi.stubGlobal('__DESKTOP__', true);
    setActivePinia(createPinia());
  });

  afterEach(() => vi.unstubAllGlobals());

  function start() {
    const settings = useSettingsStore();
    setUpFoundry(settings);
    return { settings, checker: useFoundryCheckStore() };
  }

  /** A check that answers when the test says so. */
  function held() {
    let answer!: (results: FoundryCheckResults) => void;
    mocks.verifyFoundry.mockReturnValueOnce(new Promise((resolve) => (answer = resolve)));
    return (results: FoundryCheckResults) => answer(results);
  }

  it('checks the Foundry in Settings and keeps what it found', async () => {
    const { settings, checker } = start();
    const answer = held();
    const running = checker.check();
    expect([checker.status, checker.results]).toEqual(['checking', null]);
    expect(mocks.verifyFoundry).toHaveBeenCalledWith(
      settings.foundry,
      { name: TEST_DEPLOYMENT, model: 'claude-sonnet-5-5' },
      expect.any(AbortSignal),
    );
    answer(FAILS);
    await running;
    expect([checker.status, checker.results]).toEqual(['done', FAILS]);
  });

  it('does nothing until Foundry is set up', async () => {
    const checker = useFoundryCheckStore();
    await checker.check();
    expect(mocks.verifyFoundry).not.toHaveBeenCalled();
    expect(checker.status).toBe('idle');
  });

  it('says so when the check itself fails', async () => {
    const { checker } = start();
    mocks.verifyFoundry.mockRejectedValueOnce(new Error('unexpected'));
    await checker.check();
    expect(checker.status).toBe('done');
    const failed = { ok: false, message: "Microsoft Foundry couldn't be checked. Try again." };
    expect(checker.results).toEqual({ speech: failed, claude: failed });
  });

  it('forgets a result once anything it tested changes', async () => {
    const { settings, checker } = start();
    const changes = [
      () => settings.setFoundryEndpoint('fabrikam'),
      () => (settings.foundryDeployment = 'other'),
      () => (settings.foundryModel = 'claude-opus-5-5'),
      () => (settings.foundryKey = 'test-key-2'),
      () => settings.forgetAllKeys(),
    ];
    for (const change of changes) {
      mocks.verifyFoundry.mockResolvedValueOnce(WORKS);
      await checker.check();
      expect(checker.results).toEqual(WORKS);
      change();
      expect([checker.status, checker.results]).toEqual(['idle', null]);
    }
  });

  it('stops a running check on a change, and drops its late answer', async () => {
    const { settings, checker } = start();
    const answer = held();
    const running = checker.check();
    settings.foundryDeployment = 'other';
    expect(mocks.verifyFoundry.mock.calls[0]![2].aborted).toBe(true);
    expect(checker.status).toBe('idle');
    answer(WORKS);
    await running;
    expect([checker.status, checker.results]).toEqual(['idle', null]);
  });

  it('keeps the newest of two checks', async () => {
    const { checker } = start();
    const first = held();
    const second = held();
    const running = [checker.check(), checker.check()];
    second(FAILS);
    first(WORKS);
    await Promise.all(running);
    expect([checker.status, checker.results]).toEqual(['done', FAILS]);
  });
});
