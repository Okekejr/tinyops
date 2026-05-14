## AI Context Summary

- **Purpose**: Fix ReDoS vulnerability in glob pattern matching and add safe pattern input UX with validation
- **Use When**: Implementing the glob security fix, pattern validation, or migration audit for issue #361
- **Key Components**: condition.service.ts, rule-schema.ts, rule-validator.service.ts, policy-schema.ts, condition-editor.tsx, clause-builder.tsx
- **Critical Dependencies**: picomatch@^4 (new dependency), existing rules using `matches` operator, existing `Input` component
- **Common Patterns**: Zod validation with operator-specific refinements, composing existing UI primitives, design token system
- **Related Files**: docs/context/quality-rules.md, apps/api/src/modules/engine/condition.service.test.ts, packages/shared/src/constants/policy-templates.ts

# ReDoS Glob Pattern Fix — Implementation Plan

## Skills To Be Used

- **manage-tests**: Use when implementing test files in Phases 1 and 4

## Overview

The `globMatch` function in `condition.service.ts:135-145` naively converts `*` to `.*`, enabling catastrophic regex backtracking from user-supplied patterns. Any user who can create rules can freeze the evaluation worker. This plan fixes the vulnerability with picomatch (using `matchBase: true` for backward compatibility), adds server and client validation, audits existing patterns for breakage, and improves the pattern input UX.

## Current State Analysis

### Key Discoveries:
- `condition.service.ts:135-145` — vulnerable `globMatch` converts `*` → `.*` without bounding
- `rule-schema.ts:44-50` — conditionSchema accepts any string value with no length limit
- `policy-schema.ts:4-11` — policyConditionSchema is a SEPARATE schema that also accepts glob operators with no length validation
- `rule-validator.service.ts` — validates trigger compatibility and poll intervals, but not pattern safety
- `condition-editor.tsx:336-409` — plain text input for pattern values, no validation
- `clause-builder.tsx:96-107` — validateValue only checks numeric types, not patterns
- `clause-builder.tsx:212` — static hint: "Enter a glob pattern (e.g. *.test.*)" but no enforcement
- `execution-guard.service.ts` — 30s timeout partially mitigates but doesn't prevent thread blocking
- `condition.service.test.ts:52-57` — existing tests for `matches` operator with simple patterns
- `condition.service.test.ts:63-67` — array operator tests use `*.test.*` against paths like `src/app.test.ts`
- `policy-templates.ts:11` — "Require test files" template uses `any_match` with `*.test.*`
- `pr-health-pack.ts:73` — "Missing Tests Alert" uses `none_match` with `*.test.*`
- picomatch v4.0.4 exists as a transitive dependency but is NOT a direct dependency
- The existing `Input` component (`apps/web/src/components/ui/input.tsx`) uses CVA variants, `aria-invalid`, `rightElement` slot, and design tokens (`border-line-subtle`, `text-status-danger`, `shadow-glow-accent`)
- Design tokens: `status-danger`, `status-warning`, `status-success` (with `-muted` and `-subtle` variants)
- Shared package index is at `packages/shared/src/index.ts` with barrel exports

### Critical Semantic Decision: Conditional `matchBase`

picomatch's `matchBase` option: "If set, patterns without slashes will be matched against the basename of the path if it contains slashes." However, `matchBase: true` applies to ALL patterns unconditionally, including those WITH slashes — breaking path-aware patterns like `src/**/*.ts`.

**Solution**: Apply `matchBase` conditionally based on whether the pattern contains a `/`:
- `matchBase: !pattern.includes('/')` — slash-less patterns match against basename, slash patterns match full path

This means:
- `*.test.*` (no slash) → `matchBase: true` → matches against basename `app.test.ts` of `src/app.test.ts` → **MATCHES** ✓
- `src/**/*.ts` (has slash) → `matchBase: false` → matches against full path `src/deep/file.ts` → **MATCHES** ✓
- `*.ts` (no slash) → `matchBase: true` → matches against basename `file.ts` of `src/file.ts` → **MATCHES** ✓
- `src/*.ts` (has slash) → `matchBase: false` → `*` does NOT cross `/` → `src/deep/file.ts` → **DOES NOT MATCH** (correct security hardening)

**This preserves backward compatibility for ALL existing slash-less patterns** (which is what templates and packs use) while enabling proper path-aware globbing for slash-containing patterns. No templates, packs, or user rules need migration.

### picomatch `strictBrackets` option:

picomatch does NOT throw on malformed brackets like `[invalid` by default — it treats them as literals. The `strictBrackets: true` option causes it to throw on imbalanced brackets/braces/parens, enabling syntax validation.

## What We're NOT Doing

- Not adding a regex operator (out of scope, different attack surface)
- Not changing the execution timeout (30s is appropriate for other operations)
- Not adding a pattern test endpoint against real repo data (future enhancement — inline preview with sample paths is the MVP)
- Not modifying how `none_match` or `any_match` work structurally (they delegate to globMatch)
- Not migrating existing patterns (matchBase preserves compatibility)

## Implementation Approach

Four phases, all shipping together:
1. **Backend security fix** — replace globMatch with picomatch + server-side validation
2. **Migration audit** — script to verify no patterns change behavior under picomatch + matchBase
3. **Frontend validation & UX** — PatternInput composing existing Input component with design tokens
4. **Tests** — comprehensive coverage for new behavior, edge cases, and ReDoS resistance

---

## Phase 1: Backend Security Fix

### Overview
Replace the naive regex glob with picomatch library (using `matchBase: true` and `strictBrackets: true`), add pattern validation at the schema and service layers for both rules AND policies, enforce that glob operators require a value.

### Implementation:

#### 1. Install picomatch
**Action**: Add picomatch as a dependency to the shared package (API imports from shared)

```bash
cd packages/shared && pnpm add picomatch@^4 && pnpm add -D @types/picomatch
```

Also add picomatch to the web app for the client-side `glob-utils.ts` (which imports picomatch directly for tree-shaking):
```bash
cd apps/web && pnpm add picomatch@^4 && pnpm add -D @types/picomatch
```

Note: picomatch v4.0.4 ships as CJS (`main: "index.js"`). The project uses CJS (`"module": "commonjs"` in tsconfig) with `esModuleInterop: true`. `import picomatch from 'picomatch'` works correctly. Next.js webpack handles CJS-to-ESM interop for client bundles. The API package imports from `@tinyops/shared` which re-exports the shared utilities (no direct picomatch dependency needed in apps/api).

#### 2. Create shared glob constants and utilities
**File**: `packages/shared/src/constants/glob.ts` (new)
**Purpose**: Single source of truth for glob constants and utilities

