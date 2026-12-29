/**
 * Central animation system: easing tokens, springs and small helpers.
 *
 * Libraries (see docs/animation-libraries.md for the full evaluation):
 * - `bezier-easing` (MIT, ~1 KB) evaluates the cubic-bezier tokens below
 *   in JS so JS-driven and CSS-driven motion share identical curves.
 * - `motion/mini` vanilla `animate` (MIT, WAAPI) drives the motion.
 *   Full `motion` springs measured 31 KB gzip vs 3.3 KB for mini;
 *   overshoot bezier tokens give the same playful settle for our four
 *   UI animations, so mini wins on bundle discipline.
 * - `number-flow` (MIT) is a framework-agnostic custom element for
 *   rolling score digits.
 *
 * Rules: animations never block input, stay under ~600 ms, and are
 * skipped (instant final state) under prefers-reduced-motion.
 */
import BezierEasing from 'bezier-easing';
import { animate } from 'motion/mini';
import 'number-flow';

/** Cubic-bezier control points — single source for CSS vars + JS. */
export const EASE = {
  /** Screen/dialog entrances: fast start, gentle settle, no overshoot. */
  smooth: [0.22, 1, 0.36, 1],
  /** Pops (tiles, stars, badges): playful overshoot, lands quickly. */
  pop: [0.2, 1.55, 0.35, 1],
  /** Press feedback: snappy in, soft out. */
  press: [0.3, 0.9, 0.3, 1],
  /** Exits/dismissals: accelerate away, no bounce. */
  exit: [0.55, 0, 0.85, 0.4],
} as const;

export type EaseName = keyof typeof EASE;

const evaluators = new Map<EaseName, (t: number) => number>();

/** JS evaluator for a token curve (bezier-easing). */
export function easeFn(name: EaseName): (t: number) => number {
  let fn = evaluators.get(name);
  if (!fn) {
    const [x1, y1, x2, y2] = EASE[name];
    fn = BezierEasing(x1, y1, x2, y2);
    evaluators.set(name, fn);
  }
  return fn;
}

/** CSS `cubic-bezier(...)` string for a token curve. */
export function easeCss(name: EaseName): string {
  return `cubic-bezier(${EASE[name].join(', ')})`;
}

/** Duration scale (ms). UI motion never exceeds `slow`. */
export const DUR = { press: 110, fast: 180, base: 280, slow: 450 } as const;

/**
 * Entrance presets: duration + easing token, tuned to read like a
 * spring (one overshoot, settle ≤450 ms) without a physics engine.
 */
export const SPRING = {
  /** End card / dialog entrance. */
  card: { duration: 0.42, ease: [...EASE.pop] },
  /** Small pops: stars, badges, press release. */
  pop: { duration: 0.34, ease: [...EASE.pop] },
  /** Home-card stagger entrance: softer, barely overshoots. */
  rise: { duration: 0.4, ease: [...EASE.smooth] },
} as const;

export function reducedMotion(): boolean {
  return (
    typeof window !== 'undefined' &&
    typeof window.matchMedia === 'function' &&
    window.matchMedia('(prefers-reduced-motion: reduce)').matches
  );
}

/** Publish easing/duration tokens as CSS custom properties on :root. */
export function installAnimTokens(root: HTMLElement = document.documentElement): void {
  for (const name of Object.keys(EASE) as EaseName[]) {
    root.style.setProperty(`--ease-${name}`, easeCss(name));
  }
  for (const [name, ms] of Object.entries(DUR)) {
    root.style.setProperty(`--dur-${name}`, `${ms}ms`);
  }
}

/**
 * Entrance for a card/dialog: rise + scale with one overshoot.
 * WAAPI-backed and interruptible, transform/opacity only.
 */
export function springIn(el: HTMLElement, preset: keyof typeof SPRING = 'card'): void {
  if (reducedMotion()) return;
  animate(
    el,
    { opacity: [0, 1], transform: ['translateY(26px) scale(0.92)', 'translateY(0px) scale(1)'] },
    { ...SPRING[preset] },
  );
}

