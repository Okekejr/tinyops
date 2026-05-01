## AI Context Summary

- **Purpose**: Build a Mintlify-quality documentation site using Nextra in the monorepo, deployed to docs.tinyops.cc
- **Use When**: Implementing, reviewing, or extending the TinyOps documentation site
- **Key Components**: apps/docs (new Nextra workspace), custom MDX components, TinyOps brand theme, content pages (getting-started, integrations, features, rule-reference, api)
- **Critical Dependencies**: Nextra 4.x, Next.js 14, Tailwind CSS 3.4, Geist fonts, existing design tokens in globals.css, Vercel deployment
- **Common Patterns**: MDX content with _meta.ts sidebar config, Layout/Navbar/Footer component props for theming, Pagefind for search, custom React components for API tables, CSS variable theming
- **Related Files**: apps/web/src/app/(marketing)/docs/page.tsx (current docs), apps/web/src/app/globals.css (design tokens), apps/web/tailwind.config.ts (theme config), docs/inspiration/documentation-sites/mintlify-blaze-docs-reference.png (visual target)

# Documentation Site Implementation Plan

## Skills To Be Used

- **manage-tests**: Use in Phase 7 for docs build verification and link checking tests

## Overview

Replace the single hardcoded docs page (`apps/web/src/app/(marketing)/docs/page.tsx`) with a full Nextra-powered documentation site at `apps/docs`. The site recreates the Mintlify visual pattern (dark sidebar, `⌘K` search, right-side TOC, feature cards, syntax-highlighted code blocks) using only open-source tools and TinyOps design tokens. Deploys to `docs.tinyops.cc` as a separate Vercel project at $0/mo.

