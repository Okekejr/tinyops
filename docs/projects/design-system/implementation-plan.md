## AI Context Summary

- **Purpose**: Build the TinyOps design system foundation — tokens, primitives, and component library — to achieve Linear/Vercel-level premium quality
- **Use When**: Implementing any design system component, refactoring existing UI, or adding new pages/features
- **Key Components**: Color tokens, typography scale, spacing system, shadows, elevation, animation presets, Button, Input, Select, Textarea, Card, Dialog, Table, Badge, Toast, Tabs, Toggle, Progress, Skeleton, Empty State, Breadcrumb, Tooltip, Kbd
- **Critical Dependencies**: `class-variance-authority` (new dep), existing `clsx`, `tailwind-merge`, `framer-motion`, `sonner`, `lucide-react`
- **Common Patterns**: cva for variant definitions, cn() for class merging, forwardRef on all interactive components, CSS custom properties for theming, Framer Motion for animation
- **Related Files**: `apps/web/src/app/globals.css`, `apps/web/tailwind.config.ts`, `apps/web/src/components/ui/*`, `.context/issue-38-design-system-ux-review.md`, `.context/brand-identity.md`

# TinyOps Design System — Implementation Plan

**Issue:** #38 (Phase 1 — Foundation)
**Branch:** `feature/brand-identity-ui-redesign`

## Skills To Be Used

- **manage-tests**: Use when implementing component tests in Phase 8 (Showcase & Tests)

## Overview

Build a comprehensive design system that takes TinyOps from "functional dev tool" to "premium product" at the quality bar of Linear, Vercel, and Stripe. This plan covers the full token foundation, all core UI primitives, a motion preset system, and a component showcase page — nothing deferred.

The design system lives in `apps/web/src/components/ui/` and `apps/web/src/lib/` (not a separate `packages/ui` — avoids build complexity for a single-consumer package). Tokens live in `globals.css` and `tailwind.config.ts`. Components use `class-variance-authority` (cva) for type-safe variants.

## Current State Analysis

### What Exists (keep and evolve)
- **Token layer** (`globals.css:6-21`): 14 CSS custom properties with RGB channel separation for alpha support
- **Tailwind mapping** (`tailwind.config.ts:11-33`): Semantic aliases (`surface-*`, `edge-*`, `content-*`, `accent-*`)
- **Button** (`ui/button.tsx`): 4 variants, 3 sizes, forwardRef, active:scale, focus ring — production-grade
- **Badge** (`ui/badge.tsx`): 6 variants, cn() — solid
- **Tabs** (`ui/tabs.tsx`): Full WAI-ARIA, keyboard nav, layoutId animation — excellent
- **ConfirmationModal** (`ui/confirmation-modal.tsx`): Focus trap, reduced-motion, spring animation — excellent
- **Tooltip** (`ui/tooltip.tsx`): CSS hover/focus, aria-describedby — good
- **Skeleton** (`ui/skeleton.tsx`): Shimmer + TableSkeleton — good
- **Motion** (`ui/motion.tsx`): fadeIn, staggerContainer, staggerItem, PageTransition — good foundation
- **Kbd** (`ui/kbd.tsx`): Styled `<kbd>` element — good