```typescript
import picomatch from 'picomatch';

export const GLOB_PATTERN_MAX_LENGTH = 200;
export const GLOB_OPERATORS = ['matches', 'any_match', 'none_match'] as const;
export type GlobOperator = (typeof GLOB_OPERATORS)[number];

export function isGlobOperator(operator: string): boolean {
  return (GLOB_OPERATORS as readonly string[]).includes(operator);
}

export function normalizeGlobPattern(pattern: string): string {
  return pattern.replace(/\*{2,}/g, '**');
}

export function createGlobMatcher(pattern: string): (value: string) => boolean {
  if (!pattern) return () => false;
  const normalized = normalizeGlobPattern(pattern);
  // matchBase: patterns WITHOUT slashes match against basename (preserves backward compat
  // for patterns like *.test.* matching src/app.test.ts). Patterns WITH slashes match
  // against the full path (so src/**/*.ts works as expected).
  return picomatch(normalized, { dot: true, matchBase: !normalized.includes('/') });
}

export function validateGlobSyntax(pattern: string): { valid: boolean; error?: string } {
  if (!pattern) return { valid: false, error: 'Pattern cannot be empty' };
  try {
    picomatch(normalizeGlobPattern(pattern), { strictBrackets: true });
    return { valid: true };
  } catch (err) {
    const raw = err instanceof Error ? err.message : '';
    // Map picomatch internals to user-friendly messages
    const friendly = raw.includes(']')
      ? 'Unmatched bracket — every [ needs a closing ]'
      : raw.includes('}')
        ? 'Unmatched brace — every { needs a closing }'
        : raw.includes(')')
          ? 'Unmatched parenthesis — every ( needs a closing )'
          : 'Invalid pattern syntax';
    return { valid: false, error: friendly };
  }
}
```

#### 3. Add export to shared package index
**File**: `packages/shared/src/index.ts`
**Changes**: Add the new constants export

```typescript
export * from './constants/glob';
```

#### 4. Replace globMatch in condition.service.ts
**File**: `apps/api/src/modules/engine/condition.service.ts`
**Changes**: Replace the entire `globMatch` function (lines 135-145) with picomatch using `createGlobMatcher`

```typescript
import { createGlobMatcher } from '@tinyops/shared';

function globMatch(value: string, pattern: string): boolean {
  const isMatch = createGlobMatcher(pattern);
  return isMatch(value);
}
```

Key behaviors:
- `picomatch` is safe by design — no catastrophic backtracking
- `{ dot: true }` ensures patterns like `*.test.*` match dotfiles
- `matchBase: !normalized.includes('/')` — patterns without slashes match against basename (backward compat), patterns with slashes match full path (security hardening)
- Empty patterns short-circuit to `() => false` (prevents picomatch TypeError)
- Consecutive wildcards (`*****`) normalized to `**` via `normalizeGlobPattern`
- `*` matches everything except `/` when pattern has slashes; matches basename when pattern has no slashes

**Performance optimization for array operators**: The `compare()` method calls `globMatch()` inside `every()`/`some()` loops for `none_match`/`any_match`. Each call recompiles the pattern. Optimize by caching the matcher:

```typescript
case 'none_match': {
  const isMatch = createGlobMatcher(String(expected));
  return this.asArray(actual).every((item) => !isMatch(String(item)));
}
case 'any_match': {
  const isMatch = createGlobMatcher(String(expected));
  return this.asArray(actual).some((item) => isMatch(String(item)));
}
```

This compiles the pattern once per evaluation instead of N times per array item.

#### 5. Add pattern validation to rule-schema.ts
**File**: `packages/shared/src/validation/rule-schema.ts`
**Changes**: Add a refinement to conditionSchema that validates pattern length AND requires a value for glob operators

```typescript
import { GLOB_PATTERN_MAX_LENGTH, GLOB_OPERATORS } from '../constants/glob';

export const conditionSchema = z.object({
  provider: z.string().min(1),
  check: z.string().min(1),
  operator: operatorEnum,
  value: z.union([z.string(), z.number(), z.boolean()]).optional(),
  repo: z.string().min(1).optional(),
}).refine(
  (data) => {
    if (!GLOB_OPERATORS.includes(data.operator as (typeof GLOB_OPERATORS)[number])) {
      return true;
    }
    // Glob operators REQUIRE a string value
    if (typeof data.value !== 'string') {
      return false;
    }
    return data.value.length <= GLOB_PATTERN_MAX_LENGTH;
  },
  {
    message: `Glob patterns require a value and must be ${GLOB_PATTERN_MAX_LENGTH} characters or fewer. Use multiple rules with shorter patterns for complex matching.`,
    path: ['value'],
  },
);
```

#### 6. Add same validation to policy-schema.ts
**File**: `packages/shared/src/validation/policy-schema.ts`
**Changes**: Add the same refinement to `policyConditionSchema`

```typescript
import { GLOB_PATTERN_MAX_LENGTH, GLOB_OPERATORS } from '../constants/glob';

export const policyConditionSchema = z.object({
  provider: z.string().min(1),
  check: z.string().min(1),
  operator: operatorEnum,
  value: z.union([z.string(), z.number(), z.boolean()]).optional(),
  repo: z.string().min(1).optional(),
  channel: z.string().min(1).optional(),
}).refine(
  (data) => {
    if (!GLOB_OPERATORS.includes(data.operator as (typeof GLOB_OPERATORS)[number])) {
      return true;
    }
    if (typeof data.value !== 'string') {
      return false;
    }
    return data.value.length <= GLOB_PATTERN_MAX_LENGTH;
  },
  {
    message: `Glob patterns require a value and must be ${GLOB_PATTERN_MAX_LENGTH} characters or fewer.`,
    path: ['value'],
  },
);
```

#### 7. Add pattern validation to rule-validator.service.ts
**File**: `apps/api/src/modules/rules/rule-validator.service.ts`
**Changes**: Add `validateGlobPattern` method using `validateGlobSyntax` from shared

```typescript
import { GLOB_PATTERN_MAX_LENGTH, isGlobOperator, validateGlobSyntax } from '@tinyops/shared';

// Inside class, add to validate() method:
this.validateGlobPattern(rule);

// New private method:
private validateGlobPattern(rule: RuleInput): void {
  if (!rule.condition) return;
  const { operator, value } = rule.condition;
  if (!isGlobOperator(operator)) return;

  if (typeof value !== 'string' || value.length === 0) {
    throw new AppException({
      code: 'VALIDATION_FAILED',
      message: 'A pattern value is required for matching operators. Enter a glob pattern like *.test.* or src/**/*.ts.',
      status: HttpStatus.BAD_REQUEST,
    });
  }

  if (value.length > GLOB_PATTERN_MAX_LENGTH) {
    throw new AppException({
      code: 'VALIDATION_FAILED',
      message: `Pattern must be ${GLOB_PATTERN_MAX_LENGTH} characters or fewer. Use multiple rules with shorter patterns for complex matching.`,
      status: HttpStatus.BAD_REQUEST,
    });
  }

  const syntax = validateGlobSyntax(value);
  if (!syntax.valid) {
    throw new AppException({
      code: 'VALIDATION_FAILED',
      message: `Invalid glob pattern: ${syntax.error}. Use * for any characters, ? for a single character, ** to match across directories.`,
      status: HttpStatus.BAD_REQUEST,
    });
  }
}
```