**Visual target**: `docs/inspiration/documentation-sites/mintlify-blaze-docs-reference.png` (Blaze's Mintlify-powered docs)

## Current State Analysis

### What exists now:
- **Single docs page**: `apps/web/src/app/(marketing)/docs/page.tsx` — 4 sections (Getting Started, YAML Reference, Integration Guides, Webhook API) as hardcoded JSX arrays
- **Navigation links**: `/docs` linked from marketing page navbar (line 408) and footer (line 351)
- **Design tokens**: Complete token system in `apps/web/src/app/globals.css` (lines 15-148) — grays, emerald accent, semantic tokens for backgrounds, borders, text, status colors
- **Tailwind config**: Full custom theme in `apps/web/tailwind.config.ts` — Geist fonts, typography scale, border radii, shadows, animations
- **Logo component**: `apps/web/src/components/brand/logo.tsx` — hex-bolt wordmark with emerald accent
- **Monorepo**: pnpm workspaces (`apps/*`, `packages/*`) with Turbo build pipeline
- **Vercel deploy**: `apps/web/vercel.json` uses `pnpm turbo build --filter=@tinyops/web`

### Key Discoveries:
- Nextra 4.6.1 (latest stable, released Jan 13 2025) requires App Router exclusively — peer dep `next>=14`, `react>=18`
- Nextra 4 uses **Pagefind** (Rust-based static search) instead of Flexsearch — requires `pagefind` devDependency and a `postbuild` script
- Nextra 4 has **no theme.config.tsx** — all theming is via component props on `<Layout>`, `<Navbar>`, `<Footer>` in layout.tsx
- `_meta.ts` files (not `.json`) control sidebar navigation — TypeScript for type safety
- Shiki syntax highlighting runs at build time — zero runtime JS cost
- Built-in components: `Cards`, `Callout`, `Steps`, `Tabs`, `FileTree` from `nextra/components`
- CSS integration: `@import 'nextra-theme-docs/style.css'` in globals.css alongside Tailwind
- All design tokens are CSS custom properties — portable to any Next.js app via copy
- 6 rule templates exist in `apps/web/src/lib/rule-templates.ts` with full YAML examples
- 6 policy templates exist in `packages/shared/src/constants/policy-templates.ts`
- Extensive API surface: 20+ controller modules with documented endpoints
- Template variables documented in `apps/web/src/lib/template-variables.ts`
- `docs/projects/generic-webhook-triggers/implementation-plan.md` has 1,272 lines of webhook detail

### Content ready to migrate/expand:
| Source | Content | Target Pages |
|--------|---------|-------------|
| docs page.tsx section 1 | Getting Started (4 steps) | getting-started/quickstart.mdx |
| docs page.tsx section 2 | YAML Reference (triggers, conditions, actions) | rule-reference/yaml-syntax.mdx, triggers.mdx, conditions.mdx, actions.mdx |
| docs page.tsx section 3 | Integration Guides (5 providers) | integrations/github.mdx, vercel.mdx, supabase.mdx, slack.mdx, email.mdx |
| docs page.tsx section 4 | Webhook API (4 topics) | api/webhooks-api.mdx |
| rule-templates.ts | 6 rule templates with YAML | getting-started/create-first-rule.mdx, rule-reference/ examples |
| policy-templates.ts | 6 policy templates | features/policies.mdx |
| API controllers | 50+ endpoints across 20 modules | api/authentication.mdx, api/rules.mdx, api/policies.mdx, etc. |
| deployment-guide.md | Infrastructure setup | Not migrated (internal only) |

## What We're NOT Doing

- **No i18n** — English only for now
- **No versioned docs** — single version, updated in place
- **No API playground** — static API reference only (playground is a growth-stage feature)
- **No blog** — docs theme only, no blog theme
- **No custom search backend** — Pagefind (client-side, Rust-built static index) is sufficient for 30-40 pages
- **No runtime SSR** — all pages are statically generated at build time via `generateStaticParams` (deploy mode is standard Next.js server for Nextra 4 compatibility, but all content is pre-rendered)
- **No migration of internal docs** — `docs/projects/` and `docs/context/` stay internal

## Implementation Approach

**Framework**: Nextra 4.x with `nextra-theme-docs` — App Router mode, same monorepo.

**Strategy**: Build the docs app in 8 phases, front-loading the scaffold and theme so content authors can write MDX pages against a working local dev server from Phase 3 onward.

**Mintlify pattern recreation**: The Blaze reference screenshot shows 5 key UI elements — all available in Nextra 4 out-of-box or via lightweight custom components:
1. Dark sidebar with nested sections → Nextra sidebar via `_meta.ts` files
2. `⌘K` search → Nextra Pagefind (built-in, Rust-based static search)
3. Right-side "On this page" TOC → Nextra TOC via `<Layout toc={{ float: true, title: 'On this page' }}>`
4. Feature cards in content → `<Cards>` / `<Cards.Card>` from `nextra/components`
5. Top nav with tabs → `_meta.ts` with `type: 'page'` entries

---

## Phase 1: Scaffold Nextra 4 Workspace

### Overview
Create `apps/docs` as a new monorepo workspace with Nextra 4.6.1, Next.js 14, Tailwind CSS, Pagefind search, and Geist fonts. Verify it builds and runs locally.

### Implementation:

#### 1. Create workspace directory structure
```
apps/docs/
├── src/
│   ├── app/
│   │   ├── layout.tsx          # Root layout with Layout/Navbar/Footer
│   │   ├── globals.css         # Tailwind + nextra-theme-docs styles + TinyOps tokens
│   │   └── [[...mdxPath]]/     # Catch-all route for MDX pages
│   │       └── page.tsx
│   ├── content/                # MDX content files (Nextra 4 convention)
│   │   ├── _meta.ts            # Root sidebar/nav config
│   │   └── index.mdx           # Landing page
│   └── components/             # Custom components (logo, cards, etc.)
├── mdx-components.tsx          # MDX component overrides (root level)
├── next.config.mjs             # Nextra wrapper config
├── package.json
├── tsconfig.json
├── postcss.config.mjs
└── tailwind.config.ts
```

**Note**: No `theme.config.tsx` — Nextra 4 configures theming entirely via component props in `layout.tsx`.

#### 2. Package configuration
**File**: `apps/docs/package.json`
```json
{
  "name": "@tinyops/docs",
  "version": "0.1.0",
  "private": true,
  "scripts": {
    "dev": "next dev --port 3002",
    "build": "next build --webpack",
    "postbuild": "pagefind --site .next/server/app --output-path public/_pagefind",
    "start": "next start",
    "lint": "next lint"
  },
  "dependencies": {
    "next": "^14.2.0",
    "nextra": "^4.6.1",
    "nextra-theme-docs": "^4.6.1",
    "react": "^18.3.0",
    "react-dom": "^18.3.0",
    "geist": "^1.3.0",
    "clsx": "^2.1.0",
    "tailwind-merge": "^2.0.0",
    "lucide-react": "^0.400.0"
  },
  "devDependencies": {
    "@types/node": "^20.0.0",
    "@types/react": "^18.3.0",
    "@types/react-dom": "^18.3.0",
    "autoprefixer": "^10.4.0",
    "pagefind": "^1.3.0",
    "postcss": "^8.4.0",
    "tailwindcss": "^3.4.0",
    "typescript": "^5.5.0"
  }
}
```

Key differences from v3:
- `"build": "next build --webpack"` — Nextra 4 requires webpack flag
- `"postbuild": "pagefind ..."` — generates static search index after build
- `pagefind` in devDependencies — replaces Flexsearch entirely

#### 3. Next.js config with Nextra 4
**File**: `apps/docs/next.config.mjs`
```javascript
import nextra from 'nextra'

const withNextra = nextra({
  defaultShowCopyCode: true,
  search: {
    codeblocks: false
  },
  contentDirBasePath: '/'
})

export default withNextra({
  reactStrictMode: true,
  // No `output: 'export'` — deploy as standard Next.js on Vercel (SSR-capable but pages are statically generated at build via generateStaticParams).
  // This is intentional: Nextra 4 uses dynamic page-map generation that works best with standard Next.js server mode.
  // Vercel will still serve pages from CDN cache (ISR) — performance is equivalent to static export.
  // Pagefind indexes from .next/server/app (not out/) since we're NOT using static export.
})
```

**Note**: No `theme` or `themeConfig` options — those were v3. Nextra 4 discovers the theme from the `nextra-theme-docs` import in layout.tsx.

#### 4. App Router layout (Nextra 4 pattern — no theme.config.tsx)
**File**: `apps/docs/src/app/layout.tsx`

In Nextra 4, ALL theme configuration happens via component props here:
```tsx
import { GeistSans } from 'geist/font/sans'
import { GeistMono } from 'geist/font/mono'
import { Footer, Layout, Navbar } from 'nextra-theme-docs'
import { Head } from 'nextra/components'
import { getPageMap } from 'nextra/page-map' // verify: may be 'nextra/page' — check Nextra 4 exports at install time
import { Logo } from '@/components/logo'
import './globals.css'

export const metadata = {
  title: { default: 'TinyOps Docs', template: '%s - TinyOps Docs' },
  description: 'Documentation for TinyOps — automated guardrails for your dev stack',
}

export default async function RootLayout({ children }: { children: React.ReactNode }) {
  const pageMap = await getPageMap()

  return (
    <html lang="en" dir="ltr" className={`${GeistSans.variable} ${GeistMono.variable}`} suppressHydrationWarning>
      <Head>
        <meta name="theme-color" content="#08080c" />
        <link rel="icon" href="/favicon.ico" />
      </Head>
      <body>
        <Layout
          pageMap={pageMap}
          docsRepositoryBase="https://github.com/Okekejr/tinyops/tree/main/apps/docs/src/content"
          editLink="Edit this page"
          sidebar={{ defaultMenuCollapseLevel: 2, toggleButton: true }}
          toc={{ float: true, title: 'On this page', backToTop: 'Scroll to top' }}
          navigation={{ prev: true, next: true }}
          darkMode={false}
          nextThemes={{ defaultTheme: 'dark', forcedTheme: 'dark' }}
          navbar={
            <Navbar
              logo={<Logo size="sm" />}
              projectLink="https://github.com/Okekejr/tinyops"
            />
          }
          footer={
            <Footer>
              <div className="flex w-full items-center justify-between text-sm text-gray-400">
                <span>&copy; {new Date().getFullYear()} TinyOps</span>
                <div className="flex gap-4">
                  <a href="https://tinyops.cc">Home</a>
                  <a href="https://tinyops.cc/pricing">Pricing</a>
                  <a href="https://app.tinyops.cc">Dashboard</a>
                </div>
              </div>
            </Footer>
          }
        >
          {children}
        </Layout>
      </body>
    </html>
  )
}
```

Key Layout props (from Nextra 4 docs-theme API):
- `sidebar.defaultMenuCollapseLevel` (number, default 2) — folder nesting collapse depth
- `sidebar.toggleButton` (boolean) — show/hide sidebar toggle
- `toc.float` (boolean, default true) — sticky TOC on right
- `toc.title` (ReactNode) — heading above TOC
- `darkMode` (boolean) — show dark mode toggle (false = hide it)
- `nextThemes.defaultTheme` / `forcedTheme` — force dark mode
- `navigation` — prev/next links at page bottom
- `docsRepositoryBase` — for "Edit this page" links

#### 5. MDX catch-all route
**File**: `apps/docs/src/app/[[...mdxPath]]/page.tsx`
```tsx
import { generateStaticParamsFor, importPage } from 'nextra/pages'
import { useMDXComponents as getMDXComponents } from '../../../mdx-components' // relative to src/app/[[...mdxPath]]/ — 3 levels up to root mdx-components.tsx

export const generateStaticParams = generateStaticParamsFor('mdxPath')

export async function generateMetadata(props: { params: Promise<{ mdxPath?: string[] }> }) {
  const params = await props.params
  const { metadata } = await importPage(params.mdxPath)
  return metadata
}

const Wrapper = getMDXComponents().wrapper

export default async function Page(props: { params: Promise<{ mdxPath?: string[] }> }) {
  const params = await props.params
  const result = await importPage(params.mdxPath)
  const { default: MDXContent, toc, metadata } = result
  return (
    <Wrapper toc={toc} metadata={metadata}>
      <MDXContent {...props} params={params} />
    </Wrapper>
  )
}
```

#### 6. MDX components registration
**File**: `apps/docs/mdx-components.tsx` (root level, NOT inside src/)
```tsx
import { useMDXComponents as getDocsMDXComponents } from 'nextra-theme-docs'

export function useMDXComponents(components?: Record<string, React.ComponentType>) {
  return getDocsMDXComponents({
    // Custom component overrides added in Phase 3
    ...components,
  })
}
```

#### 7. Landing content page
**File**: `apps/docs/src/content/index.mdx`
```mdx
---
title: Introduction
description: Everything you need to get started with TinyOps
---

# Introduction

Build automated guardrails for your dev stack with TinyOps.

TinyOps lets you write declarative rules in YAML that monitor your GitHub repos, Vercel deployments, Supabase databases, and more. When conditions are met, TinyOps takes action: Slack alerts, PR comments, deployment rollbacks, email notifications.
```

#### 8. Root meta configuration (final version — used from Phase 1, no further changes in Phase 6)
**File**: `apps/docs/src/content/_meta.ts`
```typescript
export default {
  index: {
    title: 'Introduction',
    type: 'page',
    theme: { layout: 'full' }
  },
  'getting-started': 'Getting Started',
  integrations: 'Integrations',
  features: 'Features',
  'rule-reference': 'Rule Reference',
  api: {
    title: 'API Reference',
    type: 'page',
  },
  '###': { type: 'separator' },
  dashboard: {
    title: 'Dashboard',
    href: 'https://app.tinyops.cc',
    newWindow: true,
  },
}
```

Using `type: 'page'` on `api` makes it appear as a top navbar tab (like Blaze's "API Reference" tab). The `dashboard` entry adds an external link to the navbar. This is the final configuration — Phase 6 does not modify this file.

**Note on `_meta.ts` placement**: In Nextra 4 with the content directory approach, `_meta.ts` files are co-located alongside MDX files inside `src/content/`. Each subdirectory (e.g., `getting-started/`, `integrations/`) gets its own `_meta.ts` to control that section's sidebar order. The `contentDirBasePath: '/'` in next.config.mjs maps `src/content/` to the root URL path.

#### 9. TypeScript configuration
**File**: `apps/docs/tsconfig.json`
```json
{
  "compilerOptions": {
    "target": "ES2017",
    "lib": ["dom", "dom.iterable", "esnext"],
    "allowJs": true,
    "skipLibCheck": true,
    "strict": true,
    "noEmit": true,
    "esModuleInterop": true,
    "module": "esnext",
    "moduleResolution": "bundler",
    "resolveJsonModule": true,
    "isolatedModules": true,
    "jsx": "preserve",
    "incremental": true,
    "baseUrl": ".",
    "paths": {
      "@/*": ["./src/*"]
    },
    "plugins": [{ "name": "next" }]
  },
  "include": ["next-env.d.ts", "**/*.ts", "**/*.tsx", "**/*.mdx"],
  "exclude": ["node_modules"]
}
```

The `@/*` path alias maps to `./src/*`, allowing imports like `@/components/logo` and `@/lib/utils` — matching the web app's convention.

#### 10. PostCSS configuration
**File**: `apps/docs/postcss.config.mjs`
```javascript
export default {
  plugins: {
    tailwindcss: {},
    autoprefixer: {},
  },
}
```

Required for Tailwind CSS v3 to process styles.

#### 11. Add `_pagefind/` to .gitignore
**File**: `apps/docs/.gitignore`
```
_pagefind/
```

#### 12. Verify workspace registration
- Confirm `pnpm-workspace.yaml` already includes `apps/*` (it does)
- Run `pnpm install` from root to link the new workspace and install Pagefind
- Run `pnpm --filter @tinyops/docs dev` to verify it starts on port 3002
- Run `pnpm --filter @tinyops/docs build` to verify build + Pagefind postbuild succeeds

### Success Criteria:

#### Automated Verification:
- [ ] `pnpm --filter @tinyops/docs build` completes without errors (including postbuild Pagefind step)
- [ ] `pnpm --filter @tinyops/docs lint` passes
- [ ] TypeScript compiles cleanly
- [ ] `public/_pagefind/` directory created after build

#### Manual Verification:
- [ ] `localhost:3002` shows the Nextra docs theme with the index page
- [ ] Sidebar renders with section headings from `_meta.ts`
- [ ] Search (`⌘K`) opens the Pagefind search modal
- [ ] Dark mode is forced (no toggle visible)

---

## Phase 2: TinyOps Brand Theme

### Overview
Override Nextra 4's default theme CSS with TinyOps design tokens to match the Mintlify aesthetic from the reference screenshot. Dark mode forced, emerald accent, Geist fonts, and the branded surface hierarchy.

### Implementation:

#### 1. Global CSS with TinyOps tokens + Nextra 4 styles
**File**: `apps/docs/src/app/globals.css`

Import Nextra's theme stylesheet alongside Tailwind v3 directives. The web app uses Tailwind v3.4, so the docs app stays on v3 for consistency:

```css
@tailwind base;
@tailwind components;
@tailwind utilities;

@import 'nextra-theme-docs/style.css';

/* ── TinyOps raw palette ───────────────────────── */
:root {
  --gray-1: 8 8 12;
  --gray-2: 14 14 18;
  --gray-3: 22 22 28;
  --gray-4: 32 32 40;
  --gray-5: 45 45 55;
  --gray-6: 65 65 78;
  --gray-7: 90 90 105;
  --gray-8: 128 128 145;
  --gray-9: 160 160 175;
  --gray-10: 190 190 200;
  --gray-11: 220 220 228;
  --gray-12: 250 250 252;
  --emerald-1: 6 78 59;
  --emerald-2: 4 120 87;
  --emerald-3: 16 185 129;
  --emerald-4: 52 211 153;
  --emerald-5: 110 231 183;
  --emerald-6: 167 243 208;
  --emerald-7: 209 250 229;
  /* ... additional status colors from web globals.css ... */
}

/* ── Force dark mode globally ──────────────────── */
:root { color-scheme: dark; }

/* ── Nextra 4 theme overrides ──────────────────── */
/* Nextra 4 uses data attributes and CSS classes — inspect at runtime to find exact selectors */

/* Page background */
body, html {
  background: rgb(var(--gray-1));
}

/* Sidebar */
nav[class*="sidebar"] {
  background: rgb(var(--gray-2));
  border-right-color: rgb(var(--gray-4) / 0.3);
}

/* Active sidebar item — emerald accent (Mintlify pattern) */
a[data-active="true"] {
  background: rgb(var(--emerald-4) / 0.1);
  color: rgb(var(--emerald-4));
  border-radius: 8px;
}

/* Search modal */
[data-pagefind-ui] input,
.nextra-search input {
  background: rgb(var(--gray-3));
  border-color: rgb(var(--gray-4) / 0.3);
}

/* TOC active heading */
.nextra-toc a[aria-current="true"],
nav[class*="toc"] a[aria-current="true"] {
  color: rgb(var(--emerald-4));
}

/* Code blocks */
pre {
  background: rgb(var(--gray-2)) !important;
  border: 1px solid rgb(var(--gray-4) / 0.2);
  border-radius: 12px;
}

/* Links */
article a {
  color: rgb(var(--emerald-4));
}

/* Scrollbar — match web app */
::-webkit-scrollbar { width: 6px; height: 6px; }
::-webkit-scrollbar-track { background: transparent; }
::-webkit-scrollbar-thumb {
  background: rgb(var(--gray-5));
  border-radius: 3px;
}
```

**Important**: The exact Nextra 4 CSS class names may differ at runtime. During implementation, use browser DevTools to inspect the rendered DOM and adjust selectors accordingly. The selectors above are based on Nextra's documented patterns — refine with specificity as needed.

#### 2. Tailwind config for docs
**File**: `apps/docs/tailwind.config.ts`

Port relevant theme extensions from `apps/web/tailwind.config.ts`:
- Font families (Geist Sans/Mono variables)
- Color tokens (accent, surface, edge, content) for use in custom components
- Border radius scale (6/4/8/12/16px)
- Box shadows (card, glow-accent)
- Content paths must include Nextra theme package for Tailwind to scan:

```typescript
import type { Config } from 'tailwindcss'

const config: Config = {
  content: [
    './src/**/*.{tsx,mdx}',
    './mdx-components.tsx',
    // Nextra theme components — required for Tailwind to scan their classes
    './node_modules/nextra-theme-docs/**/*.js',
  ],
  theme: {
    extend: {
      fontFamily: {
        sans: ['var(--font-geist-sans)', 'system-ui', 'sans-serif'],
        mono: ['var(--font-geist-mono)', 'ui-monospace', 'monospace'],
      },
      colors: {
        accent: {
          DEFAULT: 'rgb(var(--emerald-4))',
          hover: 'rgb(var(--emerald-5))',
          muted: 'rgb(var(--emerald-3) / 0.15)',
          subtle: 'rgb(var(--emerald-3) / 0.08)',
        },
        surface: {
          primary: 'rgb(var(--gray-1))',
          secondary: 'rgb(var(--gray-2))',
          raised: 'rgb(var(--gray-3))',
        },
        edge: {
          DEFAULT: 'rgb(var(--gray-4) / 0.3)',
          strong: 'rgb(var(--gray-5) / 0.5)',
        },
        content: {
          primary: 'rgb(var(--gray-12))',
          secondary: 'rgb(var(--gray-10))',
          tertiary: 'rgb(var(--gray-8))',
        },
      },
      borderRadius: {
        DEFAULT: '6px',
        sm: '4px',
        md: '8px',
        lg: '12px',
        xl: '16px',
      },
      boxShadow: {
        card: '0 1px 3px rgb(0 0 0 / 0.2), 0 0 0 1px rgb(var(--gray-4) / 0.1)',
        'glow-accent': '0 0 20px rgb(var(--emerald-4) / 0.15)',
      },
    },
  },
  plugins: [],
  darkMode: 'class',
}

export default config
```

#### 3. Logo component for docs
**File**: `apps/docs/src/components/logo.tsx`

Port `apps/web/src/components/brand/logo.tsx` into the docs workspace.

**Dependency chain to resolve**: `logo.tsx` imports `cn` from `@/lib/utils`, which depends on `clsx` and `tailwind-merge`. These must be handled:

1. Add `clsx` and `tailwind-merge` to `apps/docs/package.json` dependencies
2. Create `apps/docs/src/lib/utils.ts` with the `cn` utility:
```typescript
import { clsx, type ClassValue } from 'clsx';
import { twMerge } from 'tailwind-merge';

export function cn(...inputs: ClassValue[]) {
  return twMerge(clsx(inputs));
}
```
3. Copy `logo.tsx` and update its import from `@/lib/utils` to `../lib/utils` (or configure `@/` path alias in tsconfig)

**Note**: Since Nextra 4 configures everything via layout.tsx props (no theme.config.tsx), the Logo is already wired up in Phase 1's `<Navbar logo={<Logo size="sm" />} />`.

### Success Criteria:

#### Automated Verification:
- [ ] Build passes with custom theme
- [ ] No CSS compilation errors
- [ ] Tailwind scans Nextra theme classes without warnings

#### Manual Verification:
- [ ] Page background is `--gray-1` (nearly black, rgb(8, 8, 12))
- [ ] Sidebar background is `--gray-2` with subtle border
- [ ] Active sidebar link has emerald accent highlight (matching Mintlify reference)
- [ ] Pagefind search modal matches dark theme
- [ ] Code blocks use `--gray-2` background with rounded corners
- [ ] TOC "On this page" active link is emerald
- [ ] Logo renders correctly in navbar top-left
- [ ] Geist Sans for body text, Geist Mono for code
- [ ] No dark mode toggle visible (forced dark)
- [ ] Overall feel matches Mintlify reference screenshot

---

## Phase 3: Custom MDX Components

### Overview
Leverage Nextra 4's built-in components (`Cards`, `Callout`, `Steps`, `Tabs` from `nextra/components`) and build only the custom ones needed to recreate Mintlify patterns: API endpoint displays, YAML examples with filename headers, and integration badges.

### Implementation:

#### 1. Built-in components — use directly from Nextra 4
These are already available via `nextra/components` with no custom code needed:

**`<Cards>` / `<Cards.Card>`** — feature card grid (Mintlify "What You Can Build" pattern):
```mdx
import { Cards } from 'nextra/components'

<Cards num={2}>
  <Cards.Card icon={<Zap />} title="PR Health Pack" href="/features/pr-health-pack" />
  <Cards.Card icon={<Shield />} title="Cost Guard" href="/features/cost-guard" />
</Cards>
```
- `num` prop controls columns (default 3, use 2 to match Mintlify reference)
- `icon`, `title`, `href`, `arrow` props available on `Cards.Card`

**`<Callout>`** — admonition/info boxes:
```mdx
import { Callout } from 'nextra/components'

<Callout type="info">Useful information users should know.</Callout>
<Callout type="warning">Proceed with caution.</Callout>
<Callout type="error">Something went wrong.</Callout>
<Callout type="important">Critical information.</Callout>
```
- Types: `default`, `info`, `warning`, `error`, `important`, `null`
- Custom emoji: `<Callout type="info" emoji="⭐">`
- Style via CSS targeting type — customize in globals.css to use TinyOps status colors

**`<Steps>`** — step-by-step guides:
```mdx
import { Steps } from 'nextra/components'

<Steps>
### Sign up
Create an account at tinyops.cc.

### Connect integration
Link GitHub, Vercel, or Slack.

### Create your first rule
Write YAML or use the visual builder.
</Steps>
```

**`<Tabs>`** — tabbed content (useful for showing YAML vs. visual builder, or curl vs. SDK):
```mdx
import { Tabs } from 'nextra/components'

<Tabs items={['YAML', 'Visual Builder']}>
  <Tabs.Tab>```yaml ... ```</Tabs.Tab>
  <Tabs.Tab>Use the drag-and-drop editor...</Tabs.Tab>
</Tabs>
```

**`<FileTree>`** — directory structures (useful for project setup docs).

**Code blocks** — Shiki syntax highlighting is automatic. Features available via markdown:
- Copy button: `defaultShowCopyCode: true` (set in next.config.mjs)
- Filename: ````yaml filename="stale-pr-alert.yaml"` ``` — shows title bar with filename
- Line highlighting: ````yaml {2,5-7}` ```
- Line numbers: ````yaml showLineNumbers` ```

This means the separate `<YamlExample>` component from the original plan is **NOT needed** — Nextra's built-in code block with `filename` prop does exactly this.

#### 2. Custom: API Endpoint component
**File**: `apps/docs/src/components/api-endpoint.tsx`

The only truly custom component needed — Nextra doesn't have an API endpoint display:
```tsx
const METHOD_COLORS = {
  GET: 'bg-blue-500/10 text-blue-400 border-blue-500/20',
  POST: 'bg-emerald-500/10 text-emerald-400 border-emerald-500/20',
  PUT: 'bg-amber-500/10 text-amber-400 border-amber-500/20',
  DELETE: 'bg-red-500/10 text-red-400 border-red-500/20',
} as const

interface ApiEndpointProps {
  method: keyof typeof METHOD_COLORS
  path: string
  description: string
  auth?: boolean
  children?: React.ReactNode
}

export function ApiEndpoint({ method, path, description, auth = true, children }: ApiEndpointProps) {
  return (
    <div className="my-4 rounded-lg border border-edge bg-surface-secondary p-4">
      <div className="flex items-center gap-3 mb-2">
        <span className={`px-2 py-0.5 rounded text-xs font-mono font-bold border ${METHOD_COLORS[method]}`}>
          {method}
        </span>
        <code className="text-sm font-mono text-content-primary">{path}</code>
        {auth && <span className="text-xs text-content-tertiary">🔒 Auth required</span>}
      </div>
      <p className="text-sm text-content-secondary mb-2">{description}</p>
      {children}
    </div>
  )
}
```

Usage in MDX:
```mdx
<ApiEndpoint method="POST" path="/api/rules" description="Create a new rule from YAML definition." />
<ApiEndpoint method="GET" path="/api/rules" description="List all rules with pagination." />
```

#### 3. Custom: Integration Badge component
**File**: `apps/docs/src/components/integration-badge.tsx`

Small inline badge for mentioning integrations in context:
```tsx
const PROVIDERS = {
  github: { label: 'GitHub', color: 'text-gray-300' },
  vercel: { label: 'Vercel', color: 'text-gray-300' },
  supabase: { label: 'Supabase', color: 'text-emerald-400' },
  slack: { label: 'Slack', color: 'text-purple-400' },
  email: { label: 'Email', color: 'text-blue-400' },
} as const

export function IntegrationBadge({ provider }: { provider: keyof typeof PROVIDERS }) {
  const { label, color } = PROVIDERS[provider]
  return (
    <span className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-md text-xs font-medium bg-surface-raised border border-edge ${color}`}>
      {label}
    </span>
  )
}
```

#### 4. Register custom components for MDX
**File**: `apps/docs/mdx-components.tsx` (update from Phase 1)
```tsx
import { useMDXComponents as getDocsMDXComponents } from 'nextra-theme-docs'
import { ApiEndpoint } from './src/components/api-endpoint'
import { IntegrationBadge } from './src/components/integration-badge'

