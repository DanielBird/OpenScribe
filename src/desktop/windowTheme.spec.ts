import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { setWindowTheme } from './windowTheme';

const ipc = vi.hoisted(() => ({
  invokeCommand: vi.fn<(command: string, args?: Record<string, unknown>) => Promise<unknown>>(),
}));
vi.mock('./ipc', () => ({ invokeCommand: ipc.invokeCommand }));

const settle = () => new Promise((resolve) => setTimeout(resolve, 0));
const sent = () => ipc.invokeCommand.mock.calls.map(([, args]) => args?.theme);

describe('the window’s theme', () => {
  beforeEach(() => {
    ipc.invokeCommand.mockReset().mockResolvedValue(null);
  });
  afterEach(async () => {
    await settle();
    vi.restoreAllMocks();
  });

  it.each(['system', 'light', 'dark'] as const)('sends %s at once', (theme) => {
    setWindowTheme(theme);
    expect(ipc.invokeCommand.mock.calls).toEqual([['set_window_theme', { theme }]]);
  });

  it('sends one at a time, and of quick changes only the last', async () => {
    let answer = (_: unknown): void => {};
    ipc.invokeCommand.mockReturnValueOnce(new Promise((resolve) => (answer = resolve)));
    setWindowTheme('light');
    setWindowTheme('dark');
    setWindowTheme('system');
    await settle();
    expect(sent()).toEqual(['light']);

    answer(null);
    await settle();
    expect(sent()).toEqual(['light', 'system']);
  });

  it('logs a failure, and still sends the next choice', async () => {
    const logged = vi.spyOn(console, 'error').mockImplementation(() => {});
    const refused = new Error('refused');
    ipc.invokeCommand.mockRejectedValueOnce(refused);
    setWindowTheme('dark');
    setWindowTheme('system');
    await settle();
    expect(logged.mock.calls).toEqual([[expect.any(String), refused]]);
    expect(sent()).toEqual(['dark', 'system']);

    setWindowTheme('light');
    expect(sent()).toEqual(['dark', 'system', 'light']);
  });
});
