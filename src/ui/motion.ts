// Animations measured by hand, for changes in height that CSS can't animate (the search results).

export const TIMING: KeyframeAnimationOptions = {
  duration: 220,
  easing: 'cubic-bezier(0.22, 1, 0.36, 1)',
};

export const prefersReducedMotion = () =>
  window.matchMedia('(prefers-reduced-motion: reduce)').matches;

/** Starts an animation. Cancelling it, as the next click may, rejects its `finished`, which nothing need wait on. */
export function play(
  el: Element,
  keyframes: Keyframe[],
  options: KeyframeAnimationOptions = TIMING,
): Animation {
  const animation = el.animate(keyframes, options);
  animation.finished.catch(() => undefined);
  return animation;
}

/**
 * Grows a list that was `from` px tall to show its new items, `fresh`, which fade in. It grows as far as will be seen in
 * `area`, its scroll area, once the first new item is scrolled into view.
 */
export function growList(
  list: HTMLElement,
  from: number,
  fresh: HTMLElement[],
  area: HTMLElement,
): void {
  const first = fresh[0];
  if (!first) return;
  const listTop = list.getBoundingClientRect().top;
  const seen =
    Math.max(area.getBoundingClientRect().bottom, first.getBoundingClientRect().bottom) - listTop;
  const to = Math.min(list.offsetHeight, Math.max(from, seen));
  // Clipped, not hidden: a list that could scroll would scroll itself to the first new item below.
  list.style.overflow = 'clip';
  const grow = play(list, [{ height: `${from}px` }, { height: `${to}px` }]);
  const done = () => list.style.removeProperty('overflow');
  void grow.finished.then(done, done);
  for (const item of fresh) {
    if (item.getBoundingClientRect().top - listTop > to) break;
    play(item, [{ opacity: 0 }, { opacity: 1 }]);
  }
}

/** Ends a list's growing at once. */
export function settleList(list: HTMLElement): void {
  for (const el of [list, ...list.children]) {
    for (const animation of el.getAnimations()) animation.cancel();
  }
  list.style.removeProperty('overflow');
}