export function useMDXComponents(components?: Record<string, React.ComponentType>) {
  return getDocsMDXComponents({
    ApiEndpoint,
    IntegrationBadge,
    ...components,
  })
}
```

**Note**: `Cards`, `Callout`, `Steps`, `Tabs`, `FileTree` are imported directly in MDX files from `nextra/components` — they don't need to be registered in mdx-components.tsx.

### Success Criteria:

#### Automated Verification:
- [ ] Build passes with all custom components registered
- [ ] TypeScript types are correct for all component props

#### Manual Verification:
- [ ] `<Cards num={2}>` renders in 2-column grid matching Mintlify reference
- [ ] `<Callout type="info">` renders with appropriate styling
- [ ] `<ApiEndpoint method="POST">` shows color-coded method badge + mono path
- [ ] `<Steps>` renders numbered steps with visual connectors
- [ ] Code blocks with `filename="rule.yaml"` show title bar + copy button
- [ ] `<IntegrationBadge provider="github" />` renders inline pill
- [ ] All components respect dark theme

---

## Phase 4: Content Migration — Core Pages

### Overview
Migrate all existing content from the hardcoded `page.tsx` into MDX pages, expanding each section with real YAML code examples, detailed steps, and structured navigation.

### Implementation:

#### 1. Getting Started section
**Directory**: `apps/docs/src/content/getting-started/`

**Files to create:**

`_meta.ts`:
```typescript
export default {
  quickstart: 'Quickstart',
  'connect-integration': 'Connect an Integration',
  'create-first-rule': 'Create Your First Rule',
}
```

`quickstart.mdx` — Expand "Sign up" into a full quickstart:
- Account creation at tinyops.cc
- Organization setup
- Dashboard overview
- First integration connection
- First rule creation
- Verification

`connect-integration.mdx` — Expand "Connect an integration":
- Navigate to Integrations page
- Provider selection
- Auth flow per provider (OAuth for GitHub/Slack, API token for Vercel, URL+key for Supabase)
- Verification of connection
- Troubleshooting common issues

`create-first-rule.mdx` — Expand "Create a rule" with real YAML examples:
- Visual builder walkthrough
- YAML editor walkthrough
- Use the "Stale PR alert" template from `rule-templates.ts` as the example
- Full YAML with annotations:
```yaml
name: stale-pr-alert
trigger:
  type: schedule
  cron: "0 9 * * 1-5"
