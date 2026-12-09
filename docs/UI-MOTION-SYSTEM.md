# UI Motion System

Animation layer for `apps/web`, built on [Motion for React](https://motion.dev) (`motion` package, imported from `motion/react`).

## Goals

- One consistent motion language across the app: same durations, easings, distances and stagger.
- Subtle, professional feedback (hover, press, navigation, reveals) without distracting from content.
- Respect `prefers-reduced-motion` everywhere.
- Only animate `transform` and `opacity` (compositor-friendly); no layout-affecting properties.

## Architecture

```
src/lib/motion.ts        design tokens + shared variants (framework-agnostic)
src/components/motion.tsx  reusable motion components
src/components/ui.tsx      primitives (Button, Card, Alert, Modal, …) that consume the tokens
src/main.tsx               <MotionConfig reducedMotion="user"> global switch
```

`MotionConfig reducedMotion="user"` makes Motion drop transform/layout animations when the OS asks for
reduced motion, while keeping opacity fades. Components that need finer control also call
`useReducedMotion()` (for example `PageTransition` never slides when reduced motion is on).

## Tokens (`src/lib/motion.ts`)

| Token | Value | Use |
| --- | --- | --- |
| `DURATION.fast` | 180 ms | exits, micro-feedback, tab crossfade |
| `DURATION.standard` | 300 ms | page enter, dropdowns |
| `DURATION.entrance` | 500 ms | scroll reveals |
| `EASE_OUT` | `[0.22, 1, 0.36, 1]` | everything entering |
| `EASE_IN_OUT` | `[0.65, 0, 0.35, 1]` | reversible/looping motion |
| `SPRING.soft` | stiffness 320, damping 32, mass 0.9 | cards, containers |
| `SPRING.snappy` | stiffness 500, damping 34, mass 0.7 | buttons, dropdowns |
| `STAGGER` | 60 ms | lists and grids |
| `DISTANCE` | xs 6 · sm 8 · md 12 · lg 20 px | slide amounts |

Variants: `fadeIn`, `fadeUp`, `fadeUpSmall`, `scaleIn`, `popIn`, and `staggerContainer(stagger, delay)`.

## Reusable components (`src/components/motion.tsx`)

| Component | What it does | When to use |
| --- | --- | --- |
| `PageTransition` | Route enter/exit fade + 8 px lift, keyed by pathname; `initial={false}` skips first paint | Wrapped around router outlets in `Layouts.tsx` |
| `Reveal` | Fades/slides in when scrolled into view (once) | Section headings, hero visuals, auth panels |
| `StaggerGroup` / `StaggerItem` | Parent/child pair for staggered lists | Card grids, unit lists, dashboard stats |
| `HoverLift` | Spring lift + press scale | Any clickable tile that is not already a `Card` |
| `TabPanel` | Crossfade between tab panels keyed by `tabKey` | Admin tabs, any `useState` tab switcher |

## Applied integration points

- **Navigation / shell** (`components/Layouts.tsx`): page transitions for public, student and admin
  layouts; sliding active pill in the sidebar and bottom nav (`layoutId`); notification dropdown
  enter/exit; mobile drawer backdrop fade.
- **UI kit** (`components/ui.tsx`): `Button` hover lift and press scale, interactive `Card` lift,
  `EmptyState` pop-in, `Alert` entrance, `Modal` backdrop fade + spring panel.
- **Landing**: hero stagger, feature/step grids, CTA reveal, mock card reveal.
- **Auth**: `Login` and `Register` panels reveal.
- **Student**: catalog subject sections and course cards, dashboard stats and continue-learning,
  course unit list, exam question crossfade.
- **Admin**: dashboard stats, content tabs, pending-students tabs.

Static `animate-fade-up` classes were removed from pages because `PageTransition` now owns
route-level entrances (avoids double animation).

## Reduced motion

- Global: `MotionConfig reducedMotion="user"`.
- `PageTransition`, `Reveal`, `HoverLift` use `useReducedMotion()` for explicit fallbacks.
- Existing CSS fallback in `index.css` (`@media (prefers-reduced-motion: reduce)`) still covers the
  Tailwind keyframe animations (intro splash, etc.).

## Performance notes

- Animated properties are limited to `opacity`, `transform` and `filter`-free shadows applied via CSS
  classes (hover shadow is a CSS transition, not a JS animation).
- `layoutId` is used only for the two nav pills.
- Reveals use `viewport={{ once: true }}`, so observers disconnect after first trigger.
- No animation library was added to the API workspace; the web bundle delta is Motion plus its small
  dependencies only.

## Conventions for new UI

1. Never hard-code a duration or easing: import from `lib/motion`.
2. Use `Reveal` for one-off entrances, `StaggerGroup`/`StaggerItem` for collections.
3. Prefer `Card interactive` or `HoverLift` over handwritten `hover:-translate-y-*` classes.
4. Wrap tab content in `TabPanel` and pass the active tab key.
5. Keep exits shorter than entrances (fast out, standard in).
6. Animate at most one property group per element; avoid animating `height`, `width`, `top`, `left`.
