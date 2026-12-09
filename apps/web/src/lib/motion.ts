import type { Transition, Variants } from 'motion/react';

/**
 * Motion design tokens.
 *
 * One source of truth for durations, easing, springs, distances and stagger.
 * Components should import these instead of hard-coding transitions.
 */

export const DURATION = {
  /** Hover, tap, dropdown and tab micro-interactions. */
  fast: 0.18,
  /** Page transitions and standard state changes. */
  standard: 0.3,
  /** Section/card entrances. */
  entrance: 0.5,
} as const;

/** Delay between siblings inside a staggered group. */
export const STAGGER = 0.06;

/** Travel distances for entrance animations. */
export const DISTANCE = {
  xs: 6,
  sm: 8,
  md: 12,
  lg: 20,
} as const;

/** Primary easing: fast start, soft landing. */
export const EASE_OUT: [number, number, number, number] = [0.22, 1, 0.36, 1];
/** Symmetric easing for state swaps. */
export const EASE_IN_OUT: [number, number, number, number] = [0.65, 0, 0.35, 1];

export const TRANSITION = {
  fast: { duration: DURATION.fast, ease: EASE_OUT },
  standard: { duration: DURATION.standard, ease: EASE_OUT },
  entrance: { duration: DURATION.entrance, ease: EASE_OUT },
} satisfies Record<string, Transition>;

export const SPRING = {
  /** Cards, panels and layout indicators. */
  soft: { type: 'spring', stiffness: 320, damping: 32, mass: 0.9 },
  /** Buttons and popovers that should settle quickly. */
  snappy: { type: 'spring', stiffness: 500, damping: 34, mass: 0.7 },
} satisfies Record<string, Transition>;

export const fadeIn: Variants = {
  hidden: { opacity: 0 },
  visible: { opacity: 1, transition: TRANSITION.standard },
};

export const fadeUp: Variants = {
  hidden: { opacity: 0, y: DISTANCE.md },
  visible: { opacity: 1, y: 0, transition: TRANSITION.entrance },
};

export const fadeUpSmall: Variants = {
  hidden: { opacity: 0, y: DISTANCE.sm },
  visible: { opacity: 1, y: 0, transition: TRANSITION.standard },
};

export const scaleIn: Variants = {
  hidden: { opacity: 0, scale: 0.96 },
  visible: { opacity: 1, scale: 1, transition: SPRING.soft },
};

/** Dropdowns, popovers and feedback bubbles. */
export const popIn: Variants = {
  hidden: { opacity: 0, scale: 0.94, y: -DISTANCE.xs },
  visible: { opacity: 1, scale: 1, y: 0, transition: SPRING.snappy },
  exit: { opacity: 0, scale: 0.97, y: -DISTANCE.xs, transition: TRANSITION.fast },
};

/** Returns the parent variants for a staggered group. */
export function staggerContainer(stagger: number = STAGGER, delay = 0): Variants {
  return {
    hidden: {},
    visible: { transition: { staggerChildren: stagger, delayChildren: delay } },
  };
}