condition:
  provider: github
  check: pr_age_days
  operator: gt
  value: 3
action:
  provider: slack
  type: send_message
  params:
    channel: "#engineering"
    message: "{{condition.result}} PRs are older than 3 days"
```
- Test Run explanation
- Shadow mode vs. live mode

#### 2. YAML Rule Reference section
**Directory**: `apps/docs/src/content/rule-reference/`

**Files to create:**

`_meta.ts`:
```typescript
export default {
  'yaml-syntax': 'YAML Syntax',
  triggers: 'Triggers',
  conditions: 'Conditions',
  actions: 'Actions',
  'template-variables': 'Template Variables',
}
```

`yaml-syntax.mdx` — Full rule structure reference:
- Complete rule schema with all fields
- Required vs. optional fields
- Naming conventions
- Validation rules

`triggers.mdx` — Expand from page.tsx "Triggers" content:
- `schedule` type with cron syntax and examples
- `webhook` type with event names
- `poll` type with interval formats (5m, 1h, 1d)
- Table of trigger types with parameters

`conditions.mdx` — Expand from page.tsx "Conditions" content:
- All operators: gt, lt, eq, gte, lte, contains, not_contains, matches, none_match, any_match, is_empty, is_not_empty
- Table with operator, description, value type, example
- Provider-specific checks (GitHub checks, Vercel checks, Supabase checks)
- Optional conditions (rules can skip conditions)

`actions.mdx` — Expand from page.tsx "Actions" content:
- Actions per provider with params
- GitHub: create_comment, create_issue, add_label
- Vercel: redeploy, rollback
- Slack: send_message, send_dm, upload_file
- Email: send with to, subject, body
- Template variable usage in action params

`template-variables.mdx` — From `template-variables.ts`:
- `{{condition.result}}` — value from condition evaluation
- `{{org.owner.email}}` — organization owner's email
- `{{rule.name}}` — current rule name
- `{{now}}` — ISO timestamp
- `{{trigger.data.*}}` — webhook payload fields
- Examples showing variable interpolation in action params

#### 3. Source content extraction
All text content migrates from `apps/web/src/app/(marketing)/docs/page.tsx` sections array (lines 8-53). Expand each `{ heading, text }` pair into a full MDX section with code examples, callouts, and cross-links.

### Success Criteria:

#### Automated Verification:
- [ ] All MDX files parse without errors
- [ ] Build completes with all new pages
- [ ] No broken internal links

#### Manual Verification:
- [ ] Sidebar shows Getting Started and Rule Reference sections with nested pages
- [ ] YAML code blocks have syntax highlighting and copy buttons
- [ ] Cross-links between pages work (e.g., quickstart links to create-first-rule)
- [ ] Page TOC ("On this page") renders correctly for each page

---

## Phase 5: Content Expansion — Integrations, Features, API

### Overview
Write all remaining content pages: one page per integration provider, one per feature, and API reference pages. This is the bulk of the content work.

### Implementation:

#### 1. Integration Guides
**Directory**: `apps/docs/src/content/integrations/`

`_meta.ts`:
```typescript
export default {
  github: 'GitHub',
  vercel: 'Vercel',
  supabase: 'Supabase',
  slack: 'Slack',
  email: 'Email',
}
```

Each integration page follows the same template structure:

**`github.mdx`** (expand from page.tsx line 35):
- Overview: what GitHub integration enables
- Setup: OAuth flow walkthrough, permissions required
- Available Checks: pr_age_days, pr_files_changed, pr_review_status, open_prs_count, open_issues_count (with params and return types)
- Available Actions: create_comment, create_issue, add_label (with params)
- Webhook Events: pull_request.opened, push, issues.opened, workflow_run.completed
- Example Rules: 2-3 complete YAML examples using GitHub
- Troubleshooting: common OAuth issues, rate limits

**`vercel.mdx`** (expand from page.tsx line 36):
- Overview: cost monitoring, deployment management
- Setup: API token from Account Settings > Tokens
- Available Checks: billing_mtd, billing_projected, deployment_status, deployment_domain, bandwidth_usage, serverless_invocations
- Available Actions: redeploy, rollback
- Example Rules: cost spike alert, deployment rollback on error
- Troubleshooting: token permissions, project scoping

**`supabase.mdx`** (expand from page.tsx line 37):
- Overview: database monitoring
- Setup: project URL + service role key
- Available Checks: table_row_count, auth_users_count, db_size, storage_usage
- Available Actions: none in v1 (data source only — note this clearly)
- Example Rules: database size monitoring
- Troubleshooting: connection issues, RLS considerations

**`slack.mdx`** (expand from page.tsx line 38):
- Overview: notifications and alerts
- Setup: OAuth bot token flow, required scopes
- Available Checks: channel_member_count
- Available Actions: send_message (channel), send_dm, upload_file
- Example Rules: alert to #engineering channel
- Troubleshooting: bot permissions, channel access

**`email.mdx`** (expand from page.tsx line 39):
- Overview: built-in email via Resend (always available, no setup)
- Available Actions: send with to, subject, body params
- Template variables in email body
- Example Rules: weekly summary email to org owner

#### 2. Feature Documentation
**Directory**: `apps/docs/src/content/features/`

`_meta.ts`:
```typescript
export default {
  'pr-health-pack': 'PR Health Pack',
  'cost-guard': 'Cost Guard',
  'deploy-safety': 'Deploy Safety',
  policies: 'Policies',
  'simulation-mode': 'Simulation Mode',
  webhooks: 'Webhooks',
  'dashboard-analytics': 'Dashboard & Analytics',
  schedules: 'Schedules',
  approvals: 'Approvals',
  'audit-log': 'Audit Log',
}
```

**`pr-health-pack.mdx`**:
- What PR Health monitors (age, size, review status, labels)
- Confidence scoring system
- Shadow mode for non-disruptive rollout
- Configuration options
- Integration with policies

**`cost-guard.mdx`**:
- Vercel billing monitoring
- Alert thresholds and projections
- Rule examples for cost spike detection
- Budget enforcement via policies

**`deploy-safety.mdx`**:
- Deployment status monitoring
- Automatic rollback rules
- Webhook-triggered deploy checks

**`policies.mdx`**:
- What policies are vs. rules
- Policy templates (from `policy-templates.ts`): require test files, limit PR size, require approval, require labels, large PR architecture label, Vercel budget guard
- Creating custom policies
- Policy evaluation and enforcement
- Circuit breaker behavior
- Override/exemption workflow

**`simulation-mode.mdx`**:
- Shadow mode concept
- How confidence scoring works
- Promoting rules from shadow to live
- Reviewing shadow execution logs

**`webhooks.mdx`** (expand from page.tsx section 4):
- Webhook URL format: `POST https://api.tinyops.cc/api/webhooks/:ruleId/:secret`
- Payload structure and trigger data binding
- Idempotency via X-Delivery-Id header
- Security: secret management, rotation
- HMAC verification
- Delivery logs and retry behavior
- Example: connecting to any external service

