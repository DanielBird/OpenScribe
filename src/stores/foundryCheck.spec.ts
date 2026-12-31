import { createPinia, setActivePinia } from 'pinia';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { FoundryCheckResults, verifyFoundry } from '../providers';
import { resetKeysForTests } from '../storage/secrets';
import { setUpFoundry } from '../testing/foundry';
import { DEFAULT_FOUNDRY, STRONG_FOUNDRY } from '../testing/modelRoles';
import { useFoundryCheckStore } from './foundryCheck';
import { useSettingsStore } from './settings';

const mocks = vi.hoisted(() => ({ verifyFoundry: vi.fn<typeof verifyFoundry>() }));
vi.mock('../providers', async (original) => ({
  ...(await original<typeof import('../providers')>()),
  verifyFoundry: mocks.verifyFoundry,
}));

const OK = { ok: true, message: 'It works.' };
const WORKS: FoundryCheckResults = {
  speech: OK,
  claude: [{ model: DEFAULT_FOUNDRY.id, result: OK }],
};
const FAILS: FoundryCheckResults = {
  speech: OK,
  claude: [{ model: DEFAULT_FOUNDRY.id, result: { ok: false, message: 'No such deployment.' } }],
};

describe('foundryCheck store (Phase 42)', () => {
  beforeEach(() => {
    localStorage.clear();
    sessionStorage.clear();
    resetKeysForTests();
    mocks.verifyFoundry.mockReset();
    setActivePinia(createPinia());
  });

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
    expect(mocks.verifyFoundry).toHaveBeenCalledWith(settings.foundry, expect.any(AbortSignal));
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
    expect(checker.results).toEqual({
      speech: failed,
      claude: [{ model: DEFAULT_FOUNDRY.id, result: failed }],
    });
  });

  it('forgets a result once anything it tested changes', async () => {
    const { settings, checker } = start();
    const changes = [
      () => settings.setFoundryEndpoint('fabrikam'),
      () => settings.setFoundryDeployment(DEFAULT_FOUNDRY.id, 'other'),
      () => settings.setFoundryDeployed(STRONG_FOUNDRY.id, true),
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

  it('keeps a result when the same endpoint is saved again', async () => {
    const { settings, checker } = start();
    mocks.verifyFoundry.mockResolvedValueOnce(WORKS);
    await checker.check();
    settings.setFoundryEndpoint(settings.foundryResource);
    expect([checker.status, checker.results]).toEqual(['done', WORKS]);
  });

  it('stops a running check on a change, and drops its late answer', async () => {
    const { settings, checker } = start();
    const answer = held();
    const running = checker.check();
    settings.setFoundryDeployment(DEFAULT_FOUNDRY.id, 'other');
    expect(mocks.verifyFoundry.mock.calls[0]![1].aborted).toBe(true);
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
