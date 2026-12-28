import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { effectScope, ref, shallowRef, type EffectScope } from 'vue';
import { edgeSpeed, gapAt, indexAfterDrop, useReorder } from './useReorder';

describe('gapAt', () => {
  it('counts the rows whose middle is above the pointer', () => {
    const middles = [20, 60, 100];
    expect([-5, 19, 21, 60, 61, 99, 101, 900].map((y) => gapAt(middles, y))).toEqual([
      0, 0, 1, 1, 2, 2, 3, 3,
    ]);
    expect(gapAt([], 10)).toBe(0);
  });
});

describe('indexAfterDrop', () => {
  it('is the index in the list without the dragged row, and null where nothing changes', () => {
    expect([0, 1, 2, 3].map((gap) => indexAfterDrop(0, gap))).toEqual([null, null, 1, 2]);
    expect([0, 1, 2, 3].map((gap) => indexAfterDrop(1, gap))).toEqual([0, null, null, 2]);
    expect([0, 1, 2, 3].map((gap) => indexAfterDrop(2, gap))).toEqual([0, 1, null, null]);
  });
});

describe('edgeSpeed', () => {
  it('is nothing in the middle, and grows to the edge and no further', () => {
    expect(edgeSpeed(200, 0, 400)).toBe(0);
    expect(edgeSpeed(48, 0, 400)).toBe(0);
    expect(edgeSpeed(24, 0, 400)).toBeLessThan(0);
    expect(edgeSpeed(0, 0, 400)).toBeLessThan(edgeSpeed(24, 0, 400));
    expect(edgeSpeed(-500, 0, 400)).toBe(edgeSpeed(0, 0, 400));
    expect(edgeSpeed(376, 0, 400)).toBe(-edgeSpeed(24, 0, 400));
  });

  it('leaves a middle that doesn’t scroll in a low list', () => {
    expect(edgeSpeed(30, 0, 60)).toBe(0);
    expect(edgeSpeed(5, 0, 60)).toBeLessThan(0);
    expect(edgeSpeed(0, 0, 0)).toBe(0);
  });
});