### Tests (write alongside implementation — TDD):

#### Unit Tests:
- `condition.service.test.ts`: Add tests for:
  - Basic glob matching with picomatch (`*.test.*` matches `app.test.ts`)
  - matchBase: `*.test.*` matches `src/app.test.ts` (basename matching)
  - `**` crossing path separators (`src/**/*.ts` matches `src/deep/file.ts`)
  - Patterns with slashes match full path (`src/*.ts` does NOT match `src/deep/file.ts`)
  - Consecutive wildcards normalized (`*****a` treated as `**a`)
  - ReDoS resistance: pattern `*****a` completes in < 50ms on non-matching input
  - Question mark matching (`file?.ts` matches `file1.ts`)
  - Dot matching with `{ dot: true }`
  - Empty string pattern returns false
  - Undefined guard: `String(undefined)` → `"undefined"` does not match (caught by validator)

- `rule-validator.service.test.ts`: Add tests for:
  - Rejects patterns over 200 characters
  - Accepts valid patterns at exactly 200 characters
  - Rejects undefined value for glob operators
  - Rejects empty string value for glob operators
  - Rejects syntactically invalid patterns (unmatched brackets with strictBrackets)
  - Skips validation for non-glob operators

- `packages/shared/src/constants/glob.test.ts`: Add tests for:
  - `isGlobOperator` returns true for matches/any_match/none_match
  - `isGlobOperator` returns false for contains/eq/etc.
  - `normalizeGlobPattern` collapses `***` to `**`
  - `normalizeGlobPattern` leaves `**` as `**` (no-op)
  - `normalizeGlobPattern` leaves `*` as `*` (single star unchanged)
  - `createGlobMatcher` with slash-less pattern: basename matching works (`*.test.*` matches `src/app.test.ts`)
  - `createGlobMatcher` with slash pattern: full path matching works (`src/**/*.ts` matches `src/deep/file.ts`)
  - `createGlobMatcher` with slash pattern: `*` stops at `/` (`src/*.ts` does NOT match `src/deep/file.ts`)
  - `createGlobMatcher` with empty string: returns function that always returns false
  - `validateGlobSyntax` returns valid for normal patterns
  - `validateGlobSyntax` returns invalid for unmatched brackets with friendly message
  - `validateGlobSyntax` returns invalid for empty string

#### Integration Tests:
- Rule creation endpoint rejects a 201-char pattern with 400 error
- Rule creation endpoint rejects undefined value for matches operator
- Rule creation endpoint accepts a valid glob pattern
- Policy creation endpoint rejects a 201-char pattern with 400 error

### Success Criteria:

#### Automated Verification:
- [x] `pnpm --filter @tinyops/shared test` passes with new tests
- [x] `pnpm --filter @tinyops/api test` passes with new tests
- [x] Type checking passes: `pnpm --filter @tinyops/api typecheck`
- [x] Type checking passes: `pnpm --filter @tinyops/shared typecheck`
- [x] ReDoS pattern `*****a` test completes in < 50ms
- [x] Existing test `*.test.*` matching `app.test.ts` still passes (matchBase)
- [x] Existing test `*.test.*` matching `src/app.test.ts` in array operators still passes (matchBase)

#### Manual Verification:
- [ ] Create a rule with `matches` operator and `*.test.*` pattern — works
- [ ] Create a rule with 201-char pattern — returns clear 400 error
- [ ] Create a rule with `matches` operator and no value — returns clear 400 error
- [ ] Attempt the malicious pattern `*****a` in eval — completes instantly
- [ ] Create a policy with `any_match` operator and 201-char value — returns clear 400 error

---

## Phase 2: Migration Audit

### Overview
Verify that picomatch with `matchBase: true` produces identical results to the old implementation for all existing patterns. The `matchBase` option should eliminate breaking changes, but we verify this with a script.

### Implementation:

#### 1. Migration audit script
**File**: `scripts/audit-glob-patterns.ts`
**Purpose**: One-time script to verify backward compatibility

```typescript
import { drizzle } from 'drizzle-orm/node-postgres';
import { rules } from '@tinyops/db';
import { sql } from 'drizzle-orm';
import picomatch from 'picomatch';

// Reproduce the OLD behavior for comparison
function oldGlobMatch(value: string, pattern: string): boolean {
  const regex = new RegExp(
    '^' +
      pattern
        .replace(/[.+^${}()|[\]\\]/g, '\\$&')
        .replace(/\*/g, '.*')
        .replace(/\?/g, '.') +
      '$',
  );
  return regex.test(value);
}

// NEW behavior with conditional matchBase
function newGlobMatch(value: string, pattern: string): boolean {
  if (!pattern) return false;
  const normalized = pattern.replace(/\*{2,}/g, '**');
  const isMatch = picomatch(normalized, { dot: true, matchBase: !normalized.includes('/') });
  return isMatch(value);
}

// Test cases that reveal semantic differences — include paths that
// the GitHub provider actually returns (full relative paths from repo root)
const testValues = [
  'src/deep/nested/file.ts',
  'src/file.ts',
  'src/.hidden/file.ts',
  'package.json',
  'src/components/Button.test.tsx',
  'apps/api/src/main.ts',
  'config.yaml',
  'app.test.ts',
  'README.md',
  '.env.local',
  'src/utils/helpers.test.ts',
  'tests/integration/auth.spec.ts',
];

async function audit() {
  const db = drizzle(process.env.DATABASE_URL!);

  // Find all rules with glob operators (with null safety)
  const matchingRules = await db
    .select({
      id: rules.id,
      orgId: rules.orgId,
      name: rules.name,
      conditionConfig: rules.conditionConfig,
    })
    .from(rules)
    .where(
      sql`condition_config IS NOT NULL AND condition_config->>'operator' IN ('matches', 'any_match', 'none_match')`
    )
    .limit(1000);

  const breakingChanges: Array<{
    ruleId: string;
    orgId: string;
    ruleName: string;
    pattern: string;
    differences: string[];
  }> = [];

  for (const rule of matchingRules) {
    const config = rule.conditionConfig as { value?: unknown } | null;
    if (!config || typeof config.value !== 'string') continue;
    const pattern = config.value;

    const differences: string[] = [];
    for (const testValue of testValues) {
      const oldResult = oldGlobMatch(testValue, pattern);
      const newResult = newGlobMatch(testValue, pattern);
      if (oldResult !== newResult) {
        differences.push(
          `"${testValue}": old=${oldResult}, new=${newResult}`
        );
      }
    }

    if (differences.length > 0) {
      breakingChanges.push({
        ruleId: rule.id,
        orgId: rule.orgId!,
        ruleName: rule.name,
        pattern,
        differences,
      });
    }
  }

  console.log(`\nAudit Results:`);
  console.log(`Total rules with glob operators: ${matchingRules.length}`);
  console.log(`Rules with behavioral changes: ${breakingChanges.length}`);

  if (breakingChanges.length > 0) {
    console.log(`\nBreaking Changes:`);
    for (const change of breakingChanges) {
      console.log(`  Rule: ${change.ruleName} (${change.ruleId})`);
      console.log(`  Org: ${change.orgId}`);
      console.log(`  Pattern: ${change.pattern}`);
      console.log(`  Differences:`);
      for (const diff of change.differences) {
        console.log(`    - ${diff}`);
      }
    }
  } else {
    console.log(`\n✓ No behavioral changes detected. Safe to deploy.`);
  }

  process.exit(breakingChanges.length > 0 ? 1 : 0);
}

audit().catch((err) => {
  console.error('Audit failed:', err);
  process.exit(2);
});
```

