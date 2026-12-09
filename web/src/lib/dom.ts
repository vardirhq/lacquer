/** Small DOM and motion helpers shared by the UI modules. */

export const $ = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T;

export const all = <T extends HTMLElement = HTMLElement>(sel: string, root: ParentNode = document) => [
  ...root.querySelectorAll<T>(sel),
];

/** Sets the text of every element marked `data-bind="name"`. */
export function bind(name: string, text: string): void {
  for (const el of all(`[data-bind="${name}"]`)) el.textContent = text;
}

export const reducedMotion = () => window.matchMedia("(prefers-reduced-motion: reduce)").matches;

/** Restarts a CSS entrance animation by removing and re-adding its class. */
export function replay(el: Element, cls: string): void {
  el.classList.remove(cls);
  void (el as HTMLElement).offsetWidth;
  el.classList.add(cls);
}

/**
 * Counts the number shown in `el` from its last value (kept in
 * `data-value`) to `to`, easing out. Without a last value it just shows `to`.
 */
export function countTo(el: HTMLElement, to: number, format: (v: number) => string, ms = 700): void {
  const from = Number(el.dataset.value ?? NaN);
  el.dataset.value = String(to);
  if (reducedMotion() || !Number.isFinite(from) || !Number.isFinite(to) || from === to) {
    el.textContent = format(to);
    return;
  }
  const start = performance.now();
  const step = (now: number) => {
    // A newer count has taken over.
    if (el.dataset.value !== String(to)) return;
    const t = Math.min(1, (now - start) / ms);
    el.textContent = format(from + (to - from) * (1 - (1 - t) ** 3));
    if (t < 1) requestAnimationFrame(step);
  };
  requestAnimationFrame(step);
}