/** Quick scale pop (stars, badges). `delay` in seconds for staggers. */
export function popIn(el: HTMLElement, delay = 0): void {
  if (reducedMotion()) return;
  animate(
    el,
    { opacity: [0, 1], transform: ['scale(0.3) rotate(-14deg)', 'scale(1) rotate(0deg)'] },
    { ...SPRING.pop, delay },
  );
}

/** Staggered rise for a list of cards (home hub). Subtle, one-shot. */
export function staggerRise(els: HTMLElement[]): void {
  if (reducedMotion()) return;
  els.forEach((el, i) => {
    animate(
      el,
      { opacity: [0, 1], transform: ['translateY(18px) scale(0.97)', 'translateY(0px) scale(1)'] },
      { ...SPRING.rise, delay: Math.min(i, 7) * 0.045 },
    );
  });
}

/**
 * Press feedback on pointerdown (never delays the click): quick squash
 * that springs back. Delegated once for all buttons matching `selector`.
 * Skips elements that manage their own drag/transform (data-no-press).
 */
export function installPressFeedback(selector = 'button'): void {
  document.addEventListener(
    'pointerdown',
    (event) => {
      if (reducedMotion()) return;
      const target = (event.target as HTMLElement | null)?.closest?.(selector) as
        | HTMLElement
        | null;
      if (!target || target.hasAttribute('data-no-press') || target.hasAttribute('disabled')) return;
      // Don't fight elements already transformed by game logic.
      if (target.style.transform) return;
      animate(target, { transform: ['scale(1)', 'scale(0.96)'] }, { duration: DUR.press / 1000, ease: [...EASE.press] });
      const release = () => {
        animate(target, { transform: ['scale(0.96)', 'scale(1)'] }, { ...SPRING.pop });
        window.removeEventListener('pointerup', release);
        window.removeEventListener('pointercancel', release);
      };
      window.addEventListener('pointerup', release);
      window.addEventListener('pointercancel', release);
    },
    { passive: true },
  );
}

interface NumberFlowEl extends HTMLElement {
  value?: number;
  update: (value?: number) => void;
  locales?: string;
}

/**
 * Rolling digits in a score element via the <number-flow> custom
 * element. The host keeps its own text for a11y/fallback; the element
 * is created once and reused. Instant under reduced motion.
 */
export function setRollingNumber(host: HTMLElement, value: number): void {
  const rounded = Math.round(value);
  if (reducedMotion() || typeof customElements === 'undefined' || !customElements.get('number-flow')) {
    host.textContent = String(rounded);
    return;
  }
  let flow = host.querySelector<NumberFlowEl>('number-flow');
  if (!flow) {
    flow = document.createElement('number-flow') as NumberFlowEl;
    flow.locales = 'el-GR';
    host.textContent = '';
    host.appendChild(flow);
    flow.update(rounded);
    return;
  }
  if (flow.value !== rounded) flow.update(rounded);
}

/**
 * Watch for shared end cards (inserted via innerHTML by every game)
 * and give them the spring entrance + staggered star pops, replacing
 * the old CSS keyframes so one system owns the motion.
 */
export function installEndCardAnimation(root: ParentNode = document.body): MutationObserver {
  const seen = new WeakSet<Element>();
  const enhance = (card: Element) => {
    if (seen.has(card)) return;
    seen.add(card);
    springIn(card as HTMLElement, 'card');
    card.querySelectorAll<HTMLElement>('.endcard-star:not(.empty)').forEach((star, i) => {
      popIn(star, 0.12 + i * 0.13);
    });
  };
  root.querySelectorAll('.endcard').forEach(enhance);
  const observer = new MutationObserver((mutations) => {
    for (const m of mutations) {
      m.addedNodes.forEach((node) => {
        if (!(node instanceof Element)) return;
        if (node.classList.contains('endcard')) enhance(node);
        node.querySelectorAll?.('.endcard').forEach(enhance);
      });
    }
  });
  observer.observe(root, { childList: true, subtree: true });
  return observer;
}
