import { onScopeDispose, readonly, ref, watch, type Ref } from 'vue';

// Dragging a list's rows into another order, with pointer events: in the desktop app the page gets no HTML drag and drop
// (DECISIONS.md D53, D92). The rows stay where they are while one is dragged. The caller draws a line in the gap where it
// will land, and changes the order in `onMove`, so there is nothing to put back when a drag is cancelled.

/** How far the pointer moves before a press becomes a drag, in CSS pixels. */
const THRESHOLD = 4;
/** How near the list's top or bottom edge the pointer makes it scroll, in CSS pixels. */
const EDGE = 48;
/** The fastest it scrolls, at the edge and beyond, in CSS pixels a second. */
const MAX_SPEED = 900;

/** The gap at `y` between rows with these middles: 0 is above the first row, `middles.length` below the last. */
export function gapAt(middles: readonly number[], y: number): number {
  return middles.filter((middle) => middle < y).length;
}

/** The index that row `from` gets if it is dropped in `gap`. Null for the gaps beside it, which change nothing. */
export function indexAfterDrop(from: number, gap: number): number | null {
  if (gap === from || gap === from + 1) return null;
  return gap > from ? gap - 1 : gap;
}

/** How fast a list from `top` to `bottom` scrolls with the pointer at `y`, in pixels a second. Up is negative. */
export function edgeSpeed(y: number, top: number, bottom: number): number {
  const edge = Math.min(EDGE, (bottom - top) / 3);
  if (edge <= 0) return 0;
  const speed = (into: number) => Math.min(1, into / edge) * MAX_SPEED;
  if (y < top + edge) return -speed(top + edge - y);
  if (y > bottom - edge) return speed(y - (bottom - edge));
  return 0;
}

interface Press {
  id: string;
  pointerId: number;
  handle: HTMLElement;
  startY: number;
  y: number;
}

/**
 * `list` is the scrolling element, whose children are the rows in the order of `ids`. Call `onPointerDown` from a row's
 * handle, which needs `touch-action: none`. `onMove` gets the row and its new index.
 */
export function useReorder(options: {
  list: Readonly<Ref<HTMLElement | null>>;
  ids: () => readonly string[];
  onMove: (id: string, to: number) => void;
}) {
  const draggingId = ref<string | null>(null);
  /** The gap where the row will land, as in `gapAt`. Null when it would stay where it is. */
  const landing = ref<number | null>(null);
  let press: Press | null = null;
  let frame = 0;
  let lastFrame = 0;
  /** Scrolling too small for a whole pixel yet. */
  let carry = 0;

  function currentGap(y: number): number {
    const rows = Array.from(options.list.value?.children ?? []);
    const middles = rows.map((row) => {
      const { top, bottom } = row.getBoundingClientRect();
      return (top + bottom) / 2;
    });
    return gapAt(middles, y);
  }

  function updateLanding(): void {
    if (!press) return;
    const gap = currentGap(press.y);
    const moves = indexAfterDrop(options.ids().indexOf(press.id), gap) !== null;
    landing.value = moves ? gap : null;
  }

  /** Each frame of a drag: scrolls at the list's edges, and follows rows that move under a pointer that is still. */
  function onFrame(now: number): void {
    const list = options.list.value;
    if (!press || !list) return;
    const { top, bottom } = list.getBoundingClientRect();
    const seconds = Math.min(now - lastFrame, 50) / 1000;
    lastFrame = now;
    carry += edgeSpeed(press.y, top, bottom) * seconds;
    const pixels = Math.trunc(carry);
    carry -= pixels;
    if (pixels !== 0) list.scrollTop += pixels;
    updateLanding();
    frame = requestAnimationFrame(onFrame);
  }

  function onPointerDown(event: PointerEvent, id: string): void {
    if (press || !event.isPrimary || event.button !== 0) return;
    const handle = event.currentTarget as HTMLElement;
    press = {
      id,
      pointerId: event.pointerId,
      handle,
      startY: event.clientY,
      y: event.clientY,
    };
    handle.setPointerCapture(event.pointerId);
    // On the window: a captured handle that leaves the page doesn't get these events any more.
    window.addEventListener('pointermove', onPointerMove);
    window.addEventListener('pointerup', onPointerUp);
    window.addEventListener('pointercancel', onPointerLost);
    window.addEventListener('lostpointercapture', onPointerLost);
    window.addEventListener('keydown', onKeydown, true);
    window.addEventListener('blur', end);
  }

  /** Every way out of a press or a drag goes through here. */
  function end(): void {
    if (!press) return;
    const { handle, pointerId } = press;
    press = null;
    cancelAnimationFrame(frame);
    window.removeEventListener('pointermove', onPointerMove);
    window.removeEventListener('pointerup', onPointerUp);
    window.removeEventListener('pointercancel', onPointerLost);
    window.removeEventListener('lostpointercapture', onPointerLost);
    window.removeEventListener('keydown', onKeydown, true);
    window.removeEventListener('blur', end);
    if (handle.hasPointerCapture(pointerId)) handle.releasePointerCapture(pointerId);
    draggingId.value = null;
    landing.value = null;
  }

  function onPointerMove(event: PointerEvent): void {
    if (!press || event.pointerId !== press.pointerId) return;
    // The button was let go where the page couldn't see it.
    if ((event.buttons & 1) === 0) {
      end();
      return;
    }
    press.y = event.clientY;
    if (draggingId.value === null) {
      if (Math.abs(press.y - press.startY) < THRESHOLD) return;
      draggingId.value = press.id;
      lastFrame = performance.now();
      carry = 0;
      frame = requestAnimationFrame(onFrame);
    }
    updateLanding();
  }

  function onPointerUp(event: PointerEvent): void {
    if (!press || event.pointerId !== press.pointerId) return;
    const { id } = press;
    const to =
      draggingId.value === null
        ? null
        : indexAfterDrop(options.ids().indexOf(id), currentGap(event.clientY));
    end();
    if (to !== null) options.onMove(id, to);
  }

  function onPointerLost(event: PointerEvent): void {
    if (event.pointerId === press?.pointerId) end();
  }

  /** Escape puts the row back. A dialog around the list doesn't get it, so it stays open. */
  function onKeydown(event: KeyboardEvent): void {
    if (event.key !== 'Escape') return;
    event.preventDefault();
    event.stopPropagation();
    end();
  }

  // The rows changed under the drag: where it would land no longer means what the user saw.
  watch(() => options.ids().join('\n'), end, { flush: 'sync' });
  onScopeDispose(end);

  return { draggingId: readonly(draggingId), landing: readonly(landing), onPointerDown };
}