**`dashboard-analytics.mdx`**:
- Dashboard overview
- Execution history and filtering
- Analytics charts and metrics
- Activity feed

**`schedules.mdx`**:
- Cron expression syntax
- Common schedule patterns (daily, weekly, hourly)
- Schedule rule examples
- Timezone handling

**`approvals.mdx`**:
- Approval workflow for policy overrides
- Requesting and granting approvals
- Approval audit trail

**`audit-log.mdx`**:
- What gets logged
- Filtering and searching audit events
- Export capabilities

#### 3. API Reference
**Directory**: `apps/docs/src/content/api/`

`_meta.ts`:
```typescript
export default {
  authentication: 'Authentication',
  rules: 'Rules API',
  policies: 'Policies API',
  executions: 'Executions API',
  integrations: 'Integrations API',
  'webhooks-api': 'Webhooks API',
  'rate-limits': 'Rate Limits',
}
```

**`authentication.mdx`**:
- Auth methods (session-based via NextAuth)
- API token usage (if applicable)
- Required headers

**`rules.mdx`** (from rules.controller.ts):
- POST /api/rules — Create rule
- GET /api/rules — List rules
- GET /api/rules/:id — Get rule
- PUT /api/rules/:id — Update rule
- DELETE /api/rules/:id — Delete rule
- POST /api/rules/:id/toggle — Enable/disable
- POST /api/rules/:id/state — Change mode
- POST /api/rules/:id/test — Test run
- Use `<ApiEndpoint>` component for each endpoint

