import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { PackError, type PackBridge, type PackStatus } from '../providers/packs/bridge';
import { SPEECH_WORDING } from '../providers/transcription/local/wording';
import { createModelPack } from './modelPack';

// What the speech models' and Gemma's stores share is tested through them (speechPack.spec.ts, localModel.spec.ts). This
// is what neither shows by itself.
describe('createModelPack', () => {
  const missing: PackStatus = { state: 'missing', pack: { downloadBytes: 10 } };
  let bridge: PackBridge;

  beforeEach(() => {
    vi.stubGlobal('__DESKTOP__', true);
    bridge = {
      status: vi.fn(() => Promise.resolve(missing)),
      download: vi.fn(() => Promise.resolve()),
      remove: vi.fn(() => Promise.resolve()),
    };
  });
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  const make = (onRefresh?: (bridge: PackBridge) => void) =>
    createModelPack({
      bridge: () => bridge,
      words: SPEECH_WORDING,
      whose: 'the pack’s',
      onRefresh,
    });

  it('tells its store of every refresh, also the ones after a download and a removal', async () => {
    const onRefresh = vi.fn();
    const pack = make(onRefresh);
    await pack.refresh();
    await pack.download();
    await pack.remove();
    expect(onRefresh.mock.calls).toEqual([[bridge], [bridge], [bridge]]);
  });

  it('reads the status again after a download or a removal that failed', async () => {
    const pack = make();
    bridge.download = () => Promise.reject(new PackError('offline', 'x'));
    bridge.remove = () => Promise.reject(new PackError('in-use', 'x'));
    expect(await pack.download()).toBe('failed');
    expect(bridge.status).toHaveBeenCalledTimes(1);
    expect(await pack.remove()).toBe('failed');
    expect(bridge.status).toHaveBeenCalledTimes(2);
  });

  it('is checked, and refuses to work, when there are no commands', async () => {
    const pack = createModelPack({
      bridge: () => null,
      words: SPEECH_WORDING,
      whose: 'the pack’s',
    });
    await pack.refresh();
    expect(pack.checked.value).toBe(true);
    expect(await pack.download()).toBe('refused');
    expect(await pack.remove()).toBe('refused');
  });
});