#### 2. Expected outcome with conditional matchBase

With conditional `matchBase`, the semantic difference is eliminated for slash-less patterns:
- Old: `*.test.*` → regex `^.*\.test\..*$` → matches `src/app.test.ts` ✓
- New: `*.test.*` (no slash) → `matchBase: true` → matches against basename `app.test.ts` → ✓

The only patterns that COULD show differences are those that:
1. Contain a `/` AND relied on `*` matching across `/` (e.g., `src/*.ts` matching `src/deep/file.ts`)
2. These are unlikely in practice since users typically write path-aware patterns WITH `**` when they want cross-directory matching
3. This is an intentional security hardening: `*` in path-aware patterns now correctly stops at `/`

#### 3. Decision matrix (should audit find issues)

| Audit Result | Action |
|-------------|--------|
| 0 breaking patterns | Ship immediately, no communication needed |
| 1-5 breaking patterns | Replace `*` with `**` in those specific patterns via DB update, notify org admin |
| 5+ breaking patterns | Investigate whether `matchBase` needs additional configuration |

### Tests (write alongside implementation — TDD):

#### Unit Tests (in `scripts/audit-glob-patterns.test.ts`):
- `oldGlobMatch` vs `newGlobMatch` for the critical pattern `*.test.*`:
  - `app.test.ts` (old: true, new: true — matchBase) ✓
  - `src/app.test.ts` (old: true, new: true — matchBase on basename) ✓
  - `src/deep/file.test.tsx` (old: true, new: true — matchBase on basename) ✓
- Patterns WITH slashes (these use `matchBase: false`):
  - `src/*.ts` matching `src/file.ts` (old: true, new: true — `*` within single dir level)
  - `src/*.ts` matching `src/deep/file.ts` (old: true, new: false — intentional hardening, `*` stops at `/`)
  - `src/**/*.ts` matching `src/deep/file.ts` (old: true, new: true — `**` crosses dirs)
- Empty pattern:
  - `''` matching anything (old: true via `^$` regex, new: false — guard returns false)

### Success Criteria:

#### Automated Verification:
- [ ] Audit script runs without errors: `DATABASE_URL=<prod-url> pnpm tsx scripts/audit-glob-patterns.ts`
- [ ] Script exits with code 0 (no breaking changes found)

#### Manual Verification:
- [ ] Review any edge case patterns the script identifies
- [ ] Verify the `require-tests` template (`*.test.*`) still works against `src/components/Button.test.tsx`

---

## Phase 3: Frontend Validation & UX

### Overview
Improve the pattern input across both the rule builder and policy builder by composing the existing `Input` component, using the project's design token system, adding live validation with accessible feedback, and providing an inline glob syntax reference.

### Implementation:

#### 1. Shared glob utilities for frontend
**File**: `apps/web/src/lib/glob-utils.ts` (new)

```typescript
import picomatch from 'picomatch';
import { GLOB_PATTERN_MAX_LENGTH, normalizeGlobPattern, validateGlobSyntax } from '@tinyops/shared';

export { GLOB_PATTERN_MAX_LENGTH };

export type PatternValidationResult = {
  valid: boolean;
  warning?: string;
  error?: string;
  normalized: string;
};

export function validatePattern(pattern: string): PatternValidationResult {
  const normalized = normalizeGlobPattern(pattern);

  if (pattern.length > GLOB_PATTERN_MAX_LENGTH) {
    return {
      valid: false,
      error: `Pattern must be under ${GLOB_PATTERN_MAX_LENGTH} characters. Try splitting into multiple rules with shorter patterns.`,
      normalized,
    };
  }

  const syntax = validateGlobSyntax(pattern);
  if (!syntax.valid) {
    return {
      valid: false,
      error: syntax.error ?? 'Invalid pattern syntax',
      normalized,
    };
  }

  if (pattern !== normalized) {
    return {
      valid: true,
      warning: `"${pattern}" was simplified to "${normalized}" (extra * characters removed)`,
      normalized,
    };
  }

  return { valid: true, normalized };
}

export function getPatternExamples(pattern: string): string[] {
  if (!pattern.trim()) return [];
  try {
    const normalized = normalizeGlobPattern(pattern);
    const isMatch = picomatch(normalized, { dot: true, matchBase: !normalized.includes('/') });
    // Broad candidate set covering multiple languages/ecosystems
    const candidates = [
      'src/index.ts',
      'src/utils/helpers.ts',
      'src/components/Button.test.tsx',
      'package.json',
      'README.md',
      '.env.local',
      'apps/api/src/main.ts',
      'tests/unit/auth.test.ts',
      'dist/bundle.js',
      'docs/guide.md',
      'main.py',
      'services/auth/middleware.go',
      'infra/deploy.tf',
      'styles/globals.css',
      'Dockerfile',
      'chart.yaml',
      'android/app/build.gradle',
    ];
    return candidates.filter(isMatch).slice(0, 3);
  } catch {
    return [];
  }
}
```

#### 2. Pattern input component (composing existing Input)
**File**: `apps/web/src/components/ui/pattern-input.tsx` (new)