**`policies.mdx`** (from policies.controller.ts):
- Similar endpoint documentation for all policy CRUD + lifecycle operations

**`executions.mdx`** (from executions.controller.ts):
- GET /api/executions — List with filters
- GET /api/executions/:id — Details

**`integrations.mdx`** (from integrations.controller.ts):
- Connection management endpoints
- Provider checks and actions endpoints
- GitHub org scan endpoints

**`webhooks-api.mdx`** (from webhook.controller.ts):
- POST /api/webhooks/rules/:ruleId — Receive webhook
- Headers: X-Webhook-Secret, X-Delivery-Id
- Request/response examples

**`rate-limits.mdx`**:
- Per-plan rate limits
- Headers returned (X-RateLimit-Limit, X-RateLimit-Remaining)
- 429 response handling

### Success Criteria:

#### Automated Verification:
- [ ] All 25+ MDX files parse and build without errors
- [ ] No TypeScript errors in custom component usage
- [ ] Internal links between pages resolve correctly

#### Manual Verification:
- [ ] Each integration page has setup steps, checks/actions tables, and YAML examples
- [ ] Feature pages explain the concept and show practical usage
- [ ] API reference pages use the ApiEndpoint component consistently
- [ ] Sidebar navigation is properly nested and collapsible
- [ ] Search indexes all new content and returns relevant results