describe('useReorder', () => {
  const ROW = 40;
  let scope: EffectScope;
  let frames: Map<number, FrameRequestCallback>;
  let listeners: number;
  let captured: Set<number>;

  beforeEach(() => {
    frames = new Map();
    captured = new Set();
    listeners = 0;
    let lastFrame = 0;
    vi.stubGlobal('requestAnimationFrame', (callback: FrameRequestCallback) => {
      frames.set(++lastFrame, callback);
      return lastFrame;
    });
    vi.stubGlobal('cancelAnimationFrame', (id: number) => frames.delete(id));
    const { addEventListener, removeEventListener } = window;
    vi.spyOn(window, 'addEventListener').mockImplementation((...args: unknown[]) => {
      listeners++;
      Reflect.apply(addEventListener, window, args);
    });
    vi.spyOn(window, 'removeEventListener').mockImplementation((...args: unknown[]) => {
      listeners--;
      Reflect.apply(removeEventListener, window, args);
    });
  });

  afterEach(() => {
    scope.stop();
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
    document.body.innerHTML = '';
  });

  /** Rows a, b, c and d, 40 px high each from 0, in a list 160 px high. */
  function setup() {
    const ids = ref(['a', 'b', 'c', 'd']);
    const list = document.createElement('ol');
    document.body.append(list);
    list.getBoundingClientRect = () => new DOMRect(0, 0, 100, 4 * ROW);
    for (const index of ids.value.keys()) {
      const row = document.createElement('li');
      row.getBoundingClientRect = () => new DOMRect(0, index * ROW - list.scrollTop, 100, ROW);
      list.append(row);
    }
    const onMove = vi.fn<(id: string, to: number) => void>();
    scope = effectScope();
    const reorder = scope.run(() =>
      useReorder({ list: shallowRef(list), ids: () => ids.value, onMove }),
    )!;
    const handle = document.createElement('span');
    handle.setPointerCapture = (id) => void captured.add(id);
    handle.hasPointerCapture = (id) => captured.has(id);
    handle.releasePointerCapture = (id) => void captured.delete(id);
    let pressed = 'a';
    handle.addEventListener('pointerdown', (event) => reorder.onPointerDown(event, pressed));
    const press = (id: string, y: number, init: PointerEventInit = {}) => {
      pressed = id;
      handle.dispatchEvent(
        new PointerEvent('pointerdown', {
          pointerId: 1,
          isPrimary: true,
          button: 0,
          clientY: y,
          ...init,
        }),
      );
    };
    return { ids, list, onMove, press, ...reorder };
  }

  const send = (type: string, y = 0, init: PointerEventInit = {}) =>
    window.dispatchEvent(new PointerEvent(type, { pointerId: 1, buttons: 1, clientY: y, ...init }));
  const expectAllGone = () => {
    expect(frames.size).toBe(0);
    expect(listeners).toBe(0);
    expect(captured.size).toBe(0);
  };

  it('shows where a row will land, and moves it when it is let go', () => {
    const { press, draggingId, landing, onMove } = setup();
    press('a', 20);
    expect(captured).toEqual(new Set([1]));
    send('pointermove', 90);
    expect([draggingId.value, landing.value]).toEqual(['a', 2]);
    send('pointermove', 159);
    expect(landing.value).toBe(4);
    expect(onMove).not.toHaveBeenCalled();
    send('pointerup', 90);
    expect(onMove.mock.calls).toEqual([['a', 1]]);
    expect([draggingId.value, landing.value]).toEqual([null, null]);
    expectAllGone();
  });

  it('is a press, not a drag, until the pointer has moved a little', () => {
    const { press, draggingId, onMove } = setup();
    press('a', 39);
    send('pointermove', 41);
    expect(draggingId.value).toBeNull();
    send('pointerup', 200);
    expect(onMove).not.toHaveBeenCalled();
    expectAllGone();
  });

  it('shows no line, and moves nothing, beside the row itself', () => {
    const { press, landing, onMove } = setup();
    press('b', 60);
    send('pointermove', 95);
    expect(landing.value).toBeNull();
    send('pointerup', 95);
    expect(onMove).not.toHaveBeenCalled();
  });

  it.each<[string, (list: ReturnType<typeof setup>) => void]>([
    ['pointercancel', () => send('pointercancel')],
    ['lost capture', () => send('lostpointercapture')],
    ['a button let go out of sight', () => send('pointermove', 90, { buttons: 0 })],
    ['the window losing focus', () => window.dispatchEvent(new Event('blur'))],
    ['Escape', () => window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }))],
    ['a file added or removed', ({ ids }) => (ids.value = ['a', 'b', 'c'])],
    ['unmounting', () => scope.stop()],
  ])('is cancelled by %s, and leaves nothing behind', (_what, cancel) => {
    const list = setup();
    list.press('a', 20);
    send('pointermove', 90);
    expect(frames.size).toBe(1);
    cancel(list);
    expect([list.draggingId.value, list.landing.value]).toEqual([null, null]);
    expectAllGone();
    send('pointerup', 90);
    expect(list.onMove).not.toHaveBeenCalled();
  });

  it('keeps Escape from a dialog around the list, only while a row is held', () => {
    const { press } = setup();
    const heard = vi.fn();
    document.body.addEventListener('keydown', heard);
    const escape = () => {
      const event = new KeyboardEvent('keydown', {
        key: 'Escape',
        bubbles: true,
        cancelable: true,
      });
      document.body.dispatchEvent(event);
      return event.defaultPrevented;
    };
    press('a', 20);
    send('pointermove', 90);
    expect(escape()).toBe(true);
    expect(heard).not.toHaveBeenCalled();
    expect(escape()).toBe(false);
    expect(heard).toHaveBeenCalledTimes(1);
    document.body.removeEventListener('keydown', heard);
  });

  it('ignores another pointer, and a button that isn’t the main one', () => {
    const { press, draggingId, onMove } = setup();
    press('a', 20, { button: 2 });
    expect(captured.size).toBe(0);
    press('a', 20);
    press('c', 100, { pointerId: 2, isPrimary: false });
    send('pointermove', 90, { pointerId: 2 });
    expect(draggingId.value).toBeNull();
    send('pointermove', 90);
    send('pointerup', 150, { pointerId: 2 });
    send('pointercancel', 150, { pointerId: 2 });
    expect(draggingId.value).toBe('a');
    send('pointerup', 90);
    expect(onMove.mock.calls).toEqual([['a', 1]]);
  });

  it('scrolls while the pointer is held still at the edge, and follows the rows', () => {
    const { press, list, landing } = setup();
    press('a', 20);
    send('pointermove', 118);
    const before = landing.value;
    let now = performance.now();
    for (let i = 0; i < 30; i++) {
      const [[id, callback]] = [...frames] as [[number, FrameRequestCallback]];
      frames.delete(id);
      callback((now += 16));
    }
    expect(list.scrollTop).toBeGreaterThan(20);
    expect(landing.value).toBeGreaterThan(before!);
  });
});
