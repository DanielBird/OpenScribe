import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { effectScope, type EffectScope } from 'vue';
import { useLightCopy } from './useLightCopy';

describe('useLightCopy', () => {
  const root = document.documentElement;
  let scope: EffectScope;
  let frames: Map<number, FrameRequestCallback>;
  let animations: Partial<CSSTransition>[];

  beforeEach(() => {
    vi.useFakeTimers();
    frames = new Map();
    let id = 0;
    vi.stubGlobal('requestAnimationFrame', (callback: FrameRequestCallback) => {
      frames.set(++id, callback);
      return id;
    });
    vi.stubGlobal('cancelAnimationFrame', (frame: number) => frames.delete(frame));
    animations = [];
    document.getAnimations = () => animations as Animation[];
    select(false);
    root.dataset.theme = 'dark';
    scope = effectScope();
    scope.run(useLightCopy);
  });

  afterEach(() => {
    scope.stop();
    delete root.dataset.theme;
    delete root.dataset.copying;
    Reflect.deleteProperty(document, 'getAnimations');
    vi.useRealTimers();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  function select(isCollapsed: boolean) {
    vi.spyOn(window, 'getSelection').mockReturnValue({ isCollapsed } as Selection);
  }

  function windowsIsDark(matches: boolean) {
    vi.spyOn(window, 'matchMedia').mockReturnValue({ matches } as MediaQueryList);
  }

  function fire(type = 'copy') {
    document.body.dispatchEvent(new Event(type, { bubbles: true, cancelable: true }));
  }

  function drawFrame() {
    const due = [...frames.values()];
    frames.clear();
    for (const callback of due) callback(0);
  }

  it.each(['copy', 'cut'])('makes a dark page light for a %s, until the next frame', (type) => {
    fire(type);
    expect(root.dataset.copying).toBe('');
    expect(root.dataset.theme).toBe('dark');
    drawFrame();
    expect(root.dataset.copying).toBeUndefined();
    expect(root.dataset.theme).toBe('dark');
    expect(vi.getTimerCount()).toBe(0);
  });

  it('ends the fades both changes start, but no animation', () => {
    const fade = { transitionProperty: 'color', finish: vi.fn() };
    const spinner = { finish: vi.fn() };
    animations = [fade, spinner];
    fire();
    expect(fade.finish).toHaveBeenCalledTimes(1);
    drawFrame();
    expect(fade.finish).toHaveBeenCalledTimes(2);
    expect(spinner.finish).not.toHaveBeenCalled();
  });

  it('puts the page back when no frame is drawn', () => {
    fire();
    vi.advanceTimersByTime(100);
    expect(root.dataset.copying).toBeUndefined();
    expect(frames.size).toBe(0);
  });

  it('puts the page back once after two copies in a row', () => {
    fire();
    fire();
    expect(frames.size).toBe(1);
    expect(vi.getTimerCount()).toBe(1);
    drawFrame();
    expect(root.dataset.copying).toBeUndefined();
  });

  it('follows Windows under System', () => {
    root.dataset.theme = 'system';
    windowsIsDark(false);
    fire();
    expect(root.dataset.copying).toBeUndefined();
    windowsIsDark(true);
    fire();
    expect(root.dataset.copying).toBe('');
  });

  it('leaves a light page alone', () => {
    delete root.dataset.theme;
    windowsIsDark(true);
    fire();
    expect(root.dataset.copying).toBeUndefined();
  });

  it('does nothing without a selection on the page, as in a field', () => {
    select(true);
    fire();
    expect(root.dataset.copying).toBeUndefined();
  });

  it('leaves a copy that something else has handled, as the summary editor does', () => {
    const handle = (event: Event) => event.preventDefault();
    document.body.addEventListener('copy', handle);
    fire();
    document.body.removeEventListener('copy', handle);
    expect(root.dataset.copying).toBeUndefined();
  });

  it('puts the page back and stops listening when the app goes', () => {
    fire();
    scope.stop();
    expect(root.dataset.copying).toBeUndefined();
    fire();
    expect(root.dataset.copying).toBeUndefined();
  });
});