---

## Phase 6: Landing Page & Navigation Polish

### Overview
Create a polished docs landing page (the `/` index) that matches the Mintlify aesthetic, and add top-level navigation elements (Documentation / API Reference tabs, quick links).

### Implementation:

#### 1. Docs landing page
**File**: `apps/docs/src/content/index.mdx`

Recreate the Mintlify pattern from the reference screenshot:
- Hero section: "Introduction" heading with one-line description
- "What You Can Build" section with `<Cards>` grid showing the main capabilities:
  - PR Health & Quality
  - Cost Monitoring
  - Deployment Safety
  - Policy Enforcement
  - Webhook Automation
  - Scheduled Rules
- Quick links section: Quickstart, Connect Integration, YAML Reference, API Docs
- Each card links to its feature/guide page

#### 2. Top navigation tabs
**No changes needed** — the root `_meta.ts` was configured in Phase 1 with the final navbar layout including `type: 'page'` on `api` and the external `dashboard` link. This matches the Mintlify/Blaze pattern from the reference screenshot.

#### 3. Navbar extras
Update `<Navbar>` props in layout.tsx to include:
- `projectLink` — GitHub icon link (already configured)
- Custom `children` for a "Dashboard" CTA button (top-right, matching Blaze reference "Get API Key" button)

```tsx
<Navbar
  logo={<Logo size="sm" />}
  projectLink="https://github.com/Okekejr/tinyops"
>
  <a
    href="https://app.tinyops.cc"
    target="_blank"
    className="px-3 py-1.5 text-xs font-medium rounded-lg bg-accent text-gray-900 hover:bg-accent-hover transition-colors"
  >
    Dashboard
  </a>
</Navbar>
```

#### 4. 404 page
**File**: `apps/docs/src/app/not-found.tsx`
- Custom 404 with TinyOps branding
- Search suggestion
- Link back to docs home

#### 5. Favicon and meta
- Create `apps/docs/public/` directory
- Generate a favicon from the LogoMark (hex-bolt icon) as a 32x32 `.ico` file — there is no existing favicon in the web app's `public/` directory to copy
- Add OpenGraph meta for social sharing (title, description, image) via Next.js metadata export in layout.tsx
- Canonical URLs via `<link rel="canonical">` in the Head component

### Success Criteria:

#### Automated Verification:
- [ ] Build passes with updated navigation config
- [ ] All external links are valid

#### Manual Verification:
- [ ] Landing page shows card grid matching Mintlify aesthetic
- [ ] Top nav shows section tabs
- [ ] "Dashboard" link opens app.tinyops.cc in new tab
- [ ] 404 page renders with branding
- [ ] Social share preview shows correct meta

---

## Phase 7: Vercel Deployment & Domain Setup

### Overview
Deploy `apps/docs` as a separate Vercel project at `docs.tinyops.cc`.

### Implementation:

#### 1. Vercel project configuration
**File**: `apps/docs/vercel.json`

Since Vercel uses a custom `buildCommand` via Turbo, the npm `postbuild` lifecycle may not run automatically. Chain the Pagefind indexing explicitly:

```json
{
  "buildCommand": "cd ../.. && pnpm turbo build --filter=@tinyops/docs && cd apps/docs && pnpm exec pagefind --site .next/server/app --output-path public/_pagefind",
  "installCommand": "cd ../.. && pnpm install",
  "framework": "nextjs"
}
```

This ensures Pagefind runs after the Next.js build regardless of how Vercel invokes the build pipeline.

#### 2. Turbo pipeline update
**File**: `turbo.json` (update)

No changes needed — the existing `build` task configuration (`outputs: ["dist/**", ".next/**"]`) already covers Next.js builds. The `--filter=@tinyops/docs` flag in vercel.json handles scoping.

#### 3. Vercel project setup (manual steps)
1. Go to Vercel dashboard
2. "Add New Project" > Import from monorepo
3. Set root directory to `apps/docs`
4. Framework: Next.js
5. Build command and install command will be picked up from vercel.json
6. Deploy

