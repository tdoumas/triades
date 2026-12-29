# Animation libraries — evaluation for this project

Context: vanilla TypeScript + Vite PWA, no React, phone-first, offline
precache budget. A library only fits if it works without a framework,
is small, and does not block touch input. Evaluated 2026-12-29.

| Library | What it is | Framework | Licence | Verdict |
|---|---|---|---|---|
| affectUI | Animated UI components | React | — | ❌ React components; adopting means shipping React for decoration |
| NumberFlow (`number-flow`) | Rolling digit transitions | Vanilla custom element (+ React/Vue/Svelte wrappers) | MIT | ✅ Adopted for score digits (`setRollingNumber` in `src/anim.ts`) |
| Magic UI | Micro-interaction components (marquees, beams, shimmer…) | React + Tailwind | MIT | ❌ React/Tailwind component catalogue; effects are landing-page oriented |
| Liquid Glass React | Glassmorphism refraction effect | React | MIT | ❌ React-only, heavy visual effect, poor fit for kids' game boards |
| dnd kit | Drag and drop toolkit | React | MIT | ❌ React-only; our drag (blocks, solitaire, draw) is custom pointer logic tuned per game |
| Bézier Easing (`bezier-easing`) | Cubic-bezier evaluator | Vanilla, ~1 KB | MIT | ✅ Adopted as the easing-token evaluator shared by JS + CSS |
| Motion (`motion`) | Animation engine with springs | Vanilla `animate` + optional React API | MIT | ✅ Adopted `motion/mini` (WAAPI) — see bundle note |
| React Bits | Animated text/background components | React | MIT | ❌ React-only text effects; reading-heavy UI is wrong for the youngest player |
| Animate UI | Animated toggles/primitives | React | MIT | ❌ React-only; our toggles are plain buttons with CSS |

## What was implemented (`src/anim.ts`)

- **Easing tokens** — one source of truth, mirrored to CSS custom
  properties (`--ease-*`, `--dur-*`) and evaluated in JS with
  `bezier-easing`:
  - `smooth` `cubic-bezier(0.22, 1, 0.36, 1)` — entrances, no overshoot
  - `pop` `cubic-bezier(0.2, 1.55, 0.35, 1)` — tiles/stars/badges, one overshoot
  - `press` `cubic-bezier(0.3, 0.9, 0.3, 1)` — button squash
  - `exit` `cubic-bezier(0.55, 0, 0.85, 0.4)` — dismissals
  - Durations: press 110 ms · fast 180 ms · base 280 ms · slow 450 ms
    (nothing in the UI exceeds ~600 ms)
- **Entrance presets (Motion mini + overshoot beziers)** — playful but
  fast, interruptible, settle ≤450 ms:
  - `card` 420 ms `pop` ease — end-card entrance (rise+scale)
  - `pop` 340 ms `pop` ease — stars (staggered), press release
  - `rise` 400 ms `smooth` ease — home-card stagger (45 ms steps)
- **Bundle note** — measured with esbuild (min+gzip): full `motion`
  `animate` 31.0 KB, `motion/mini` 3.3 KB, `number-flow` 5.2 KB,
  `bezier-easing` 0.4 KB. Physics springs were not worth +28 KB gzip
  for four UI animations; the overshoot `pop` curve reads the same.
  Total delta: JS +6.9 KB gzip, precache 1425.6 → 1451.8 KiB.
- **Rolling score** — `<number-flow>` in the Τριάδες score pill.
- **Press feedback** — delegated `pointerdown` squash on buttons;
  never delays the click, skips drag-managed elements
  (`data-no-press` or inline transform).
- All helpers honour `prefers-reduced-motion` (instant final state)
  and animate transform/opacity only.

Ideas borrowed in spirit from the React catalogues (staggered card
entrance, pop micro-interactions, rolling numbers) are implemented
with the three adopted vanilla libraries instead of porting components.