```typescript
'use client';

import { useState, useCallback, useRef, useEffect, useId } from 'react';
import { HelpCircle } from 'lucide-react';
import { AnimatePresence, motion } from 'framer-motion';
import { Input } from '@/components/ui/input';
import { validatePattern, getPatternExamples, GLOB_PATTERN_MAX_LENGTH } from '@/lib/glob-utils';
import type { PatternValidationResult } from '@/lib/glob-utils';

interface PatternInputProps {
  value: string;
  onChange: (value: string) => void;
  onBlur?: () => void;
  placeholder?: string;
}

export function PatternInput({ value, onChange, onBlur, placeholder }: PatternInputProps) {
  const [validation, setValidation] = useState<PatternValidationResult | null>(null);
  const [examples, setExamples] = useState<string[]>([]);
  const [showReference, setShowReference] = useState(false);
  const debounceRef = useRef<ReturnType<typeof setTimeout>>();
  const warningId = useId();

  const validate = useCallback((pattern: string) => {
    if (!pattern.trim()) {
      setValidation(null);
      setExamples([]);
      return;
    }
    const result = validatePattern(pattern);
    setValidation(result);
    if (result.valid) {
      setExamples(getPatternExamples(pattern));
    } else {
      setExamples([]);
    }
  }, []);

  useEffect(() => {
    if (debounceRef.current) clearTimeout(debounceRef.current);
    debounceRef.current = setTimeout(() => validate(value), 300);
    return () => {
      if (debounceRef.current) clearTimeout(debounceRef.current);
    };
  }, [value, validate]);

  const charCount = value.length;
  const showCounter = charCount > 150;

  return (
    <>
      <Input
        className="font-mono pr-14"
        value={value}
        onChange={(e) => onChange(e.target.value)}
        onBlur={onBlur}
        placeholder={placeholder ?? '*.test.*'}
        error={validation?.error}
        rightElement={
          <div className="flex items-center gap-1.5">
            {showCounter && (
              <span className={`text-caption tabular-nums ${
                charCount > GLOB_PATTERN_MAX_LENGTH ? 'text-status-danger' : 'text-text-tertiary'
              }`}>
                {charCount}
              </span>
            )}
            <button
              type="button"
              onClick={() => setShowReference(!showReference)}
              className={`transition-colors ${
                showReference ? 'text-text-secondary' : 'text-text-tertiary hover:text-text-secondary'
              }`}
              aria-label="Pattern syntax reference"
              aria-expanded={showReference}
            >
              <HelpCircle className="h-3.5 w-3.5" />
            </button>
          </div>
        }
      />

      {/* Warning message (not an error — uses separate feedback below Input) */}
      <AnimatePresence>
        {validation?.warning && (
          <motion.p
            id={warningId}
            initial={{ opacity: 0, height: 0 }}
            animate={{ opacity: 1, height: 'auto' }}
            exit={{ opacity: 0, height: 0 }}
            className="text-caption text-status-warning"
            role="status"
          >
            {validation.warning}
          </motion.p>
        )}
      </AnimatePresence>

      {/* Match preview — only show positive matches, suppress "no matches" */}
      <AnimatePresence>
        {examples.length > 0 && (
          <motion.div
            initial={{ opacity: 0, height: 0 }}
            animate={{ opacity: 1, height: 'auto' }}
            exit={{ opacity: 0, height: 0 }}
            className="text-caption text-text-tertiary"
            aria-live="polite"
          >
            <span>Example matches: </span>
            {examples.map((ex) => (
              <code key={ex} className="font-mono bg-bg-raised rounded px-1 mr-1">{ex}</code>
            ))}
          </motion.div>
        )}
      </AnimatePresence>

      {/* Glob reference panel */}
      <AnimatePresence>
        {showReference && (
          <motion.div
            initial={{ opacity: 0, height: 0 }}
            animate={{ opacity: 1, height: 'auto' }}
            exit={{ opacity: 0, height: 0 }}
            className="text-caption text-text-tertiary bg-bg-raised rounded p-3 space-y-1.5"
            role="region"
            aria-label="Pattern syntax reference"
          >
            <p><code className="font-mono text-text-secondary">*</code> — any characters in a filename</p>
            <p><code className="font-mono text-text-secondary">**</code> — any characters across directories</p>
            <p><code className="font-mono text-text-secondary">?</code> — exactly one character</p>
            <p><code className="font-mono text-text-secondary">{'[abc]'}</code> — one of a, b, or c</p>
            <p className="pt-1.5 border-t border-line-subtle">
              Patterns without <code className="font-mono">/</code> match the filename part of any path.
              Use <code className="font-mono">**/*.test.*</code> to match test files in any nested directory.
            </p>
          </motion.div>
        )}
      </AnimatePresence>
    </>
  );
}
```

Design decisions addressing review findings:
- **Composes existing `Input` component** — inherits CVA variants, `aria-invalid`, focus glow, line-subtle border
- **Uses React fragment `<>`** — avoids double wrapper nesting (Input already has its own `flex flex-col gap-1.5` wrapper). Because fragment children scatter in grid/flex parents, integration points wrap PatternInput in a containing div (`col-span-full` in condition-editor's grid, `w-full` block outside clause-builder's flex).
- **Uses project design tokens** — `text-status-danger`, `text-status-warning`, `text-text-tertiary`, `bg-bg-raised`, `border-line-subtle`
- **No green border on valid state** — follows "quiet success" pattern (default state = valid)
- **No external `aria-describedby`** — avoids conflicting with Input's internal aria binding. Warning uses `role="status"` which is implicitly `aria-live="polite"`.
- **Dynamic `useId()` for warning** — supports multiple PatternInput instances in the same form (clause-builder renders N conditions)
- **Suppresses "No matches in sample paths"** — only shows positive matches to avoid false negatives for non-JS/TS projects
- **Warning shows the transformation** — "Consecutive wildcards normalized: `***foo` → `**foo`" with the actual values
- **HelpCircle icon** with active state (`text-text-secondary` when expanded) — matches Lucide icon usage elsewhere
- **`pr-14` explicit padding** — accommodates counter + icon without text underlap (counter only shows at 150+ chars)
- **AnimatePresence** — matches existing framer-motion patterns in clause-builder
- **Match preview uses individual `<code>` elements** — wraps gracefully at narrow viewports
- **Character counter** — only appears at 150+, uses `text-status-danger` when over limit, `text-text-tertiary` otherwise
- **Syntax reference** — uses `p-3 space-y-1.5` for comfortable density, includes the critical note about patterns without `/` matching filenames, mentions `**/*.test.*` idiom

#### 3. Integrate into condition-editor.tsx
**File**: `apps/web/src/components/rule-builder/condition-editor.tsx`
**Changes**: Replace the plain text input with PatternInput when operator is a glob operator

The value input lives inside a `grid grid-cols-2 gap-4` container (line 321). PatternInput returns a React fragment, so its children would scatter across grid cells. Fix: when glob operator is active, render PatternInput in a `col-span-full` wrapper so it spans both columns as a single item.

