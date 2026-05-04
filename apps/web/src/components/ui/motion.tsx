'use client';

import { motion, AnimatePresence, useReducedMotion, type HTMLMotionProps } from 'framer-motion';
import { forwardRef, type ReactNode, type CSSProperties } from 'react';

export const timing = {
  micro: { duration: 0.15, ease: [0.25, 0.46, 0.45, 0.94] },
  standard: { duration: 0.25, ease: [0.4, 0, 0.2, 1] },
  enter: { duration: 0.3, ease: [0, 0, 0.2, 1] },
  exit: { duration: 0.2, ease: [0.4, 0, 1, 1] },
  spring: { type: 'spring' as const, stiffness: 300, damping: 24 },
  springGentle: { type: 'spring' as const, bounce: 0.15, duration: 0.4 },
} as const;

export const stagger = {
  fast: { staggerChildren: 0.04 },
  default: { staggerChildren: 0.06 },
  slow: { staggerChildren: 0.08 },
} as const;

export const presets = {
  fadeIn: {
    initial: { opacity: 0, y: 6 },
    animate: { opacity: 1, y: 0 },
    exit: { opacity: 0, y: -4 },
    transition: timing.standard,
  },
  scaleIn: {
    initial: { opacity: 0, scale: 0.95 },
    animate: { opacity: 1, scale: 1 },
    exit: { opacity: 0, scale: 0.95 },
  },
  slideUp: {
    initial: { opacity: 0, y: 8 },
    animate: { opacity: 1, y: 0 },
    transition: timing.enter,
  },
  page: {
    initial: { opacity: 0, y: 8 },
    animate: { opacity: 1, y: 0 },
    transition: { duration: 0.25, ease: [0.25, 0.46, 0.45, 0.94] },
  },
  dashboard: {
    initial: { opacity: 0, y: 6, filter: 'blur(3px)' },
    animate: { opacity: 1, y: 0, filter: 'blur(0px)' },
    exit: { opacity: 0, y: -4 },
    transition: { duration: 0.25, ease: [0.25, 0.46, 0.45, 0.94] },
  },
  dashboardReverse: {
    initial: { opacity: 0, y: -6, filter: 'blur(3px)' },
    animate: { opacity: 1, y: 0, filter: 'blur(0px)' },
    exit: { opacity: 0, y: 4 },
    transition: { duration: 0.25, ease: [0.25, 0.46, 0.45, 0.94] },
  },
  dashboardBlur: {
    initial: { opacity: 0, y: 8, filter: 'blur(8px)' },
    animate: { opacity: 1, y: 0, filter: 'blur(0px)' },
    exit: { opacity: 0, y: -4 },
    transition: { duration: 0.6, ease: [0.25, 0.46, 0.45, 0.94] },
  },
  stepForward: {
    initial: { opacity: 0, x: 8 },
    animate: { opacity: 1, x: 0 },
    exit: { opacity: 0, x: -8 },
    transition: timing.micro,
  },
} as const;

export const cardStagger = {
  variants: {
    initial: {},
    animate: { transition: { staggerChildren: 0.05 } },
  },
  initial: 'initial',
  animate: 'animate',
};
export const cardStaggerItem = {
  variants: {
    initial: { opacity: 0, y: 12 },
    animate: { opacity: 1, y: 0, transition: timing.standard },
  },
};

export const fadeIn = presets.fadeIn;
export const staggerContainer = {
  variants: {
    initial: {},
    animate: { transition: stagger.default },
  },
  initial: 'initial',
  animate: 'animate',
};
export const staggerItem = {
  variants: {
    initial: { opacity: 0, y: 8 },
    animate: { opacity: 1, y: 0, transition: timing.standard },
  },
};

export const PageTransition = forwardRef<HTMLDivElement, { children: ReactNode } & HTMLMotionProps<'div'>>(
  ({ children, ...props }, ref) => (
    <motion.div ref={ref} {...presets.page} {...props}>{children}</motion.div>
  ),
);
PageTransition.displayName = 'PageTransition';

export const StaggerList = ({ children, className }: { children: ReactNode; className?: string }) => (
  <motion.div variants={staggerContainer.variants} initial="initial" animate="animate" className={className}>
    {children}
  </motion.div>
);

export const StaggerItem = ({ children, className, style }: { children: ReactNode; className?: string; style?: CSSProperties }) => (
  <motion.div variants={staggerItem.variants} className={className} style={style}>{children}</motion.div>
);

export { motion, AnimatePresence, useReducedMotion };