#### 4. Domain configuration
1. In Vercel project settings > Domains > Add `docs.tinyops.cc`
2. In GoDaddy DNS (where tinyops.cc is registered):
   - Add CNAME record: `docs` → `cname.vercel-dns.com`
3. Wait for DNS propagation and SSL certificate provisioning (automatic via Vercel)

#### 5. Environment variables
No environment variables needed for docs — it's a static site with no API calls or auth.

### Tests (write alongside implementation — TDD):

> Use the `manage-tests` skill (planning mode) to generate link-checking tests.

#### Build Verification:
- Test: Run `pnpm --filter @tinyops/docs build` in CI
- Verify: exit code 0, `.next` directory created

### Success Criteria:

#### Automated Verification:
- [ ] `pnpm turbo build --filter=@tinyops/docs` succeeds
- [ ] Vercel deployment completes without errors
- [ ] `docs.tinyops.cc` resolves and serves the docs site

#### Manual Verification:
- [ ] HTTPS certificate is valid for docs.tinyops.cc
- [ ] All pages load correctly on production URL
- [ ] Search works on production
- [ ] No mixed content warnings in browser console
- [ ] Lighthouse performance score > 90

---

## Phase 8: Link Everything & Remove Old Docs Page

### Overview
Update all references to `/docs` across the main web app to point to `docs.tinyops.cc`, and remove the old hardcoded docs page.

### Implementation:

#### 1. Update marketing page navigation
**File**: `apps/web/src/app/(marketing)/page.tsx`

Update `navLinks` array (lines 403-408):
```typescript
// Before:
{ href: '/docs', label: 'Docs' },
// After:
{ href: 'https://docs.tinyops.cc', label: 'Docs', external: true },
```

Update footer link (line 351):
```typescript
// Before:
{ href: '/docs', label: 'Documentation' },
// After:
{ href: 'https://docs.tinyops.cc', label: 'Documentation' },
```

#### 2. Update dashboard help links
Search for any `/docs` references in the dashboard and update to `https://docs.tinyops.cc` with appropriate deep links:
- Rule builder help → `https://docs.tinyops.cc/rule-reference/yaml-syntax`
- Integration setup help → `https://docs.tinyops.cc/integrations/{provider}`
- Policy help → `https://docs.tinyops.cc/features/policies`

#### 3. Add docs link to dashboard sidebar
**File**: `apps/web/src/components/dashboard/sidebar.tsx`

Add a "Docs" link in the sidebar footer or help section, linking to `https://docs.tinyops.cc`.

#### 4. Replace old docs page with redirect
**File**: `apps/web/src/app/(marketing)/docs/page.tsx`

Replace the entire component with a redirect:
```tsx
import { redirect } from 'next/navigation'

export default function DocsPage() {
  redirect('https://docs.tinyops.cc')
}
```

This preserves the `/docs` route for anyone with bookmarks while sending them to the new site.

#### 5. Update next.config.js redirects (belt and suspenders)
**File**: `apps/web/next.config.js`

Add redirect configuration:
```javascript
async redirects() {
  return [
    {
      source: '/docs',
      destination: 'https://docs.tinyops.cc',
      permanent: true,
    },
    {
      source: '/docs/:path*',
      destination: 'https://docs.tinyops.cc/:path*',
      permanent: true,
    },
  ]
}
```

### Success Criteria:

#### Automated Verification:
- [ ] Web app builds with updated links
- [ ] No broken internal links in web app
- [ ] Redirect from `/docs` returns 308 to `docs.tinyops.cc`

#### Manual Verification:
- [ ] Marketing page "Docs" nav link opens docs.tinyops.cc
- [ ] Footer "Documentation" link opens docs.tinyops.cc
- [ ] Dashboard sidebar has docs link
- [ ] Old bookmark to `tinyops.cc/docs` redirects to docs.tinyops.cc
- [ ] Deep links (e.g., `/docs/integrations`) redirect to correct docs page

---

## Testing Strategy

Tests are integrated into each phase above. The primary verification for a docs site is:

1. **Build verification**: `pnpm --filter @tinyops/docs build` must pass (tested in CI)
2. **Content validation**: All MDX files must parse without errors (caught by build)
3. **Link checking**: Internal links between pages must resolve (can be tested with a link checker script post-build)
4. **Visual regression**: Manual comparison against Mintlify reference screenshot for theme accuracy

A lightweight link-checking script can be added:
```bash
# Check for broken internal links in built output
find apps/docs/.next/server -name "*.html" -exec grep -l 'href="/[^"]*"' {} \; | xargs -I {} node -e "
  const html = require('fs').readFileSync('{}', 'utf8');
  const links = html.match(/href=\"\/[^\"]*\"/g) || [];
  links.forEach(l => console.log('{}:', l));
"
```

## Performance Considerations

- **Static generation**: All pages are statically generated at build time — no SSR, no API calls
- **Shiki at build time**: Syntax highlighting runs during build, not at runtime — zero JS cost for code blocks
- **Pagefind search**: Rust-built static search index. Generated at build time via `postbuild` script. Client-side bundle is minimal (~10KB). Indexes all HTML output automatically.
- **Image optimization**: Use Nextra's built-in next/image support for any screenshots or diagrams
- **Build pipeline**: `next build --webpack` → `pagefind --site .next/server/app --output-path public/_pagefind` (two-step, automated via `postbuild` script)
- **Target**: Lighthouse performance score > 90 on all pages

## Migration Notes

- The old `apps/web/src/app/(marketing)/docs/page.tsx` is NOT deleted — it's converted to a redirect. This prevents 404s for existing bookmarks/links.
- All content is expanded from the existing page.tsx, not rewritten from scratch. The current text is accurate and serves as the baseline.
- The `docs/` directory at repo root (containing `deployment-guide.md`, `projects/`, etc.) is NOT affected. It remains an internal documentation directory separate from the public docs site at `apps/docs/`.
- No database changes, no API changes, no auth changes. This is a pure frontend/content addition.

## References

- Original issue: GitHub issue #109
- Visual target: `docs/inspiration/documentation-sites/mintlify-blaze-docs-reference.png`
- Current docs page: `apps/web/src/app/(marketing)/docs/page.tsx`
- Design tokens: `apps/web/src/app/globals.css` (lines 15-148)
- Tailwind config: `apps/web/tailwind.config.ts`
- Logo component: `apps/web/src/components/brand/logo.tsx`
- Rule templates: `apps/web/src/lib/rule-templates.ts`
- Policy templates: `packages/shared/src/constants/policy-templates.ts`
- Template variables: `apps/web/src/lib/template-variables.ts`
- Vercel deployment config: `apps/web/vercel.json`
- Nextra 4 docs: https://nextra.site
- Nextra 4.6.1 (latest stable, peer deps: next>=14, react>=18)
- Pagefind search: https://pagefind.app
- Mintlify reference (Blaze): `docs/inspiration/documentation-sites/mintlify-blaze-docs-reference.png`