```typescript
import { PatternInput } from '@/components/ui/pattern-input';
import { isGlobOperator } from '@tinyops/shared';

// In the value input section (around line 336-345):
// The conditional must wrap the ENTIRE value input block including the liveValue
// preview that follows (lines 352-409) — that preview is only relevant for
// non-glob operators (numeric comparisons). Glob operators use PatternInput's
// own match preview instead.
{isGlobOperator(condition.operator) ? (
  <div className="col-span-full space-y-2">
    <label className="text-xs font-medium text-content-secondary">Pattern</label>
    <PatternInput
      value={String(condition.value ?? '')}
      onChange={(val) => onChange({ ...condition, value: val })}
    />
  </div>
) : (
  // existing input + liveValue preview unchanged
)}
```

**Why `col-span-full`**: The parent is `grid grid-cols-2 gap-4`. PatternInput's fragment children (Input + AnimatePresence feedback) must be contained in a single grid item to avoid layout breakage. `col-span-full` spans both columns, giving PatternInput full width for its match preview and syntax reference.

#### 4. Integrate into clause-builder.tsx
**File**: `apps/web/src/components/policy-builder/clause-builder.tsx`
**Changes**: Replace pattern hint with PatternInput for glob operators. When a glob operator is selected, move the value input to a new row below the inline flex selects (the PatternInput renders feedback elements that need full width).

The clause row uses `flex flex-wrap sm:flex-nowrap items-center gap-2` (line 144) — this is **Flexbox, not Grid**. `col-span-full` does not work here. Instead, render PatternInput outside the inline flex container in a separate full-width block.

```typescript
import { PatternInput } from '@/components/ui/pattern-input';
import { isGlobOperator } from '@tinyops/shared';

// Inside the clause row's inline flex: hide the value input for glob operators
{!isGlobOperator(clause.operator) && (
  // existing inline input unchanged
)}

// AFTER the closing </div> of the inline flex container (line ~144's div):
// Render PatternInput as a full-width block below the flex row
{isGlobOperator(clause.operator) && (
  <div className="w-full mt-1.5">
    <PatternInput
      value={clause.value ?? ''}
      onChange={(val) => updateCondition(index, 'value', val)}
      onBlur={() => validateValue(index, clause)}
    />
  </div>
)}
```

Remove the static hint line for `matches` operator (line 212) since PatternInput handles this via the reference toggle.

Layout note: The existing clause row uses `flex flex-wrap sm:flex-nowrap` for provider/check/operator/value. For glob operators, the value input renders as a separate block OUTSIDE the flex container (not as a flex child), ensuring PatternInput's fragment children don't interfere with the inline layout. Non-glob operators keep the existing compact inline layout.

#### 5. Success toast for pattern edits on existing rules
**File**: The rule edit page (not condition-editor itself — the parent page handles save)
**Changes**: When editing an existing rule's pattern, show toast on successful save

```typescript
toast.success('Pattern updated. This rule will use the new pattern on its next evaluation.');
```

### Tests (write alongside implementation — TDD):

#### Unit Tests:
- `apps/web/src/lib/glob-utils.test.ts`:
  - `validatePattern` returns valid for normal patterns
  - `validatePattern` returns error for patterns > 200 chars with actionable message
  - `validatePattern` returns warning showing the normalization for consecutive wildcards
  - `validatePattern` returns error for unmatched brackets (strictBrackets)
  - `getPatternExamples` returns matching paths for `*.test.*`
  - `getPatternExamples` returns empty array for invalid patterns
  - `getPatternExamples` returns empty array for empty string

### Success Criteria:

#### Automated Verification:
- [x] `pnpm --filter @tinyops/web typecheck` passes
- [x] `pnpm --filter @tinyops/web build` succeeds (no bundle errors with picomatch ESM)
- [x] Glob utility tests pass

#### Manual Verification:
- [ ] Create rule with `matches` operator — input switches to monospace with HelpCircle icon
- [ ] Type a pattern — match preview appears after 300ms (only when matches exist)
- [ ] Type `*.test.*` — shows example matches as individual code chips
- [ ] Type `*.go` — shows "Example matches: services/auth/middleware.go" (broader candidate set works)
- [ ] Type `**/*.py` — shows "Example matches: main.py"
- [ ] Type a valid pattern that matches nothing in candidates — no message shown (no false negative)
- [ ] Type 151+ characters — counter appears in tertiary color
- [ ] Type 201+ characters — counter turns red, Input shows error state with AlertCircle
- [ ] Type `***foo` — amber warning: '"***foo" was simplified to "**foo" (extra * characters removed)'
- [ ] Type `[invalid` — error: "Unmatched bracket — every [ needs a closing ]"
- [ ] Click HelpCircle — icon turns `text-text-secondary`, reference panel expands with animation
- [ ] Reference includes note about patterns without `/` matching filenames
- [ ] Tab through the component — proper focus order, aria-expanded on toggle
- [ ] Screen reader: warning announced via `role="status"` without requiring focus change
- [ ] Multiple PatternInputs in same form (clause-builder) — no ID conflicts
- [ ] In clause-builder: glob operator selection renders PatternInput in separate block below the flex row (not inside it)
- [ ] Edit existing rule pattern and save — toast confirms update

---

## Phase 4: Comprehensive Test Suite

### Overview
Ensure the fix is bulletproof with ReDoS resistance tests, backward compatibility verification, semantic correctness tests, and comprehensive edge case coverage.

### Implementation:

#### 1. Expand condition.service.test.ts
**File**: `apps/api/src/modules/engine/condition.service.test.ts`
**Changes**: Add new test sections. Update existing array operator tests to verify backward compat.