### Key Discoveries
- `inputClass` string constant duplicated in **6+ files** with drift (h-9 vs h-10): `freeze-window-form.tsx:12`, `business-hours-editor.tsx:31`, `clause-builder.tsx:55`, `action-picker.tsx:49`, `condition-editor.tsx:72`, `repo-picker.tsx:18`
- Native `<select>` elements in **5 files** with 12+ instances — the #1 "template" signal: `freeze-window-form.tsx:163`, `clause-builder.tsx:138-170`, `action-picker.tsx:125-149`, `condition-editor.tsx:122-234`
- Card pattern (`rounded-xl border border-edge bg-surface-secondary p-5/6`) in **20+ places** with padding drift (p-4, p-5, p-6)
- **6 separate modal implementations** all re-implementing backdrop + spring animation: `confirmation-modal.tsx`, `avatar-upload-modal.tsx`, `approval-modal.tsx`, `downgrade-modal.tsx`, `invite-modal.tsx`, `upgrade-modal.tsx`
- Progress bar implemented **twice** differently: `audit-health-card.tsx:99-107`, `avatar-upload-modal.tsx:472-477`
- Easing curve `[0.25, 0.46, 0.45, 0.94]` hardcoded in **15+ places** across motion files
- `class-variance-authority` is **not installed** — currently uses manual `Record<Variant, string>` maps
- Toaster in `layout.tsx` or app layout uses **hardcoded hex values** instead of tokens
- `--accent` (#34d399) and `--success` (#22c55e) are visually near-identical, creating semantic ambiguity

## What We're NOT Doing

- **No page redesigns** — Phase 1 delivers tokens + components only. Pages migrate in future phases.
- **No light mode** — dark-first. Token architecture supports future light mode via `[data-theme="light"]`.
- **No `packages/ui` package** — single consumer (`apps/web`), separate package adds build complexity with no benefit yet.
- **No shadcn/ui or Radix adoption** — custom components are already well-built and match the brand.
- **No collapsible sidebar or command palette** — those are features, not primitives. Future phases.
- **No breaking changes to existing pages** — new tokens coexist with old during migration. Old token aliases remain until all pages are migrated.

## Implementation Approach

**Strategy:** Additive, not destructive. New tokens and components are added alongside existing ones. Existing components (Button, Badge, Tabs, etc.) are refactored in-place to use cva. No existing page changes in this phase — the showcase page proves the system works.

**Build order** (each phase unlocks the next):
1. Token foundation (colors, typography, spacing, radii, shadows, animation)
2. Install cva + update utilities + motion preset system
3. Refactor existing components (Button, Badge, Tabs, Tooltip, Skeleton, Kbd)
4. New form primitives (Spinner, Input, Select, Textarea, Toggle)
5. New layout primitives (Card, Dialog)
6. New data + feedback primitives (Table, Progress, Empty State, Breadcrumb)
7. Toast token alignment
8. Component showcase page + tests

---

## Phase 1: Token Foundation

### Overview
Expand the CSS custom property system from 14 tokens to a comprehensive three-layer architecture (raw palette → semantic → component). Add typography scale, spacing documentation, border-radius scale, shadow system, elevation scale, and animation tokens.

### Implementation

#### 1. Color Tokens
**File**: `apps/web/src/app/globals.css`
**Changes**: Replace the existing 14-token `:root` block with the expanded three-layer system. Keep old variable names as aliases during migration.

```css
@layer base {
  :root {
    /* ── Raw Palette (never reference directly in components) ── */
    /* Neutrals: 1-degree warm hue shift — pure gray feels dead */
    --gray-1: 8 8 12;
    --gray-2: 17 17 21;
    --gray-3: 26 26 31;
    --gray-4: 35 35 40;
    --gray-5: 45 45 51;
    --gray-6: 58 58 65;
    --gray-7: 78 78 87;
    --gray-8: 113 113 122;
    --gray-9: 161 161 170;
    --gray-10: 212 212 216;
    --gray-11: 240 240 243;
    --gray-12: 250 250 252;

    /* Emerald accent scale */
    --emerald-1: 16 69 52;
    --emerald-2: 20 83 63;
    --emerald-3: 5 150 105;
    --emerald-4: 16 185 129;
    --emerald-5: 52 211 153;
    --emerald-6: 110 231 183;
    --emerald-7: 167 243 208;

    /* Status: red */
    --red-1: 69 26 26;
    --red-2: 127 29 29;
    --red-3: 185 28 28;
    --red-4: 239 68 68;

    /* Status: amber */
    --amber-1: 69 38 14;
    --amber-2: 120 53 15;
    --amber-3: 180 83 9;
    --amber-4: 245 158 11;

    /* Status: blue */
    --blue-1: 23 37 84;
    --blue-2: 30 64 175;
    --blue-3: 37 99 235;
    --blue-4: 96 165 250;

    /* ── Semantic Tokens ── */
    /* Backgrounds */
    --bg-base: var(--gray-1);
    --bg-surface: var(--gray-2);
    --bg-raised: var(--gray-3);
    --bg-elevated: var(--gray-4);
    --bg-overlay: 0 0 0;
    --bg-inset: 4 4 7;

    /* Borders */
    --border-subtle: var(--gray-5);
    --border-default: var(--gray-6);
    --border-strong: var(--gray-7);
    --border-accent: var(--emerald-4);

    /* Text */
    --text-primary: var(--gray-12);
    --text-default: var(--gray-10);
    --text-secondary: var(--gray-9);
    --text-tertiary: var(--gray-8);
    --text-placeholder: var(--gray-7);
    --text-disabled: var(--gray-6);

    /* Accent */
    --accent-base: var(--emerald-4);
    --accent-hover: var(--emerald-5);
    /* Kept at emerald-4 (old value: 16 185 129) for backward compat — existing buttons use hover:bg-accent-muted.
       After Phase 3 refactors Button to hover:bg-accent-hover, change to var(--emerald-3). */
    --accent-muted: var(--emerald-4);
    --accent-subtle: var(--emerald-1);
    --accent-text: var(--emerald-6);

    /* Status */
    --status-danger: var(--red-4);
    --status-danger-muted: var(--red-2);
    --status-danger-subtle: var(--red-1);
    --status-danger-hover: 248 113 113;
    --status-warning: var(--amber-4);
    --status-warning-muted: var(--amber-2);
    --status-warning-subtle: var(--amber-1);
    --status-success: var(--emerald-6);
    --status-success-muted: var(--emerald-2);
    --status-success-subtle: var(--emerald-1);
    --status-info: var(--blue-4);
    --status-info-muted: var(--blue-2);
    --status-info-subtle: var(--blue-1);

    /* Interactive */
    --interactive-hover: var(--gray-3);
    --interactive-active: var(--gray-4);
    --interactive-selected: var(--emerald-1);

    /* Focus */
    --focus-ring: var(--emerald-4);
    --focus-ring-offset: var(--gray-1);

    /* Animation */
    --ease-out: cubic-bezier(0.25, 0.46, 0.45, 0.94);
    --ease-in-out: cubic-bezier(0.4, 0, 0.2, 1);
    --ease-enter: cubic-bezier(0, 0, 0.2, 1);
    --ease-exit: cubic-bezier(0.4, 0, 1, 1);
    --ease-overshoot: cubic-bezier(0.22, 1.2, 0.36, 1);

    /* Spacing semantic tokens */
    --space-page-x: clamp(16px, 4vw, 32px);
    --space-page-y: 32px;
    --space-section: 48px;
    --space-card-padding: 24px;
    --space-card-gap: 16px;
    --space-input-gap: 12px;
    --space-label-gap: 6px;
    --space-field-gap: 20px;
    --space-dialog-padding: 32px;
    --space-inline: 8px;
    --space-stack: 4px;

    /* Z-Index layering scale */
    --z-sticky: 10;
    --z-dropdown: 50;
    --z-dialog-backdrop: 100;
    --z-dialog: 110;
    --z-toast: 200;
    --z-tooltip: 300;

    /* ── Legacy Aliases (remove after full migration) ── */
    /* Background aliases */
    --bg-primary: var(--bg-base);
    --bg-secondary: var(--bg-surface);
    --bg-tertiary: var(--bg-raised);

    /* Border aliases (used by global * rule and scrollbar styles) */
    --border-primary: var(--border-subtle);
    --border-secondary: var(--border-default);

    /* Accent aliases (used by ::selection and other global styles) */
    --accent: var(--accent-base);

    /* Status aliases */
    --danger: var(--status-danger);
    --warning: var(--status-warning);
    --success: var(--status-success);

    /* Text aliases (used by scrollbar styles) */
    --text-tertiary-legacy: var(--text-tertiary);
  }
}
```

The `body` block and utility classes (`.glass`, `.animate-shimmer`, `.scrollbar-hide`, scrollbar styles, reduced-motion, `::selection`) remain unchanged but reference new tokens where applicable.

#### 2. Tailwind Configuration
**File**: `apps/web/tailwind.config.ts`
**Changes**: Expand colors to the full semantic system. Add typography scale, shadow system, border-radius scale, animation tokens.

```ts
import type { Config } from 'tailwindcss';

const config: Config = {
  content: ['./src/**/*.{js,ts,jsx,tsx,mdx}'],
  theme: {
    extend: {
      fontFamily: {
        sans: ['var(--font-geist-sans)', 'system-ui', 'sans-serif'],
        mono: ['var(--font-geist-mono)', 'ui-monospace', 'monospace'],
      },
      colors: {
        /* ── New semantic system ── */
        bg: {
          base: 'rgb(var(--bg-base) / <alpha-value>)',
          surface: 'rgb(var(--bg-surface) / <alpha-value>)',
          raised: 'rgb(var(--bg-raised) / <alpha-value>)',
          elevated: 'rgb(var(--bg-elevated) / <alpha-value>)',
          overlay: 'rgb(var(--bg-overlay) / <alpha-value>)',
          inset: 'rgb(var(--bg-inset) / <alpha-value>)',
        },
        line: {
          subtle: 'rgb(var(--border-subtle) / <alpha-value>)',
          DEFAULT: 'rgb(var(--border-default) / <alpha-value>)',
          strong: 'rgb(var(--border-strong) / <alpha-value>)',
          accent: 'rgb(var(--border-accent) / <alpha-value>)',
        },
        text: {
          primary: 'rgb(var(--text-primary) / <alpha-value>)',
          DEFAULT: 'rgb(var(--text-default) / <alpha-value>)',
          secondary: 'rgb(var(--text-secondary) / <alpha-value>)',
          tertiary: 'rgb(var(--text-tertiary) / <alpha-value>)',
          placeholder: 'rgb(var(--text-placeholder) / <alpha-value>)',
          disabled: 'rgb(var(--text-disabled) / <alpha-value>)',
        },
        accent: {
          DEFAULT: 'rgb(var(--accent-base) / <alpha-value>)',
          hover: 'rgb(var(--accent-hover) / <alpha-value>)',
          muted: 'rgb(var(--accent-muted) / <alpha-value>)',
          subtle: 'rgb(var(--accent-subtle) / <alpha-value>)',
          text: 'rgb(var(--accent-text) / <alpha-value>)',
        },
        status: {
          danger: 'rgb(var(--status-danger) / <alpha-value>)',
          'danger-muted': 'rgb(var(--status-danger-muted) / <alpha-value>)',
          'danger-subtle': 'rgb(var(--status-danger-subtle) / <alpha-value>)',
          'danger-hover': 'rgb(var(--status-danger-hover) / <alpha-value>)',
          warning: 'rgb(var(--status-warning) / <alpha-value>)',
          'warning-muted': 'rgb(var(--status-warning-muted) / <alpha-value>)',
          'warning-subtle': 'rgb(var(--status-warning-subtle) / <alpha-value>)',
          success: 'rgb(var(--status-success) / <alpha-value>)',
          'success-muted': 'rgb(var(--status-success-muted) / <alpha-value>)',
          'success-subtle': 'rgb(var(--status-success-subtle) / <alpha-value>)',
          info: 'rgb(var(--status-info) / <alpha-value>)',
          'info-muted': 'rgb(var(--status-info-muted) / <alpha-value>)',
          'info-subtle': 'rgb(var(--status-info-subtle) / <alpha-value>)',
        },
        interactive: {
          hover: 'rgb(var(--interactive-hover) / <alpha-value>)',
          active: 'rgb(var(--interactive-active) / <alpha-value>)',
          selected: 'rgb(var(--interactive-selected) / <alpha-value>)',
        },

        /* ── Legacy aliases (keep until migration complete) ── */
        surface: {
          primary: 'rgb(var(--bg-base) / <alpha-value>)',
          secondary: 'rgb(var(--bg-surface) / <alpha-value>)',
          tertiary: 'rgb(var(--bg-raised) / <alpha-value>)',
          elevated: 'rgb(var(--bg-elevated) / <alpha-value>)',
        },
        edge: {
          DEFAULT: 'rgb(var(--border-subtle) / <alpha-value>)',
          strong: 'rgb(var(--border-strong) / <alpha-value>)',
          secondary: 'rgb(var(--border-default) / <alpha-value>)',
        },
        content: {
          primary: 'rgb(var(--text-primary) / <alpha-value>)',
          secondary: 'rgb(var(--text-secondary) / <alpha-value>)',
          tertiary: 'rgb(var(--text-tertiary) / <alpha-value>)',
        },
        danger: 'rgb(var(--status-danger) / <alpha-value>)',
        warning: 'rgb(var(--status-warning) / <alpha-value>)',
        success: 'rgb(var(--status-success) / <alpha-value>)',
      },
      fontSize: {
        '2xs': ['0.625rem', { lineHeight: '0.875rem' }],
        'display': ['2.25rem', { lineHeight: '2.5rem', letterSpacing: '-0.025em', fontWeight: '600' }],
        'heading': ['1.5rem', { lineHeight: '2rem', letterSpacing: '-0.02em', fontWeight: '600' }],
        'title': ['1.125rem', { lineHeight: '1.75rem', letterSpacing: '-0.015em', fontWeight: '600' }],
        'subheading': ['0.9375rem', { lineHeight: '1.5rem', letterSpacing: '-0.01em', fontWeight: '500' }],
        'body': ['0.875rem', { lineHeight: '1.5rem', fontWeight: '400' }],
        'body-sm': ['0.8125rem', { lineHeight: '1.25rem', fontWeight: '400' }],
        'caption': ['0.75rem', { lineHeight: '1rem', letterSpacing: '0.005em', fontWeight: '400' }],
        'overline': ['0.6875rem', { lineHeight: '1rem', letterSpacing: '0.04em', fontWeight: '500' }],
        'code': ['0.8125rem', { lineHeight: '1.25rem', fontWeight: '400' }],
        'code-sm': ['0.75rem', { lineHeight: '1rem', fontWeight: '400' }],
      },
      borderRadius: {
        DEFAULT: '6px',
        sm: '4px',
        md: '8px',
        lg: '12px',
        xl: '16px',
      },
      boxShadow: {
        sm: '0 1px 2px 0 rgb(0 0 0 / 0.5), 0 1px 3px -1px rgb(0 0 0 / 0.4), inset 0 1px 0 rgb(255 255 255 / 0.03)',
        DEFAULT: '0 2px 4px -1px rgb(0 0 0 / 0.5), 0 4px 8px -2px rgb(0 0 0 / 0.4), inset 0 1px 0 rgb(255 255 255 / 0.03)',
        md: '0 4px 8px -2px rgb(0 0 0 / 0.55), 0 8px 16px -4px rgb(0 0 0 / 0.45), inset 0 1px 0 rgb(255 255 255 / 0.04)',
        lg: '0 8px 16px -4px rgb(0 0 0 / 0.6), 0 16px 32px -8px rgb(0 0 0 / 0.5), inset 0 1px 0 rgb(255 255 255 / 0.05)',
        'glow-accent': '0 0 0 1px rgb(var(--accent-base) / 0.3), 0 0 12px -2px rgb(var(--accent-base) / 0.15)',
        'glow-danger': '0 0 0 1px rgb(var(--status-danger) / 0.3), 0 0 12px -2px rgb(var(--status-danger) / 0.15)',
        inner: 'inset 0 1px 2px 0 rgb(0 0 0 / 0.3)',
        ring: '0 0 0 2px rgb(var(--focus-ring) / 0.65)',
        'ring-offset': '0 0 0 2px rgb(var(--focus-ring-offset)), 0 0 0 4px rgb(var(--focus-ring) / 0.65)',
      },
      animation: {
        'fade-in': 'fadeIn 200ms var(--ease-enter) forwards',
        'fade-out': 'fadeOut 150ms var(--ease-exit) forwards',
        'slide-up': 'slideUp 300ms var(--ease-enter) forwards',
        'slide-down': 'slideDown 200ms var(--ease-exit) forwards',
        'scale-in': 'scaleIn 200ms var(--ease-overshoot) forwards',
        'scale-out': 'scaleOut 150ms var(--ease-exit) forwards',
        shimmer: 'shimmer 1.5s linear infinite',
        spin: 'spin 1000ms linear infinite',
        'pulse-subtle': 'pulseSubtle 2s var(--ease-in-out) infinite',
      },
      keyframes: {
        fadeIn: { from: { opacity: '0' }, to: { opacity: '1' } },
        fadeOut: { from: { opacity: '1' }, to: { opacity: '0' } },
        slideUp: { from: { opacity: '0', transform: 'translateY(8px)' }, to: { opacity: '1', transform: 'translateY(0)' } },
        slideDown: { from: { opacity: '1', transform: 'translateY(0)' }, to: { opacity: '0', transform: 'translateY(8px)' } },
        scaleIn: { from: { opacity: '0', transform: 'scale(0.95)' }, to: { opacity: '1', transform: 'scale(1)' } },
        scaleOut: { from: { opacity: '1', transform: 'scale(1)' }, to: { opacity: '0', transform: 'scale(0.95)' } },
        shimmer: { from: { backgroundPosition: '200% 0' }, to: { backgroundPosition: '-200% 0' } },
        spin: { to: { transform: 'rotate(360deg)' } },
        pulseSubtle: { '0%, 100%': { opacity: '1' }, '50%': { opacity: '0.7' } },
      },
    },
  },
  plugins: [],
};

export default config;
```

### Success Criteria

#### Automated Verification:
- [x] `pnpm --filter @tinyops/web build` passes with zero errors
- [x] `pnpm --filter @tinyops/web lint` passes
- [x] No existing pages visually regress (legacy aliases preserve backward compat)

#### Manual Verification:
- [ ] Run `pnpm --filter @tinyops/web dev` — all existing pages render identically
- [ ] Inspect computed styles: accent and success colors are now visually distinct (emerald-4 `rgb(16 185 129)` vs emerald-6 `rgb(110 231 183)` — 2 scale steps, large lightness gap)
- [ ] New Tailwind classes available: `bg-bg-base`, `text-text-secondary`, `shadow-glow-accent`, `border-line-subtle`, etc.
- [ ] Legacy aliases verified: `bg-surface-primary`, `border-edge`, `text-content-primary` all resolve correctly
- [ ] Global `* { border-color }` still works via `--border-primary` alias
- [ ] `::selection` styling still works via `--accent` alias
- [ ] Scrollbar styles still work via `--border-secondary` alias
- [ ] Shadow visibility: elevated cards are visually distinguishable from surface cards on dark background

---

## Phase 2: Install cva, Update Utilities & Motion Presets

### Overview
Install `class-variance-authority`, add shared utility exports, and establish the canonical motion preset system. Motion presets are built here (before component phases) so that all new components in Phases 3-6 can import `timing` and `presets` directly rather than hardcoding values.

### Implementation

#### 1. Install dependency
```bash
pnpm --filter @tinyops/web add class-variance-authority
```

#### 2. Update utils
**File**: `apps/web/src/lib/utils.ts`
**Changes**: Re-export cva for component convenience.

```ts
import { clsx, type ClassValue } from 'clsx';
import { twMerge } from 'tailwind-merge';

export function cn(...inputs: ClassValue[]) {
  return twMerge(clsx(inputs));
}

export function capitalize(s: string): string {
  return s.charAt(0).toUpperCase() + s.slice(1);
}

export { cva, type VariantProps } from 'class-variance-authority';
```

#### 3. Motion preset system
**File**: `apps/web/src/components/ui/motion.tsx`
**Changes**: Replace current exports with the canonical motion preset system. Keep backward-compatible exports. This must be done in Phase 2 so Phases 3-6 can import `timing` and `presets` directly.

```tsx
'use client';

import { motion, AnimatePresence, useReducedMotion, type HTMLMotionProps } from 'framer-motion';
import { forwardRef, type ReactNode } from 'react';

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
    transition: { duration: 0.35, ease: [0.25, 0.46, 0.45, 0.94] },
  },
} as const;

// Backward-compatible exports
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

export const StaggerItem = ({ children, className }: { children: ReactNode; className?: string }) => (
  <motion.div variants={staggerItem.variants} className={className}>{children}</motion.div>
);

export { motion, AnimatePresence, useReducedMotion };
```

### Success Criteria

#### Automated Verification:
- [x] `pnpm --filter @tinyops/web build` passes
- [x] `import { cva, type VariantProps } from '@/lib/utils'` resolves
- [x] All existing imports of `fadeIn`, `staggerContainer`, `staggerItem`, `PageTransition`, `StaggerList`, `StaggerItem` still resolve
- [x] `import { timing, presets } from '@/components/ui/motion'` resolves

---

## Phase 3: Refactor Existing Components

### Overview
Migrate Button, Badge, Tabs, Tooltip, Skeleton, and Kbd to use cva pattern while preserving exact current behavior. Add missing features identified in reviews (Button loading state, Badge sizes + dot indicator, Tabs variants).

### Implementation

#### 1. Button (refactor + add loading, icon variants)
**File**: `apps/web/src/components/ui/button.tsx`

Refactor from manual `Record<Variant, string>` to cva. Add `loading`, `leftIcon`, `rightIcon` props. Add `danger-solid`, `link` variants. Add `xs` and `icon`/`icon-sm` sizes.

```tsx
'use client';

import { cn, cva, type VariantProps } from '@/lib/utils';
import { forwardRef, type ButtonHTMLAttributes } from 'react';
import { Loader2 } from 'lucide-react';

const buttonVariants = cva(
  [
    'inline-flex items-center justify-center gap-2 font-medium transition-all duration-150 rounded-md',
    'focus-visible:outline-none focus-visible:shadow-ring-offset',
    'disabled:opacity-40 disabled:pointer-events-none',
    'active:scale-[0.97] active:transition-none',
  ].join(' '),
  {
    variants: {
      variant: {
        primary: 'bg-accent text-bg-base hover:bg-accent-hover shadow-sm',
        secondary: 'bg-bg-raised text-text-default border border-line-subtle hover:border-line-default hover:bg-bg-elevated',
        ghost: 'text-text-secondary hover:text-text-primary hover:bg-interactive-hover',
        danger: 'bg-status-danger-subtle text-status-danger border border-status-danger/20 hover:bg-status-danger-muted',
        'danger-solid': 'bg-status-danger text-white hover:bg-status-danger-hover',
        link: 'text-accent-text hover:text-accent-hover underline-offset-4 hover:underline p-0 h-auto',
      },
      size: {
        xs: 'h-7 px-2 text-caption gap-1',
        sm: 'h-8 px-3 text-body-sm gap-1.5',
        md: 'h-9 px-4 text-body gap-2',
        lg: 'h-11 px-5 text-body gap-2.5',
        icon: 'h-9 w-9',
        'icon-sm': 'h-7 w-7',
      },
    },
    defaultVariants: { variant: 'primary', size: 'md' },
  }
);

interface ButtonProps extends ButtonHTMLAttributes<HTMLButtonElement>, VariantProps<typeof buttonVariants> {
  loading?: boolean;
  leftIcon?: React.ReactNode;
  rightIcon?: React.ReactNode;
}

const Button = forwardRef<HTMLButtonElement, ButtonProps>(
  ({ className, variant, size, loading, leftIcon, rightIcon, disabled, children, ...props }, ref) => (
    <button
      ref={ref}
      disabled={disabled || loading}
      className={cn(buttonVariants({ variant, size }), className)}
      {...props}
    >
      {loading ? <Loader2 className="h-4 w-4 animate-spin" /> : leftIcon}
      {children}
      {!loading && rightIcon}
    </button>
  ),
);
Button.displayName = 'Button';

export { Button, buttonVariants };
```

#### 2. Badge (refactor + add sizes, dot, outline, removable)
**File**: `apps/web/src/components/ui/badge.tsx`

```tsx
'use client';

import { cn, cva, type VariantProps } from '@/lib/utils';
import { X } from 'lucide-react';

const badgeVariants = cva(
  'inline-flex items-center font-medium uppercase tracking-wide',
  {
    variants: {
      variant: {
        default: 'bg-bg-raised text-text-secondary',
        accent: 'bg-accent-subtle text-accent-text',
        success: 'bg-status-success-subtle text-status-success',
        warning: 'bg-status-warning-subtle text-status-warning',
        danger: 'bg-status-danger-subtle text-status-danger',
        info: 'bg-status-info-subtle text-status-info',
        outline: 'border border-line-default text-text-secondary bg-transparent',
        shadow: 'bg-purple-500/10 text-purple-300',
      },
      size: {
        sm: 'text-caption px-1.5 py-px rounded-full gap-1',
        md: 'text-caption px-2 py-0.5 rounded-full gap-1.5',
        lg: 'text-body-sm px-2.5 py-1 rounded-full gap-1.5',
      },
    },
    defaultVariants: { variant: 'default', size: 'md' },
  }
);

interface BadgeProps extends VariantProps<typeof badgeVariants> {
  children: React.ReactNode;
  className?: string;
  dot?: boolean;
  icon?: React.ReactNode;
  removable?: boolean;
  onRemove?: () => void;
}

export function Badge({ children, variant, size, className, dot, icon, removable, onRemove }: BadgeProps) {
  return (
    <span className={cn(badgeVariants({ variant, size }), className)}>
      {dot && <span className="h-1.5 w-1.5 rounded-full bg-current" />}
      {icon}
      {children}
      {removable && (
        <button type="button" onClick={onRemove} aria-label={`Remove ${typeof children === 'string' ? children : 'item'}`} className="ml-0.5 hover:opacity-70 transition-opacity">
          <X className="h-3 w-3" />
        </button>
      )}
    </span>
  );
}

export { badgeVariants };
```

#### 3. Tabs (add underline + segment variants)
**File**: `apps/web/src/components/ui/tabs.tsx`
**Changes**: Add `variant` prop ('pills' | 'underline' | 'segment'), `size` prop. Keep existing pills behavior as default. Keep full WAI-ARIA keyboard handling. Keep layoutId animation.

#### 4. Tooltip (minor refinement)
**File**: `apps/web/src/components/ui/tooltip.tsx`
**Changes**: Add `side` prop, `delayDuration` prop, improve positioning. Keep CSS-based approach.

#### 5. Skeleton (add variant prop)
**File**: `apps/web/src/components/ui/skeleton.tsx`
**Changes**: Add `variant` ('text' | 'circular' | 'rectangular'), `width`, `height`, `lines` props. Keep shimmer animation.

#### 6. Kbd (no changes needed — already solid)

### Success Criteria

#### Automated Verification:
- [x] `pnpm --filter @tinyops/web build` passes
- [x] TypeScript: all existing Button/Badge/Tabs usages still type-check (backward-compatible props)

#### Manual Verification:
- [ ] Existing pages render identically (no visual regression)
- [ ] New Button loading state works: `<Button loading>Saving</Button>` shows spinner
- [ ] Badge dot indicator works: `<Badge dot variant="success">Active</Badge>`

---

## Phase 4: New Form Primitives

### Overview
Build Spinner, Input, Select, Textarea, and Toggle — the most impactful missing components. These eliminate the `inputClass` duplication and replace native `<select>` elements. Spinner is built first in this phase because Select depends on it for its loading state.

### Pre-requisite: Spinner
**File**: `apps/web/src/components/ui/spinner.tsx` (new)

Lightweight loading spinner using the Loader2 icon with spin animation. Sizes: sm (h-4), md (h-5), lg (h-6). Built first in Phase 4 because Select's `loading` state depends on it.

### Implementation

#### 1. Input
**File**: `apps/web/src/components/ui/input.tsx` (new)

```tsx
'use client';

import { cn, cva, type VariantProps } from '@/lib/utils';
import { forwardRef, useId, type InputHTMLAttributes } from 'react';
import { AlertCircle } from 'lucide-react';

const inputVariants = cva(
  [
    'flex w-full rounded bg-bg-inset border text-text-default text-body',
    'placeholder:text-text-placeholder',
    'transition-colors duration-150',
    'hover:border-line-default',
    'focus:outline-none focus:border-line-strong focus:shadow-glow-accent',
    'disabled:opacity-50 disabled:cursor-not-allowed disabled:hover:border-line-subtle',
    'aria-[invalid=true]:border-status-danger aria-[invalid=true]:hover:border-status-danger aria-[invalid=true]:focus:shadow-glow-danger',
  ].join(' '),
  {
    variants: {
      size: {
        sm: 'h-8 px-3 text-body-sm',
        md: 'h-9 px-3',
        lg: 'h-11 px-4',
      },
      variant: {
        default: 'border-line-subtle',
        ghost: 'border-transparent bg-transparent hover:bg-bg-raised hover:border-transparent',
      },
    },
    defaultVariants: { size: 'md', variant: 'default' },
  }
);

interface InputProps extends Omit<InputHTMLAttributes<HTMLInputElement>, 'size'>, VariantProps<typeof inputVariants> {
  label?: string;
  description?: string;
  error?: string;
  leftIcon?: React.ReactNode;
  rightElement?: React.ReactNode;
}

const Input = forwardRef<HTMLInputElement, InputProps>(
  ({ className, size, variant, label, description, error, leftIcon, rightElement, id: idProp, ...props }, ref) => {
    const autoId = useId();
    const id = idProp ?? autoId;

    return (
      <div className="flex flex-col gap-1.5">
        {label && <label htmlFor={id} className="text-body-sm font-medium text-text-primary">{label}</label>}
        {description && <p className="text-caption text-text-tertiary">{description}</p>}
        <div className="relative">
          {leftIcon && <div className="absolute left-3 top-1/2 -translate-y-1/2 text-text-placeholder">{leftIcon}</div>}
          <input
            ref={ref}
            id={id}
            aria-invalid={!!error}
            aria-describedby={error ? `${id}-error` : undefined}
            className={cn(inputVariants({ size, variant }), leftIcon && 'pl-9', rightElement && 'pr-9', className)}
            {...props}
          />
          {rightElement && <div className="absolute right-3 top-1/2 -translate-y-1/2">{rightElement}</div>}
        </div>
        {error && (
          <p id={`${id}-error`} className="flex items-center gap-1 text-caption text-status-danger">
            <AlertCircle className="h-3.5 w-3.5 shrink-0" />
            {error}
          </p>
        )}
      </div>
    );
  }
);
Input.displayName = 'Input';

export { Input, inputVariants };
```

#### 2. Select
**File**: `apps/web/src/components/ui/select.tsx` (new)

Custom-styled select replacing all native `<select>` elements. Uses a button trigger + dropdown panel with keyboard navigation. Supports `searchable` for long option lists.

```tsx
'use client';

import { cn, cva, type VariantProps } from '@/lib/utils';
import { forwardRef, useId, useState, useRef, useEffect, useCallback, type KeyboardEvent } from 'react';
import { ChevronDown, Search, AlertCircle } from 'lucide-react';
import { AnimatePresence, motion, useReducedMotion } from 'framer-motion';
import { timing } from '@/components/ui/motion';
import { Spinner } from '@/components/ui/spinner';

interface SelectOption {
  value: string;
  label: string;
  group?: string;
  disabled?: boolean;
}

interface SelectProps {
  options: SelectOption[];
  value?: string;
  onChange?: (value: string) => void;
  name?: string;
  placeholder?: string;
  label?: string;
  description?: string;
  error?: string;
  size?: 'sm' | 'md' | 'lg';
  searchable?: boolean;
  loading?: boolean;
  disabled?: boolean;
  emptyMessage?: string;
  maxHeight?: number;
  className?: string;
  id?: string;
}
```

Key features:
- Custom dropdown panel positioned below trigger using `position: fixed` + manual offset calculation (client-only, guarded by `typeof document !== 'undefined'`)
- Arrow key navigation, Enter to select, Escape to close, Home/End to jump
- Optional search/filter for option lists with `<Search>` icon
- `loading` prop renders `<Spinner>` inside dropdown while options are being fetched
- `emptyMessage` prop (default: "No options") for when search yields no results or options list is empty
- `maxHeight` prop (default: 256px) for scrollable option lists
- Same size scale as Input (sm/md/lg) with matching hover state progression: `border-line-subtle` → `hover:border-line-default` → focus glow
- `aria-expanded`, `aria-activedescendant`, `role="listbox"` / `role="option"`, `aria-selected`
- Open/close animation (150ms scale-in/out) via `presets.scaleIn` from motion.tsx
- Respects `useReducedMotion()` — skips animation when enabled
- Error state matches Input: red border + glow-danger + error icon + error message
- Disabled state matches Input: `opacity-50 cursor-not-allowed`, hover border suppressed
- When `name` prop is provided, renders a hidden `<input type="hidden" name={name} value={value}>` for native form submission and `FormData` compatibility
- **Mobile keyboard handling:** Dropdown uses `position: fixed` with dynamic positioning — recalculates offset on open to avoid rendering behind the virtual keyboard. Falls back to rendering above the trigger when insufficient space exists below.

#### 3. Textarea
**File**: `apps/web/src/components/ui/textarea.tsx` (new)

Same styling system as Input but for multi-line text. Supports `autoResize` (grows with content) and `maxRows`.

#### 4. Toggle
**File**: `apps/web/src/components/ui/toggle.tsx` (new)

Accessible toggle switch for rule enable/disable. Two sizes (sm: 32x18, md: 40x22). Spring animation on thumb. Uses accent when on, bg-raised when off.

Key features:
- `role="switch"`, `aria-checked`, `aria-disabled` (not just visual opacity)
- Required `aria-label` prop when no visible `label` is provided (enforced via TypeScript union type)
- Keyboard: Space/Enter to toggle
- Label + description support
- Disabled state uses `aria-disabled="true"` alongside visual dimming
- Spring transition on thumb using `timing.micro` from motion.tsx: `transition: transform 150ms var(--ease-out)`

### Success Criteria

#### Automated Verification:
- [x] `pnpm --filter @tinyops/web build` passes
- [x] TypeScript: all new components export cleanly from `ui/`

#### Manual Verification:
- [ ] Input: renders with label, error state shows red border + glow-danger, left icon positions correctly
- [ ] Select: dropdown opens/closes with animation, keyboard nav works, search filters options
- [ ] Textarea: auto-resize grows with content, respects maxRows
- [ ] Toggle: smooth thumb animation, focus ring, disabled state grays out

---

## Phase 5: New Layout Primitives

### Overview
Build Card and Dialog — the two most-duplicated layout patterns in the codebase.

### Implementation

#### 1. Card (compound component)
**File**: `apps/web/src/components/ui/card.tsx` (new)

```tsx
import { cn, cva, type VariantProps } from '@/lib/utils';
import { forwardRef, type HTMLAttributes } from 'react';

const cardVariants = cva(
  'rounded-lg border transition-colors',
  {
    variants: {
      variant: {
        default: 'bg-bg-surface border-line-subtle',
        raised: 'bg-bg-surface border-line-subtle shadow-sm',
        interactive: 'bg-bg-surface border-line-subtle hover:border-line-default hover:bg-bg-raised cursor-pointer active:scale-[0.98] active:transition-none',
        inset: 'bg-bg-inset border-line-subtle',
        ghost: 'border-transparent',
      },
      padding: {
        none: 'p-0',
        sm: 'p-4',
        md: 'p-6',
        lg: 'p-8',
      },
    },
    defaultVariants: { variant: 'default', padding: 'md' },
  }
);

const Card = forwardRef<HTMLDivElement, HTMLAttributes<HTMLDivElement> & VariantProps<typeof cardVariants>>(
  ({ className, variant, padding, ...props }, ref) => (
    <div ref={ref} className={cn(cardVariants({ variant, padding }), className)} {...props} />
  )
);
Card.displayName = 'Card';

const CardHeader = forwardRef<HTMLDivElement, HTMLAttributes<HTMLDivElement>>(
  ({ className, ...props }, ref) => (
    <div ref={ref} className={cn('flex items-center justify-between pb-4 border-b border-line-subtle', className)} {...props} />
  )
);
CardHeader.displayName = 'CardHeader';

const CardTitle = forwardRef<HTMLHeadingElement, HTMLAttributes<HTMLHeadingElement>>(
  ({ className, ...props }, ref) => (
    <h3 ref={ref} className={cn('text-title text-text-primary', className)} {...props} />
  )
);
CardTitle.displayName = 'CardTitle';

const CardDescription = forwardRef<HTMLParagraphElement, HTMLAttributes<HTMLParagraphElement>>(
  ({ className, ...props }, ref) => (
    <p ref={ref} className={cn('text-body-sm text-text-secondary', className)} {...props} />
  )
);
CardDescription.displayName = 'CardDescription';

const CardContent = forwardRef<HTMLDivElement, HTMLAttributes<HTMLDivElement>>(
  ({ className, ...props }, ref) => (
    <div ref={ref} className={cn('pt-4', className)} {...props} />
  )
);
CardContent.displayName = 'CardContent';

const CardFooter = forwardRef<HTMLDivElement, HTMLAttributes<HTMLDivElement>>(
  ({ className, ...props }, ref) => (
    <div ref={ref} className={cn('pt-4 border-t border-line-subtle flex items-center justify-end gap-2', className)} {...props} />
  )
);
CardFooter.displayName = 'CardFooter';

export { Card, CardHeader, CardTitle, CardDescription, CardContent, CardFooter, cardVariants };
```

**Border radius:** Card uses `rounded-lg` (12px) — a deliberate change from the existing `rounded-xl` (16px) patterns in the codebase. 12px aligns with Linear/Vercel card conventions and the design system's border-radius scale. Existing card patterns will shift from 16px to 12px during migration, which is an intentional visual refinement, not a regression.

**Spacing convention:** When using compound sub-components (CardHeader + CardContent + CardFooter), set `padding="none"` on Card and let sub-components handle their own padding via className overrides. When using Card without sub-components, the padding variant applies directly.

#### 2. Dialog (composable primitive)
**File**: `apps/web/src/components/ui/dialog.tsx` (new)

A composable Dialog that extracts the shared pattern from all 6 existing modals. All existing modals become thin wrappers around this primitive.

Key features:
- `AnimatePresence` + `motion.div` for backdrop and content using `timing.spring` from motion.tsx
- Backdrop uses `bg-bg-overlay/60 backdrop-blur-sm` (token-based, not hardcoded `bg-black/60`)
- Focus trap (Tab cycling between focusable elements)
- Escape to close, Backdrop click to close
- Body scroll lock via `useEffect` cleanup pattern: on open, apply `document.body.style.overflow = 'hidden'` + `position: fixed` + `width: 100%` + save current `scrollY`, compensate `padding-right` for scrollbar width. On close (or unmount via route change / error boundary), restore original styles and scroll position. The `position: fixed` approach is required for iOS Safari where `overflow: hidden` alone does not prevent background scroll. Nested scrollable regions inside Dialog still scroll.
- `role="dialog"` + `aria-labelledby` + `aria-describedby`
- `useReducedMotion()` support — animation replaced with instant show/hide
- Content sizes: sm (400px), md (500px), lg (640px), full (90vw)
- **Responsive:** Below 640px, sm/md/lg sizes become full-width with `max-h-[90vh]` and internal scroll. This provides a bottom-sheet-like experience on narrow viewports.
- Compound components: Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription, DialogBody, DialogFooter, DialogClose

**Destructive confirmation pattern:** The existing `ConfirmationModal` becomes a thin wrapper that uses Dialog internally, preserving its API (`open`, `onConfirm`, `onCancel`, `title`, `description`, `variant`). The `variant="danger"` prop colors the confirm button red via `<Button variant="danger-solid">`. For high-stakes actions, ConfirmationModal supports an optional `confirmText` prop — when provided, the user must type the matching text before the confirm button enables (e.g., "type DELETE to confirm"). A `consequences` slot renders between the description and the action buttons to display impact details.

### Success Criteria

#### Automated Verification:
- [x] `pnpm --filter @tinyops/web build` passes
- [x] TypeScript: Card and Dialog export all sub-components

#### Manual Verification:
- [ ] Card renders with consistent padding across all variants
- [ ] Dialog: focus trap works (Tab cycles within modal), Escape closes, backdrop click closes
- [ ] Dialog respects reduced-motion preference
- [ ] Existing ConfirmationModal still works identically (wrapper delegates to Dialog)

---

## Phase 6: New Data & Feedback Primitives

### Overview
Build Table, Progress, Empty State, and Breadcrumb. (Spinner was built in Phase 4 as a prerequisite for Select.)

### Implementation

#### 1. Table (compound component)
**File**: `apps/web/src/components/ui/table.tsx` (new)

Compound component with Table.Root, Table.Header, Table.HeaderCell, Table.Body, Table.Row, Table.Cell, Table.Empty. Supports sticky header, row hover, compact mode.

Key features:
- Uses semantic HTML: `<table>`, `<thead>`, `<tbody>`, `<tr>`, `<th>`, `<td>` for full native accessibility
- Required `aria-label` or `aria-labelledby` prop on Table.Root to identify the data set
- `Table.Row` gets `hover:bg-interactive-hover transition-colors`
- `Table.HeaderCell` supports `sortable` prop with chevron indicator and `aria-sort` attribute
- `Table.Empty` renders an EmptyState centered via `<td colSpan={columnCount}>`
- `compact` prop reduces row padding
- **Responsive:** Wraps in a horizontally-scrollable container (`overflow-x-auto`) with sticky first column on narrow viewports
- Column widths controlled via `style={{ width }}` or className on HeaderCell

#### 2. Progress
**File**: `apps/web/src/components/ui/progress.tsx` (new)

```tsx
import { cn, cva, type VariantProps } from '@/lib/utils';

const progressVariants = cva('h-full rounded-full transition-all duration-500 ease-[var(--ease-out)]', {
  variants: {
    variant: {
      default: 'bg-accent',
      success: 'bg-status-success',
      warning: 'bg-status-warning',
      danger: 'bg-status-danger',
    },
  },
  defaultVariants: { variant: 'default' },
});

interface ProgressProps extends VariantProps<typeof progressVariants> {
  value: number;
  max?: number;
  size?: 'sm' | 'md';
  label?: string;
  'aria-label'?: string;
  showValue?: boolean;
  indeterminate?: boolean;
  animated?: boolean;
  className?: string;
}

export function Progress({ value, max = 100, variant, size = 'sm', label, 'aria-label': ariaLabel, showValue, indeterminate, animated = true, className }: ProgressProps) {
  const percentage = Math.min(100, Math.max(0, (value / max) * 100));

  return (
    <div className={cn('flex flex-col gap-1.5', className)}>
      {(label || showValue) && (
        <div className="flex items-center justify-between text-caption text-text-secondary">
          {label && <span>{label}</span>}
          {showValue && <span>{Math.round(percentage)}%</span>}
        </div>
      )}
      <div
        className={cn('rounded-full bg-bg-raised overflow-hidden', size === 'sm' ? 'h-1' : 'h-2')}
        role="progressbar"
        {...(indeterminate
          ? { 'aria-valuetext': 'Loading' }
          : { 'aria-valuenow': value, 'aria-valuemin': 0, 'aria-valuemax': max }
        )}
        aria-label={ariaLabel ?? label ?? 'Progress'}
      >
        {indeterminate ? (
          <div className="h-full w-1/3 rounded-full bg-accent animate-[shimmer_1.5s_linear_infinite]" />
        ) : (
          <div
            className={cn(progressVariants({ variant }), !animated && 'transition-none')}
            style={{ width: `${percentage}%` }}
          />
        )}
      </div>
    </div>
  );
}
```

Uses CSS transitions instead of Framer Motion — lighter bundle for a simple width animation. The `animated` prop (default true) can be set to false for static displays where animating from 0 on mount would be misleading (e.g., returning to a dashboard showing pre-existing progress).

#### 3. Empty State
**File**: `apps/web/src/components/ui/empty-state.tsx` (new)

Reusable empty state with icon, title, description, primary and secondary actions. Compact mode for inline-in-card usage.

```tsx
import { cn } from '@/lib/utils';
import { Button } from '@/components/ui/button';

interface EmptyStateProps {
  icon?: React.ReactNode;
  title: string;
  description?: string;
  action?: { label: string; onClick: () => void; variant?: 'primary' | 'secondary' };
  secondaryAction?: { label: string; onClick: () => void };
  compact?: boolean;
  className?: string;
}

export function EmptyState({ icon, title, description, action, secondaryAction, compact, className }: EmptyStateProps) {
  return (
    <div className={cn('flex flex-col items-center text-center', compact ? 'py-8' : 'py-16', className)}>
      {icon && (
        <div className="flex h-12 w-12 items-center justify-center rounded-xl bg-bg-raised mb-4">
          {icon}
        </div>
      )}
      <h3 className="text-body font-semibold text-text-primary mb-1">{title}</h3>
      {description && <p className="text-body-sm text-text-tertiary max-w-sm mb-6">{description}</p>}
      {(action || secondaryAction) && (
        <div className="flex items-center gap-3">
          {action && <Button variant={action.variant ?? 'primary'} size="sm" onClick={action.onClick}>{action.label}</Button>}
          {secondaryAction && <Button variant="ghost" size="sm" onClick={secondaryAction.onClick}>{secondaryAction.label}</Button>}
        </div>
      )}
    </div>
  );
}
```

#### 4. Breadcrumb
**File**: `apps/web/src/components/ui/breadcrumb.tsx` (new)

```tsx
import { cn } from '@/lib/utils';
import { ChevronRight } from 'lucide-react';
import Link from 'next/link';

interface BreadcrumbItem {
  label: string;
  href?: string;
  icon?: React.ReactNode;
}

interface BreadcrumbProps {
  items: BreadcrumbItem[];
  className?: string;
}

export function Breadcrumb({ items, className }: BreadcrumbProps) {
  return (
    <nav aria-label="Breadcrumb" className={cn('flex items-center gap-1.5 text-body-sm', className)}>
      {items.map((item, i) => {
        const isLast = i === items.length - 1;
        return (
          <div key={item.href ?? item.label} className="flex items-center gap-1.5 min-w-0">
            {i > 0 && <ChevronRight className="h-3.5 w-3.5 shrink-0 text-text-placeholder" />}
            {item.href && !isLast ? (
              <Link href={item.href} title={item.label} className="flex items-center gap-1 truncate max-w-[200px] text-text-secondary hover:text-text-primary transition-colors">
                {item.icon}
                <span className="truncate">{item.label}</span>
              </Link>
            ) : (
              <span title={item.label} aria-current={isLast ? 'page' : undefined} className={cn('flex items-center gap-1 truncate max-w-[200px]', isLast ? 'text-text-primary font-medium' : 'text-text-secondary')}>
                {item.icon}
                <span className="truncate">{item.label}</span>
              </span>
            )}
          </div>
        );
      })}
    </nav>
  );
}
```

#### 5. Spinner
> **Note:** Spinner is built in Phase 4 (as a prerequisite for Select's loading state). See Phase 4 for spec. Listed here for reference only.

### Success Criteria

#### Automated Verification:
- [x] `pnpm --filter @tinyops/web build` passes
- [x] TypeScript: all new components export cleanly

#### Manual Verification:
- [ ] Table: sticky header works on scroll, row hover highlights, sortable header shows chevron
- [ ] Progress: animated fill on mount, variant colors correct, indeterminate mode animates
- [ ] Empty State: renders centered with icon, title, description, action buttons
- [ ] Breadcrumb: links navigate correctly, last item is non-clickable, separator renders
- [ ] Spinner: spins smoothly, sizes render correctly

---

## Phase 7: Toast Token Alignment

### Overview
Ensure the Sonner toast configuration uses design system tokens instead of hardcoded values.

### Implementation

**File**: Where Toaster is configured (likely `apps/web/src/app/(dashboard)/layout.tsx` or similar)
**Changes**: Replace any hardcoded hex values with token references. Style Sonner's toasts to match the design system.

Add a `toast-styles.css` section in `globals.css` or configure Sonner's `toastOptions` to use:
- Background: `bg-bg-elevated`
- Border: `border-line-subtle`
- Text: `text-text-default`
- Success icon: `text-status-success`
- Error icon: `text-status-danger`
- Action button: accent colors

### Success Criteria

#### Automated Verification:
- [x] `pnpm --filter @tinyops/web build` passes

#### Manual Verification:
- [ ] Trigger a success toast — matches design system colors
- [ ] Trigger an error toast — matches design system colors
- [ ] Toast animation is smooth, not jarring

---

## Phase 8: Component Showcase Page

### Overview
Build a dev-only showcase page at `/dev/design-system` that displays every component in every variant/size/state. This serves as a living reference and regression detector.

### Implementation

**File**: `apps/web/src/app/(dashboard)/dev/design-system/page.tsx` (new)

Sections:
1. **Colors** — render all token swatches (backgrounds, borders, text, accent, status, interactive)
2. **Typography** — render each scale level with its token name and pixel size
3. **Spacing** — visual spacing scale
4. **Shadows & Elevation** — boxes at each elevation level
5. **Button** — all variants × all sizes, loading state, with icons
6. **Input** — default, with icon, with error, disabled, ghost variant, all sizes
7. **Select** — default, searchable, with error, disabled
8. **Textarea** — default, auto-resize, with error
9. **Toggle** — on/off, disabled, both sizes, with label
10. **Card** — all variants × all padding sizes, with compound sub-components
11. **Badge** — all variants × all sizes, with dot, with icon, removable
12. **Dialog** — trigger buttons that open each size variant
13. **Table** — sample data with sortable columns, empty state, compact mode
14. **Tabs** — pills, underline, segment variants
15. **Progress** — all variants, both sizes, indeterminate
16. **Empty State** — with and without actions, compact
17. **Breadcrumb** — sample hierarchy
18. **Tooltip** — hover to reveal, all sides
19. **Skeleton** — text, circular, rectangular, composite compositions (card skeleton, table row skeleton, form skeleton)
20. **Spinner** — all sizes
21. **Kbd** — sample key combinations
22. **Toast** — trigger buttons for each variant
23. **Code Typography** — monospace text at `code` and `code-sm` sizes, inline code blocks

The page should be visually organized with section headers, dividers, and a sticky sidebar TOC for navigation.

### Tests

> Use the `manage-tests` skill (planning mode) to generate detailed specs for this phase.

#### Unit Tests:
- Each component renders without crashing
- Variant props produce correct class names
- Accessibility attributes are present (aria-invalid on Input error, role=dialog on Dialog, etc.)

#### Integration Tests:
- Select: keyboard navigation cycles through options
- Dialog: focus trap contains tab cycling
- Toggle: space bar toggles checked state

### Success Criteria

#### Automated Verification:
- [x] `pnpm --filter @tinyops/web build` passes
- [ ] Component tests pass

#### Manual Verification:
- [ ] Navigate to `/dev/design-system` — all sections render
- [ ] Every component variant is visually distinguishable
- [ ] Interactive components (Select, Dialog, Toggle, Tabs) work correctly
- [ ] Page is navigable via the sidebar TOC
- [ ] Colors look cohesive — accent and success are visually distinct
- [ ] Typography hierarchy is clear (display > heading > title > subheading > body > caption > overline)
- [ ] Shadow system creates visible depth progression

---

## Migration Strategy

### Token Migration (non-breaking)

Both old and new token names coexist:

| Old Tailwind Class | New Tailwind Class | CSS Variable |
|--------------------|--------------------|-------------|
| `bg-surface-primary` | `bg-bg-base` | `--bg-base` |
| `bg-surface-secondary` | `bg-bg-surface` | `--bg-surface` |
| `bg-surface-tertiary` | `bg-bg-raised` | `--bg-raised` |
| `bg-surface-elevated` | `bg-bg-elevated` | `--bg-elevated` |
| `border-edge` | `border-line-subtle` | `--border-subtle` |
| `border-edge-secondary` | `border-line-default` | `--border-default` |
| `text-content-primary` | `text-text-primary` | `--text-primary` |
| `text-content-secondary` | `text-text-secondary` | `--text-secondary` |
| `text-content-tertiary` | `text-text-tertiary` | `--text-tertiary` |
| `text-danger` | `text-status-danger` | `--status-danger` |
| `text-warning` | `text-status-warning` | `--status-warning` |
| `text-success` | `text-status-success` | `--status-success` |

Legacy aliases remain in both CSS custom properties and `tailwind.config.ts` until all pages are migrated in future phases. New components use the new token names exclusively. The Tailwind `colors.border` namespace is intentionally avoided — new border color classes use `border-line-*` to prevent collision with Tailwind's `border-*` width utilities.

**Legacy token lint enforcement:** Add an ESLint rule (via `eslint-plugin-tailwindcss` custom config or a simple `no-restricted-syntax` pattern) that warns when legacy token class names (`bg-surface-*`, `border-edge-*`, `text-content-*`) are used in new files or modified lines. This prevents new code from adopting deprecated tokens. Legacy aliases are scheduled for removal after all pages in the Priority Migration Order are complete.

### Component Migration (future phases)

After Phase 1 is complete, page-by-page migration proceeds:
1. Replace `inputClass` constants with `<Input>` component
2. Replace native `<select>` with `<Select>` component
3. Replace ad-hoc card divs with `<Card>` compound component
4. Replace modal implementations with `<Dialog>` wrapper
5. Replace inline progress bars with `<Progress>`
6. Replace ad-hoc empty states with `<EmptyState>`

Each page migration is a separate PR to keep diffs reviewable.

### Priority Migration Order

After Phase 1, migration proceeds in order of user traffic and impact:
1. **Freeze Window Form** (`freeze-window-form.tsx`) — highest traffic, 5+ form fields with `inputClass` duplication. Replaces `inputClass` with `<Input>`, native `<select>` with `<Select>`.
2. **Clause Builder** (`clause-builder.tsx`) — core rule creation flow, 12 native `<select>` instances.
3. **Condition Editor** (`condition-editor.tsx`) — complex multi-field form with dynamic options.
4. **Dashboard Cards** — highest visibility page, 6+ card patterns with padding drift.
5. **Modal consolidation** — 6 modal implementations → Dialog wrappers.

### Composition Patterns

New components compose together in the rule creation flow as follows:

**Clause Builder pattern:** `Card variant="inset"` wraps a row of `Select` (field picker) + `Select` (operator) + `Input` (value) + `Button variant="ghost" size="icon-sm"` (remove). Each row is a flex layout with `gap-2`. The Card's `padding="sm"` provides compact internal spacing.

**Form-level error handling:** When a form submission fails validation on multiple fields, each `<Input>` and `<Select>` receives its individual `error` prop. Additionally, a form-level error summary renders above the form using a `Card variant="inset"` with `border-status-danger/20` styling, listing all field errors as links that scroll to the relevant field via `element.scrollIntoView({ behavior: 'smooth', block: 'center' })`.

### Skeleton Composition Examples

Common loading patterns built from Skeleton primitives:
- **Card skeleton:** `<Card><Skeleton variant="text" lines={1} width="40%" /><Skeleton variant="text" lines={3} /><Skeleton variant="rectangular" height={32} /></Card>`
- **Table row skeleton:** `<Table.Row>` with `<Skeleton variant="text" />` in each cell
- **Form skeleton:** Stack of `<Skeleton variant="text" width="30%" />` (label) + `<Skeleton variant="rectangular" height={36} />` (input)

---

## Responsive Strategy

**Breakpoints:** The design system follows Tailwind's default breakpoints: `sm` (640px), `md` (768px), `lg` (1024px). Mobile-first approach.

**Component-level responsive behavior:**

| Component | < 640px (mobile) | 640-1024px (tablet) | > 1024px (desktop) |
|-----------|-------------------|---------------------|---------------------|
| Dialog | Full-width, max-h-[90vh], internal scroll | sm/md size centered | All sizes centered |
| Table | Horizontal scroll, sticky first column | Horizontal scroll if needed | Full width |
| Select dropdown | Full-width below trigger | Matches trigger width | Matches trigger width |
| Breadcrumb | Truncated items, show first + last with "..." | Full breadcrumb trail | Full breadcrumb trail |
| Card | Full-width, padding sm | padding md | padding variant default |
| Tabs | Horizontal scroll if many tabs | Full width | Full width |

**Spacing tokens:** `--space-page-x` uses `clamp(16px, 4vw, 32px)` to fluidly adapt horizontal page padding across viewports.

### Z-Index Layering Scale

All positioned overlays use a documented z-index scale to prevent stacking conflicts:

| Layer | Z-Index | Components |
|-------|---------|------------|
| Base content | 0 | Page content, cards |
| Sticky headers | 10 | Table sticky header, sticky sidebar |
| Dropdown | 50 | Select dropdown, Dropdown Menu, Popover |
| Dialog backdrop | 100 | Dialog overlay |
| Dialog content | 110 | Dialog panel |
| Toast | 200 | Sonner toast container |
| Tooltip | 300 | Tooltip overlays |

These values are defined as CSS custom properties in `globals.css`:
```css
--z-sticky: 10;
--z-dropdown: 50;
--z-dialog-backdrop: 100;
--z-dialog: 110;
--z-toast: 200;
--z-tooltip: 300;
```

---

## Additional Components (Phase 6b — after Phase 8)

These components exist in the codebase as ad-hoc implementations and should be systematized after the core design system ships:

1. **Dropdown Menu** — Right-click context menus and action menus (currently in `notification-bell.tsx`). Uses `AnimatePresence`, keyboard navigation, dividers, and icon support.
2. **Popover** — Rich content on hover/click, distinct from Tooltip (currently `quick-freeze-popover.tsx`). Uses portal + Floating UI positioning.
3. **Avatar** — User avatar with fallback initials (currently in `avatar-upload-modal.tsx`). Sizes, status indicator, group layout.
4. **Divider** — Horizontal/vertical separator with optional label (e.g., "or"). Replaces ad-hoc `border-t border-line-subtle` patterns.

These are documented here to signal they are planned, not forgotten.

---

## Performance Considerations

- **Bundle size**: `class-variance-authority` is ~2KB gzipped. No other new dependencies. Progress component uses CSS transitions instead of Framer Motion to avoid unnecessary FM imports in simple components.
- **Animation performance**: All Framer Motion animations use `transform` and `opacity` only (GPU-composited). No layout-triggering properties.
- **CSS custom properties**: Resolved at paint time, negligible performance cost. The expanded token set adds ~2KB to the CSS.
- **Select dropdown**: Uses `position: fixed` + client-only portal (guarded by `typeof document !== 'undefined'` for SSR safety) to avoid layout reflows when opening.
- **Skeleton shimmer**: Uses `background-position` animation (GPU-composited via `will-change: background-position`).
- **Reduced motion**: All animated components respect `prefers-reduced-motion` — animations replaced with instant transitions.

---

## Testing Strategy

### Unit Tests
- Each component renders without crashing
- Variant props produce correct class names (snapshot cva output)
- Accessibility attributes are present (aria-invalid on Input error, role=dialog on Dialog, role=switch on Toggle, aria-label on Badge remove button)

### Integration Tests
- Select: keyboard navigation cycles through options, search filters results, loading state renders spinner
- Dialog: focus trap contains tab cycling, Escape closes, backdrop click closes
- Toggle: Space bar toggles checked state, disabled state prevents toggling
- Input: error state shows icon + message, hover state applies border change

### Visual Regression Tests
- Playwright screenshot tests of the `/dev/design-system` showcase page, capturing each section
- Screenshots taken at 3 viewports: 375px (mobile), 768px (tablet), 1440px (desktop)
- Baseline screenshots committed directly to the repo under `apps/web/tests/screenshots/` (small PNGs, no LFS needed for a single showcase page)
- Pixel-drift threshold: 0.1% (configurable via `playwright.config.ts` `maxDiffPixelRatio`)
- CI runs these in the existing GitHub Actions workflow as a step after `pnpm build` passes
- To update baselines after intentional visual changes: `pnpm --filter @tinyops/web test:screenshots --update-snapshots`
- This is the primary safety net against visual regressions during token/component changes

### Form Library Integration
All form primitives (Input, Select, Textarea, Toggle) use `forwardRef`, making them compatible with `react-hook-form`'s `register()` pattern out of the box. Select additionally renders a hidden `<input type="hidden">` when `name` is provided, supporting `FormData` extraction for progressive enhancement and testing libraries.

---

## References

- Original issue: GitHub #38
- Brand identity: `.context/brand-identity.md`
- Business review: `.context/issue-38-design-system-business-review.md`
- Consumer review: `.context/issue-38-design-system-consumer-review.md`
- UX review: `.context/issue-38-design-system-ux-review.md`
- Current tokens: `apps/web/src/app/globals.css:6-21`
- Current Tailwind config: `apps/web/tailwind.config.ts`
- Current components: `apps/web/src/components/ui/*.tsx`
- Current motion presets: `apps/web/src/components/ui/motion.tsx`
- inputClass duplication: `freeze-window-form.tsx:12`, `business-hours-editor.tsx:31`, `clause-builder.tsx:55`, `action-picker.tsx:49`, `condition-editor.tsx:72`, `repo-picker.tsx:18`
- Native select locations: `clause-builder.tsx:138-170`, `condition-editor.tsx:122-234`, `action-picker.tsx:125-149`
- Modal duplication: `confirmation-modal.tsx`, `avatar-upload-modal.tsx`, `approval-modal.tsx`, `downgrade-modal.tsx`, `invite-modal.tsx`, `upgrade-modal.tsx`
