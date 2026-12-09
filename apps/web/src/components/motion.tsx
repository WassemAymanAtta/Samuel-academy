import { AnimatePresence, motion, useReducedMotion, type Variants } from 'motion/react';
import type { ReactNode } from 'react';
import { DISTANCE, DURATION, EASE_OUT, SPRING, STAGGER, fadeUp, staggerContainer } from '../lib/motion';

interface BaseProps {
  children: ReactNode;
  className?: string;
}

/**
 * Route-level enter/exit transition.
 *
 * The exiting page is kept mounted for a very short fade so navigation still
 * feels instant. `initial={false}` skips the animation on first paint.
 */
export function PageTransition({ children, routeKey }: BaseProps & { routeKey: string }) {
  const reduceMotion = useReducedMotion();
  return (
    <AnimatePresence mode="wait" initial={false}>
      <motion.div
        key={routeKey}
        initial={reduceMotion ? false : { opacity: 0, y: DISTANCE.sm }}
        animate={{ opacity: 1, y: 0 }}
        exit={reduceMotion ? undefined : { opacity: 0, y: -4, transition: { duration: DURATION.fast, ease: EASE_OUT } }}
        transition={{ duration: DURATION.standard, ease: EASE_OUT }}
      >
        {children}
      </motion.div>
    </AnimatePresence>
  );
}

/** Fades/slides content in the first time it scrolls into view. */
export function Reveal({
  children,
  className,
  delay = 0,
  y = DISTANCE.md,
  once = true,
}: BaseProps & { delay?: number; y?: number; once?: boolean }) {
  const reduceMotion = useReducedMotion();
  return (
    <motion.div
      className={className}
      initial={reduceMotion ? { opacity: 0 } : { opacity: 0, y }}
      whileInView={{ opacity: 1, y: 0 }}
      viewport={{ once, margin: '0px 0px -48px 0px' }}
      transition={{ duration: DURATION.entrance, ease: EASE_OUT, delay }}
    >
      {children}
    </motion.div>
  );
}

/** Parent for staggered lists and grids. Pair every child with StaggerItem. */
export function StaggerGroup({
  children,
  className,
  stagger = STAGGER,
  delay = 0,
  once = true,
}: BaseProps & { stagger?: number; delay?: number; once?: boolean }) {
  return (
    <motion.div
      className={className}
      initial="hidden"
      whileInView="visible"
      viewport={{ once, margin: '0px 0px -48px 0px' }}
      variants={staggerContainer(stagger, delay)}
    >
      {children}
    </motion.div>
  );
}

export function StaggerItem({
  children,
  className,
  variants = fadeUp,
}: BaseProps & { variants?: Variants }) {
  return (
    <motion.div className={className} variants={variants}>
      {children}
    </motion.div>
  );
}

/** Subtle pointer lift for clickable cards and tiles. */
export function HoverLift({
  children,
  className,
  y = -3,
  scale = 1,
}: BaseProps & { y?: number; scale?: number }) {
  const reduceMotion = useReducedMotion();
  return (
    <motion.div
      className={className}
      whileHover={reduceMotion ? undefined : { y, scale }}
      whileTap={reduceMotion ? undefined : { scale: 0.99 }}
      transition={SPRING.soft}
    >
      {children}
    </motion.div>
  );
}

/** Crossfades panels when a tab changes. */
export function TabPanel({ children, className, tabKey }: BaseProps & { tabKey: string }) {
  return (
    <AnimatePresence mode="wait" initial={false}>
      <motion.div
        key={tabKey}
        className={className}
        initial={{ opacity: 0, y: DISTANCE.xs }}
        animate={{ opacity: 1, y: 0 }}
        exit={{ opacity: 0, y: -4 }}
        transition={{ duration: DURATION.fast, ease: EASE_OUT }}
      >
        {children}
      </motion.div>
    </AnimatePresence>
  );
}