```typescript
describe('glob pattern security (ReDoS resistance)', () => {
  it('malicious pattern *****a completes in < 50ms', () => {
    const start = Date.now();
    const result = service.evaluate(cond('matches', '*****a'), { value: 'bbbbbbbbbbbbbbbbbbbbbbbbbbbb' });
    const elapsed = Date.now() - start;
    expect(elapsed).toBeLessThan(50);
    expect(result.passed).toBe(false);
  });

  it('long non-matching input with complex pattern completes fast', () => {
    const start = Date.now();
    const longInput = 'a'.repeat(1000);
    const result = service.evaluate(cond('matches', '*b*c*d*e*f'), { value: longInput });
    const elapsed = Date.now() - start;
    expect(elapsed).toBeLessThan(50);
    expect(result.passed).toBe(false);
  });

  it('max-length pattern (200 chars) completes fast', () => {
    const pattern = '*' + 'a'.repeat(198) + '*';
    const start = Date.now();
    service.evaluate(cond('matches', pattern), { value: 'test' });
    const elapsed = Date.now() - start;
    expect(elapsed).toBeLessThan(50);
  });
});

describe('picomatch glob semantics with matchBase', () => {
  it('pattern without slash matches against basename (backward compat)', () => {
    // This is THE critical test — *.test.* must still match paths like src/app.test.ts
    expect(service.evaluate(cond('matches', '*.test.*'), { value: 'src/app.test.ts' }).passed).toBe(true);
  });

  it('pattern without slash matches flat filenames', () => {
    expect(service.evaluate(cond('matches', '*.test.*'), { value: 'app.test.ts' }).passed).toBe(true);
  });

  it('pattern with slash: ** matches full path across directories', () => {
    expect(service.evaluate(cond('matches', 'src/**/*.ts'), { value: 'src/deep/file.ts' }).passed).toBe(true);
  });

  it('pattern with slash: * does not cross / (security hardening)', () => {
    expect(service.evaluate(cond('matches', 'src/*.ts'), { value: 'src/deep/file.ts' }).passed).toBe(false);
  });

  it('pattern with slash: * matches within single directory level', () => {
    expect(service.evaluate(cond('matches', 'src/*.ts'), { value: 'src/file.ts' }).passed).toBe(true);
  });

  it('pattern with slash: ** matches deeply nested paths', () => {
    expect(service.evaluate(cond('matches', 'src/**/*.ts'), { value: 'src/deep/nested/file.ts' }).passed).toBe(true);
  });

  it('? matches single character', () => {
    expect(service.evaluate(cond('matches', 'file?.ts'), { value: 'file1.ts' }).passed).toBe(true);
    expect(service.evaluate(cond('matches', 'file?.ts'), { value: 'file12.ts' }).passed).toBe(false);
  });

  it('matches dotfiles', () => {
    expect(service.evaluate(cond('matches', '.*'), { value: '.env' }).passed).toBe(true);
  });

  it('consecutive wildcards are normalized', () => {
    expect(service.evaluate(cond('matches', '*****a'), { value: 'ba' }).passed).toBe(true);
    expect(service.evaluate(cond('matches', '*****a'), { value: 'b' }).passed).toBe(false);
  });

  it('bracket expressions work', () => {
    expect(service.evaluate(cond('matches', '[abc].ts'), { value: 'a.ts' }).passed).toBe(true);
    expect(service.evaluate(cond('matches', '[abc].ts'), { value: 'd.ts' }).passed).toBe(false);
  });

  it('empty pattern returns false (guard prevents picomatch TypeError)', () => {
    expect(service.evaluate(cond('matches', ''), { value: 'anything' }).passed).toBe(false);
  });
});

describe('array operators with picomatch (backward compat)', () => {
  it('none_match: *.test.* still catches test files in subdirectories', () => {
    // This verifies matchBase: basename matching makes array operators backward-compatible
    const data = { value: ['src/app.ts', 'src/app.test.ts'] };
    expect(service.evaluate(cond('none_match', '*.test.*'), data).passed).toBe(false);
  });

  it('none_match: passes when no files match', () => {
    const data = { value: ['src/app.ts', 'src/index.ts'] };
    expect(service.evaluate(cond('none_match', '*.test.*'), data).passed).toBe(true);
  });

  it('any_match: finds test files via basename matching', () => {
    const data = { value: ['docs/readme.md', 'src/deep/file.test.ts'] };
    expect(service.evaluate(cond('any_match', '*.test.*'), data).passed).toBe(true);
  });

  it('any_match: ** pattern works for nested paths', () => {
    const data = { value: ['docs/readme.md', 'src/deep/file.test.ts'] };
    expect(service.evaluate(cond('any_match', '**/*.test.*'), data).passed).toBe(true);
  });

  it('performance: 100 files evaluated without recompiling pattern', () => {
    const files = Array.from({ length: 100 }, (_, i) => `src/file${i}.ts`);
    const start = Date.now();
    service.evaluate(cond('none_match', '*.test.*'), { value: files });
    const elapsed = Date.now() - start;
    expect(elapsed).toBeLessThan(100);
  });
});
```

#### 2. Add validation tests to rule-validator.service.test.ts
**File**: `apps/api/src/modules/rules/rule-validator.service.test.ts`

```typescript
describe('glob pattern validation', () => {
  it('rejects patterns over 200 characters', () => {
    const longPattern = '*'.repeat(201);
    const rule = makeRule({
      condition: { provider: 'github', check: 'pr.files', operator: 'matches', value: longPattern },
    });
    expect(() => validator.validate(rule, 'free')).toThrow('200 characters');
  });

  it('accepts patterns at exactly 200 characters', () => {
    const pattern = '*'.repeat(200);
    const rule = makeRule({
      condition: { provider: 'github', check: 'pr.files', operator: 'matches', value: pattern },
    });
    expect(() => validator.validate(rule, 'free')).not.toThrow();
  });

  it('rejects undefined value for glob operators', () => {
    const rule = makeRule({
      condition: { provider: 'github', check: 'pr.files', operator: 'matches', value: undefined },
    });
    expect(() => validator.validate(rule, 'free')).toThrow('pattern value is required');
  });

  it('rejects empty string value for glob operators', () => {
    const rule = makeRule({
      condition: { provider: 'github', check: 'pr.files', operator: 'matches', value: '' },
    });
    expect(() => validator.validate(rule, 'free')).toThrow('pattern value is required');
  });

  it('rejects unmatched brackets (strictBrackets)', () => {
    const rule = makeRule({
      condition: { provider: 'github', check: 'pr.files', operator: 'matches', value: '[invalid' },
    });
    expect(() => validator.validate(rule, 'free')).toThrow('Invalid glob pattern');
  });

  it('skips validation for non-glob operators', () => {
    const rule = makeRule({
      condition: { provider: 'github', check: 'pr.files', operator: 'contains', value: '*'.repeat(300) },
    });
    expect(() => validator.validate(rule, 'free')).not.toThrow();
  });

  it('accepts valid patterns with brackets', () => {
    const rule = makeRule({
      condition: { provider: 'github', check: 'pr.files', operator: 'matches', value: '[abc]*.ts' },
    });
    expect(() => validator.validate(rule, 'free')).not.toThrow();
  });
});
```

#### 3. Schema validation tests
**File**: `packages/shared/src/validation/rule-schema.test.ts`
**Changes**: Add tests for the new pattern length and value-required refinements

```typescript
describe('condition schema glob validation', () => {
  it('rejects matches operator with value > 200 chars', () => {
    const result = conditionSchema.safeParse({
      provider: 'github',
      check: 'pr.files',
      operator: 'matches',
      value: '*'.repeat(201),
    });
    expect(result.success).toBe(false);
  });

  it('accepts matches operator with value <= 200 chars', () => {
    const result = conditionSchema.safeParse({
      provider: 'github',
      check: 'pr.files',
      operator: 'matches',
      value: '*.test.*',
    });
    expect(result.success).toBe(true);
  });

  it('rejects matches operator with undefined value', () => {
    const result = conditionSchema.safeParse({
      provider: 'github',
      check: 'pr.files',
      operator: 'matches',
      // value is undefined
    });
    expect(result.success).toBe(false);
  });

  it('does not apply length limit to non-glob operators', () => {
    const result = conditionSchema.safeParse({
      provider: 'github',
      check: 'pr.files',
      operator: 'contains',
      value: '*'.repeat(300),
    });
    expect(result.success).toBe(true);
  });

  it('allows non-glob operators without a value', () => {
    const result = conditionSchema.safeParse({
      provider: 'github',
      check: 'pr.labels',
      operator: 'is_empty',
    });
    expect(result.success).toBe(true);
  });
});
```

#### 4. Policy schema validation tests
**File**: `packages/shared/src/validation/policy-schema.test.ts` (add new describe block)

```typescript
describe('policy condition schema glob validation', () => {
  it('rejects matches operator with value > 200 chars', () => {
    const result = policyConditionSchema.safeParse({
      provider: 'github',
      check: 'pr.files',
      operator: 'matches',
      value: '*'.repeat(201),
    });
    expect(result.success).toBe(false);
  });

  it('rejects any_match operator with undefined value', () => {
    const result = policyConditionSchema.safeParse({
      provider: 'github',
      check: 'pr.files',
      operator: 'any_match',
    });
    expect(result.success).toBe(false);
  });
});
```

### Success Criteria:

#### Automated Verification:
- [x] All tests pass: `pnpm test` (across all packages)
- [x] ReDoS tests complete in < 50ms consistently
- [x] No regressions in existing glob tests (lines 52-57 of original test file — still pass)
- [x] Existing array operator tests (lines 61-67) still pass thanks to matchBase
- [x] Performance test: 100 array items evaluated in < 100ms

#### Manual Verification:
- [ ] Run tests 10 times to confirm no flaky timing issues
- [ ] Verify the `require-tests` policy template still works: create a policy from the template, trigger it with a PR that has `src/components/Button.test.tsx` — should pass

---

## Performance Considerations

- **picomatch compilation caching**: `createGlobMatcher` compiles once per call. For `none_match`/`any_match` on arrays, the compiled matcher is hoisted outside the loop (Phase 1, Step 4). Single `matches` evaluations compile once per invocation — acceptable given the 30s execution guard.
- **Empty pattern guard**: `createGlobMatcher('')` returns `() => false` immediately, avoiding picomatch TypeError and wasting no compilation time.
- **Client-side picomatch**: picomatch v4 is ~5KB minified. Imported only by `glob-utils.ts` which is used only when the `matches` operator is selected. Tree-shaking eliminates it from other pages.
- **Match preview debounce**: 300ms prevents excessive re-computation during typing. Only positive matches are displayed (suppressed "no matches" avoids false negatives for non-JS/TS projects).
- **Broader candidate set**: 17 sample paths covering JS/TS, Python, Go, Terraform, CSS, Docker, YAML. Ensures most common ecosystems get positive preview matches.
- **`strictBrackets` cost**: negligible — picomatch validates during compilation which already happens.
- **Conditional matchBase cost**: A single `.includes('/')` string scan per pattern — negligible.

## Quality Rules Compliance

| Rule | Relevant? | How Satisfied |
|------|-----------|---------------|
| QR-001: No sequential loop updates | No | N/A — no batch DB updates |
| QR-002: All queries must have limits | Yes | Migration audit script uses `.limit(1000)` and `IS NOT NULL` filter |
| QR-003: No raw parseInt | No | N/A — no parseInt usage |
| QR-004: JSONB columns must have typed access | Yes | Audit script validates `typeof config.value === 'string'` at runtime before use |
| QR-005: Rate limiting must fail closed | No | N/A — not touching rate limiting |
| QR-006: Dedup/idempotency TTL | No | N/A |
| QR-007: Token format validation | No | N/A |
| QR-008: Public endpoints must have rate limiting | No | N/A — no new endpoints |
| QR-009: Fire-and-forget logging | No | N/A |
| QR-010: Loops/waits must have timeouts | Yes | globMatch delegates to picomatch which is bounded by design; array evaluation uses pre-compiled matcher |
| QR-011: DB commit ordering | No | N/A |
| QR-012: No hardcoded string literals | Yes | `GLOB_OPERATORS` and `GLOB_PATTERN_MAX_LENGTH` defined once in `constants/glob.ts`, imported everywhere |
| QR-013: Centralized config | Yes | Single source of truth in `packages/shared/src/constants/glob.ts` — no duplicate definitions |
| QR-014: Distinct state values | No | N/A |
| QR-015: Bulk-load before loop | Yes | Migration audit loads all matching rules in one query, then iterates in-memory |

## Migration Notes

- **Conditional matchBase preserves backward compatibility**: Patterns without slashes (like `*.test.*`) match against the basename of path values via `matchBase: true`. Patterns with slashes match against the full path with `matchBase: false`. This means ALL existing templates, packs, and user-created rules with slash-less patterns continue to work identically.
- **Security hardening for slash patterns**: Patterns containing `/` now use strict globbing where `*` stops at `/`. This is the correct POSIX behavior and only affects patterns that explicitly reference directories. The audit script verifies no existing rules are affected.
- **No database migration needed**: The fix is purely in evaluation logic, not data format.
- **No template updates needed**: `policy-templates.ts`, `pr-health-pack.ts` patterns remain `*.test.*` — they work correctly with conditional matchBase.
- **Empty pattern guard**: `createGlobMatcher('')` returns `() => false` instead of throwing, protecting against malformed DB data.
- **Rollback**: If picomatch causes unexpected issues, restore the old `globMatch` function and remove the import. The validation layer (schema + service) can remain in place as it only adds constraints.
- **Audit script** runs pre-deployment to verify zero behavioral changes for slash-less patterns. Exits with code 1 if any differences found, blocking deploy.

## References

- Original ticket: GitHub issue #361
- Vulnerable function: `apps/api/src/modules/engine/condition.service.ts:135-145`
- picomatch library: https://github.com/micromatch/picomatch (v4.0.4, CJS)
- picomatch options: `matchBase` (conditional on slash presence), `dot`, `strictBrackets`
- Quality rules: `docs/context/quality-rules.md`
- Existing tests: `apps/api/src/modules/engine/condition.service.test.ts`
- Existing Input component: `apps/web/src/components/ui/input.tsx`
- Design tokens: `apps/web/src/app/globals.css` (status-danger, status-warning, status-success)
- Templates using `*.test.*`: `packages/shared/src/constants/policy-templates.ts:11`, `packages/shared/src/constants/pr-health-pack.ts:73`
