## AI Context Summary

- **Purpose**: Fix all 15 bugs + add 7 operational improvements to the outreach CLI tool so it produces trustworthy data and is resilient to interruption
- **Use When**: Implementing fixes for issue #561, reviewing outreach tool changes
- **Key Components**: lib/anthropic.ts, lib/cache.ts, lib/github.ts, lib/env.ts, lib/db.ts, lib/scoring.ts, mine-github.ts, generate-openers.ts, tracker.ts, + new files (retry.ts, progress.ts, signals.ts, check-env.ts)
- **Critical Dependencies**: @anthropic-ai/bedrock-sdk, @octokit/rest, better-sqlite3, p-limit, chalk
- **Common Patterns**: Exponential backoff, SIGINT-safe writes, cache-key versioning, pre-flight validation
- **Related Files**: tools/outreach/*, docs/context/quality-rules.md

# Outreach Tool Reliability & UX Overhaul

## Skills To Be Used

- **manage-tests**: Use across all phases for unit tests on retry logic, cache collision detection, env parsing, Twitter extraction, and CLI flag behavior

## Overview

The `tools/outreach/` CLI pipeline has 15 bugs (3 critical, 4 operational, 4 correctness, 4 hygiene) discovered during a deep audit. These produce corrupted CSV output, lost progress, silent failures, and hung processes. This plan fixes all 15 findings AND adds 7 operational improvements (pre-flight validation, progress feedback, retry workflow, resume capability, output validation, dry-run mode, run summary) so the tool is production-grade.

## Current State Analysis

The tool is a three-stage pipeline:
1. **`mine-github.ts`** — Fetches stargazers from competitor repos, enriches profiles, scores against ICP, outputs `data/candidates.json`
2. **`generate-openers.ts`** — Reads candidates, generates personalized outreach via Claude/Bedrock, outputs `data/outreach.csv`
3. **`tracker.ts`** — SQLite-based CLI for managing outreach campaign funnel

### Key Discoveries:
- `generate-openers.ts:64-69` writes empty message rows to CSV on API failure — corrupts output
- `mine-github.ts:17` regex `/@(\w{2,15})\b/` extracts org @mentions as Twitter handles
- `lib/anthropic.ts:125-132` has zero retry logic — 429s at pLimit(5) concurrency produce immediate failures
- `lib/cache.ts:14` truncates SHA-256 to 16 hex chars — 64-bit collision space
- `lib/github.ts:24-26` returns `true` unconditionally on secondary rate limit — infinite hangs
- `mine-github.ts:158` `await Promise.all(tasks)` with 6000+ pLimited tasks — all held in memory simultaneously
- `tracker.ts:39` uses raw `process.env` bypassing the Zod-validated `getEnv()`
- `lib/scoring.ts:128-139` government/competitor penalty code runs AFTER `shouldFilter()` already removed those candidates — dead code

## What We're NOT Doing

- Converting the CLI to a web UI or API service
- Changing the three-stage pipeline architecture
- Adding new outreach channels (email, etc.)
- Rewriting the scoring algorithm
- Adding a database migration system (SQLite schema is managed inline)

## Implementation Approach

Five phases, ordered by risk-to-value ratio:
1. **Foundation** — New shared utilities (retry, signals, progress) that later phases depend on
2. **Data Integrity** (P0) — Fix the three bugs that corrupt output
3. **Operational Resilience** (P1) — Fix hangs, memory issues, add SIGINT handling + resume
4. **Correctness & Hygiene** (P2+P3) — Fix remaining bugs, dead code, naming
5. **Consumer UX** — Add pre-flight validation, dry-run, retry-failed workflow

---

## Phase 1: Foundation Utilities

### Overview
Create three shared utility modules that subsequent phases will use. This avoids mixing infrastructure with bug fixes.

### Implementation:

#### 1. Retry utility
**File**: `tools/outreach/src/lib/retry.ts` (NEW)
**Purpose**: Reusable exponential backoff wrapper for any async operation

```typescript
type RetryOptions = {
  maxAttempts: number;
  baseDelayMs: number;
  shouldRetry?: (error: unknown) => boolean;
  onRetry?: (attempt: number, error: unknown, delayMs: number) => void;
};

export async function withRetry<T>(
  fn: () => Promise<T>,
  options: RetryOptions
): Promise<T> {
  const { maxAttempts, baseDelayMs, shouldRetry, onRetry } = options;
  let lastError: unknown;

  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    try {
      return await fn();
    } catch (err) {
      lastError = err;
      if (attempt === maxAttempts) break;
      if (shouldRetry && !shouldRetry(err)) break;

      const delayMs = baseDelayMs * Math.pow(2, attempt - 1);
      onRetry?.(attempt, err, delayMs);
      await new Promise((resolve) => setTimeout(resolve, delayMs));
    }
  }
  throw lastError;
}
```

#### 2. Signal/cleanup handler
**File**: `tools/outreach/src/lib/signals.ts` (NEW)
**Purpose**: Centralized SIGINT/exit cleanup with partial-save callbacks. ALL process signal handling goes through this module — no other file registers SIGINT/SIGTERM directly.

```typescript
type CleanupFn = () => void | Promise<void>;

const cleanupHandlers: CleanupFn[] = [];
let isShuttingDown = false;

export function onShutdown(fn: CleanupFn): void {
  cleanupHandlers.push(fn);
}

export function isInterrupted(): boolean {
  return isShuttingDown;
}

export function installSignalHandlers(): void {
  const shutdown = async (signal: string) => {
    if (isShuttingDown) return;
    isShuttingDown = true;
    console.log(`\n${signal} received — saving progress...`);
    for (const fn of cleanupHandlers) {
      try {
        await fn();
      } catch (err) {
        console.error(`  Cleanup handler failed: ${(err as Error).message}`);
      }
    }
    // Flush stdout before exiting to prevent truncated output
    await new Promise<void>((resolve) => {
      if (process.stdout.write("")) {
        resolve();
      } else {
        process.stdout.once("drain", resolve);
      }
    });
    process.exit(0);
  };

  process.on("SIGINT", () => void shutdown("SIGINT"));
  process.on("SIGTERM", () => void shutdown("SIGTERM"));
}
```

**Key design decisions:**
- Cleanup errors are logged to stderr (satisfies QR-009 — no swallowed errors)
- stdout is flushed before `process.exit()` to prevent truncated partial-save messages
- Single point of registration — db.ts, mine-github.ts, generate-openers.ts all use `onShutdown()` instead of registering their own handlers

#### 3. Progress display
**File**: `tools/outreach/src/lib/progress.ts` (NEW)
**Purpose**: Structured CLI progress output with counts, ETA, and status indicators. TTY-aware — uses `\r` cursor replacement in interactive terminals, plain newlines when piped.

```typescript
import chalk from "chalk";

const isTTY = process.stdout.isTTY ?? false;
const supportsColor = isTTY && !process.env.NO_COLOR;

export class ProgressTracker {
  private total: number;
  private succeeded = 0;
  private failed = 0;
  private cached = 0;
  private startTime = Date.now();
  private label: string;
  private verbose: boolean;

  constructor(label: string, total: number, options?: { verbose?: boolean }) {
    this.label = label;
    this.total = total;
    this.verbose = options?.verbose ?? false;
  }

  private costSoFar = 0;

  success(cost?: number): void { this.succeeded++; if (cost) this.costSoFar += cost; this.maybePrint(); }
  fail(): void { this.failed++; this.maybePrint(); }
  cache(): void { this.cached++; this.maybePrint(); }

  get processed(): number { return this.succeeded + this.failed + this.cached; }

  private maybePrint(): void {
    const shouldPrint = this.processed === this.total ||
      (isTTY ? this.processed % 5 === 0 : this.processed % 10 === 0);
    if (!shouldPrint && !this.verbose) return;

    const elapsed = Math.max((Date.now() - this.startTime) / 1000, 0.1);
    const rate = this.processed / elapsed;
    const remaining = rate > 0 ? Math.ceil((this.total - this.processed) / rate) : 0;
    const eta = this.processed < this.total
      ? `~${remaining}s remaining`
      : "done";

    const ok = supportsColor ? chalk.green(`${this.succeeded} ok`) : `${this.succeeded} ok`;
    const failStr = this.failed > 0
      ? (supportsColor ? chalk.red(` ${this.failed} failed`) : ` ${this.failed} failed`)
      : "";
    const cachedStr = this.cached > 0
      ? (supportsColor ? chalk.cyan(` ${this.cached} cached`) : ` ${this.cached} cached`)
      : "";

    const costStr = this.costSoFar > 0 ? ` | $${this.costSoFar.toFixed(2)}` : "";
    const line = `[${this.processed}/${this.total}] ${ok}${failStr}${cachedStr} | ${eta}${costStr}`;

    if (isTTY) {
      process.stdout.write(`\r${line}${" ".repeat(20)}`);
      if (this.processed === this.total) process.stdout.write("\n");
    } else {
      console.log(line);
    }
  }

  summary(): { succeeded: number; failed: number; cached: number; elapsedSec: number } {
    if (isTTY) process.stdout.write("\n");
    return {
      succeeded: this.succeeded,
      failed: this.failed,
      cached: this.cached,
      elapsedSec: Math.round((Date.now() - this.startTime) / 1000),
    };
  }
}
```

**Key design decisions:**
- Uses `Math.max(elapsed, 0.1)` to prevent division-by-zero on fast first items
- TTY detection: uses `\r` in-place updates in interactive terminals, falls back to newlines for pipes/CI
- Respects `NO_COLOR` env var (CLI convention)
- "cached" label instead of "skipped" — matches user mental model (cached items are good, not problematic)
- Updates every 5 items in TTY (smooth), every 10 in pipe (less noise)
- `verbose` option for `--verbose` flag support

### Tests (write alongside implementation — TDD):

#### Unit Tests:
- **retry.ts**: Verify 3 attempts with exponential delays, verify `shouldRetry` can stop early, verify success on 2nd attempt returns value
- **signals.ts**: Verify `onShutdown` callbacks fire, verify `isInterrupted()` returns true after signal, verify cleanup errors are logged not swallowed
- **progress.ts**: Verify counters increment correctly, verify summary returns correct totals, verify no division by zero when elapsed < 1ms, verify cost accumulates via success(cost), verify TTY vs non-TTY output format

### Success Criteria:

#### Automated Verification:
- [ ] `tsc --noEmit` passes in tools/outreach
- [ ] Unit tests for retry.ts pass (success, retry-then-succeed, exhaust-retries, shouldRetry-false)
- [ ] Unit tests for signals.ts pass (register callback, fire on shutdown, log cleanup errors)
- [ ] Unit tests for progress.ts pass (counts, summary, zero-elapsed safety)

#### Manual Verification:
- [ ] N/A — these are pure utilities tested via unit tests

---

## Phase 2: Data Integrity (P0 Critical Fixes)

### Overview
Fix the three bugs that produce corrupted output: no retry on API calls, empty rows written to CSV, and broken Twitter extraction.

### Implementation:

#### 1. Add retry to Claude API calls
**File**: `tools/outreach/src/lib/anthropic.ts`
**Changes**: Wrap the `client.messages.create()` call in `withRetry`

```typescript
import { withRetry } from "./retry.js";

export async function generateOpeners(
  candidate: Candidate
): Promise<{ messages: OutreachMessages; inputTokens: number; outputTokens: number }> {
  const client = getClient();
  const model = getModel();
  const userPrompt = buildUserPrompt(candidate);

  const response = await withRetry(
    () => client.messages.create({
      model,
      max_tokens: 1024,
      system: SYSTEM_PROMPT,
      tools: [OUTREACH_TOOL],
      tool_choice: { type: "tool", name: "generate_outreach" },
      messages: [{ role: "user", content: userPrompt }],
    }),
    {
      maxAttempts: 3,
      baseDelayMs: 1000,
      shouldRetry: (err) => {
        const status = (err as { status?: number }).status;
        return status === 429 || status === 529 || status === 500 || status === 503;
      },
      onRetry: (attempt, _err, delayMs) => {
        console.log(`  Retrying ${candidate.login} (attempt ${attempt + 1}, waiting ${delayMs}ms)`);
      },
    }
  );

  const toolBlock = response.content.find((b) => b.type === "tool_use");
  if (!toolBlock || toolBlock.type !== "tool_use") {
    throw new Error(`No tool_use block in response for ${candidate.login}`);
  }

  const input = toolBlock.input as Record<string, string>;
  let messages: OutreachMessages = {
    connection_request: input.connection_request || "",
    github_message: input.github_message || "",
    followup_dm: input.followup_dm || "",
  };

  const inputTokens = response.usage.input_tokens;
  const outputTokens = response.usage.output_tokens;

  messages.connection_request = truncateAtSentence(messages.connection_request, 300);
  messages.github_message = truncateAtSentence(messages.github_message, 500);
  messages.followup_dm = truncateAtSentence(messages.followup_dm, 1000);

  return { messages, inputTokens, outputTokens };
}
```

#### 2. Never write empty rows — separate failures file
**File**: `tools/outreach/src/generate-openers.ts`
**Changes**: On API failure, push to a `failures` array instead of writing empty messages to `rows`

```typescript
import chalk from "chalk";

type FailedCandidate = { login: string; error: string; timestamp: string };
const failures: FailedCandidate[] = [];

// In the task — replace the catch block:
} catch (err) {
  const errorMsg = (err as Error).message;
  console.error(`  ${chalk.red("✗")} ${candidate.login}: ${errorMsg}`);
  failures.push({
    login: candidate.login,
    error: errorMsg,
    timestamp: new Date().toISOString(),
  });
  progress.fail();
  return; // Do NOT push to rows — corrupted data never reaches CSV
}
```

After all tasks complete, write failures to a separate file:
```typescript
if (failures.length > 0) {
  writeFileSync("data/failures.json", JSON.stringify(failures, null, 2));
  console.log(chalk.yellow(`  ${failures.length} failures written to data/failures.json`));
}
```

#### 3. Fix Twitter extraction regex
**File**: `tools/outreach/src/mine-github.ts`
**Changes**: Add known-org denylist (env-extensible), prefer URL patterns over @mention fallback

```typescript
const DEFAULT_KNOWN_ORGS = [
  "stripe", "vercel", "github", "google", "microsoft", "meta", "facebook",
  "amazon", "aws", "apple", "netflix", "uber", "airbnb", "shopify", "figma",
  "linear", "notion", "slack", "discord", "spotify", "twitter", "x",
  "angular", "reactjs", "vuejs", "nodejs", "golang", "rust-lang",
  "kubernetes", "docker", "hashicorp", "datadog", "grafana", "elastic",
  "mongodb", "postgresql", "redis", "supabase", "firebase", "cloudflare",
  "fly-io", "railway", "render", "planetscale", "prisma", "drizzle-team",
  "tailwindlabs", "shadcn", "radix-ui", "nextjs", "svelte", "remix-run",
];

// Allow extending via env var: EXTRA_KNOWN_ORGS="openai,anthropic,mistral"
function getKnownOrgs(): Set<string> {
  const extra = process.env.EXTRA_KNOWN_ORGS?.split(",").map((s) => s.trim().toLowerCase()) || [];
  return new Set([...DEFAULT_KNOWN_ORGS, ...extra]);
}

function extractTwitter(bio: string | null, blog: string | null, twitterUsername: string | null): string | null {
  // Priority 1: GitHub's native twitter_username field (most reliable)
  if (twitterUsername) return `https://x.com/${twitterUsername}`;

  // Priority 2: Explicit twitter.com/x.com URL in bio or blog
  const sources = [bio, blog].filter(Boolean).join(" ");
  const xMatch = sources.match(/(?:twitter\.com|x\.com)\/(\w+)/i);
  if (xMatch) return `https://x.com/${xMatch[1]}`;

  // Priority 3: @mention in bio — but ONLY if it's not a known org or email provider
  if (bio) {
    const knownOrgs = getKnownOrgs();
    const mentions = [...bio.matchAll(/@(\w{2,15})\b/g)];
    for (const match of mentions) {
      const handle = match[1].toLowerCase();
      if (!knownOrgs.has(handle) && !/^(gmail|yahoo|hotmail|outlook|hey|proton)$/i.test(handle)) {
        return `https://x.com/${match[1]}`;
      }
    }
  }
  return null;
}
```

**Key design decision:** `EXTRA_KNOWN_ORGS` env var allows updating the denylist without code changes. This addresses the staleness concern — new orgs can be added via config without a deploy.

### Tests (write alongside implementation — TDD):

#### Unit Tests:
- **anthropic.ts retry**: Mock API to fail twice with 429 then succeed — verify returns valid response. Mock API to fail 3x — verify throws.
- **generate-openers.ts failures**: Verify failed candidates go to failures array, not rows. Verify CSV has zero empty-message rows.
- **extractTwitter**: Test cases:
  - `"Previously @stripe, @vercel"` → `null` (both are known orgs)
  - `"@johndoe on Twitter"` → `https://x.com/johndoe`
  - `"twitter.com/realhandle"` in bio → `https://x.com/realhandle`
  - `twitterUsername: "nativehandle"` → `https://x.com/nativehandle` (takes priority)
  - `"@gmail"` → `null` (email provider denylist)
  - With `EXTRA_KNOWN_ORGS="openai"`, `"@openai"` → `null`

### Success Criteria:

#### Automated Verification:
- [ ] Unit tests for retry integration pass
- [ ] Unit tests for extractTwitter pass with all edge cases including EXTRA_KNOWN_ORGS
- [ ] `tsc --noEmit` passes
- [ ] Running `pnpm openers` with a mock failure produces `data/failures.json` and zero empty rows in `data/outreach.csv`

#### Manual Verification:
- [ ] Run with intentional API throttling (reduce pLimit to 1, add artificial delays) — verify retry messages appear
- [ ] Inspect `data/outreach.csv` after run — confirm zero rows with all three message fields empty

---

## Phase 3: Operational Resilience (P1 Fixes)

### Overview
Fix tool hangs, memory issues, and add graceful interruption with resume capability. Introduces interrupt recovery (distinct from failure retry).

### Implementation:

#### 1. Add SIGINT handler to mine-github.ts
**File**: `tools/outreach/src/mine-github.ts`
**Changes**: Install signal handlers, write partial results on interrupt, track in-progress logins for recovery

```typescript
import { installSignalHandlers, onShutdown, isInterrupted } from "./lib/signals.js";

async function main() {
  installSignalHandlers();
  // ... existing setup ...

  // Track which logins are currently in-flight (for interrupt recovery)
  const inFlightLogins = new Set<string>();
  const processedLogins = new Set<string>();

  // Register shutdown handler to save partial results + state
  onShutdown(() => {
    if (candidates.length > 0) {
      const partial: CandidateOutput = {
        generatedAt: new Date().toISOString(),
        sourceRepos: repos,
        totalStargazers,
        totalCandidates: candidates.length,
        candidates: candidates.sort((a, b) => b.score - a.score),
      };
      writeFileSync("data/candidates-partial.json", JSON.stringify(partial, null, 2));
      console.log(`  Saved ${candidates.length} partial candidates to data/candidates-partial.json`);
    }
    // Save progress state for resume
    const state = {
      processedLogins: Array.from(processedLogins),
      interruptedAt: new Date().toISOString(),
    };
    writeFileSync("data/.mine-progress.json", JSON.stringify(state));
    console.log(`  Saved progress state (${processedLogins.size} processed)`);
  });
}
```

#### 2. Fix unbounded memory — process in batches
**File**: `tools/outreach/src/mine-github.ts`
**Changes**: Replace `await Promise.all(tasks)` with batched execution, interrupt-aware

```typescript
const BATCH_SIZE = 100;
const logins = Array.from(stargazerMap.keys());

// Skip already-processed logins if resuming after interrupt
let resumeState: { processedLogins: string[] } | null = null;
if (existsSync("data/.mine-progress.json")) {
  try {
    resumeState = JSON.parse(readFileSync("data/.mine-progress.json", "utf-8"));
  } catch {
    console.log("Warning: .mine-progress.json is corrupted — starting fresh run");
    unlinkSync("data/.mine-progress.json");
  }
}

const processedSet = resumeState ? new Set(resumeState.processedLogins) : null;
const loginsToProcess = processedSet
  ? logins.filter((l) => !processedSet.has(l))
  : logins;

if (resumeState) {
  console.log(`Resuming: skipping ${logins.length - loginsToProcess.length} already-processed logins\n`);
}

for (let i = 0; i < loginsToProcess.length; i += BATCH_SIZE) {
  if (isInterrupted()) break;

  const batch = loginsToProcess.slice(i, i + BATCH_SIZE);
  const tasks = batch.map((login) =>
    limit(async () => {
      if (isInterrupted()) return;
      inFlightLogins.add(login);
      // ... existing per-login processing ...
      inFlightLogins.delete(login);
      processedLogins.add(login);
    })
  );

  await Promise.all(tasks);
}

// Clean up progress file on successful completion
if (!isInterrupted() && existsSync("data/.mine-progress.json")) {
  unlinkSync("data/.mine-progress.json");
}
```

#### 3. Fix infinite GitHub secondary rate limit retry
**File**: `tools/outreach/src/lib/github.ts`
**Changes**: Add max retry count to `onSecondaryRateLimit`

```typescript
onSecondaryRateLimit: (retryAfter: number, options: Record<string, unknown>, _octokit: unknown, retryCount: number) => {
  console.log(`Secondary rate limit for ${(options as { url?: string }).url}, waiting ${retryAfter}s (attempt ${retryCount + 1})`);
  if (retryCount >= 5) {
    console.log(`  Max retries reached — skipping this request`);
    return false;
  }
  return true;
},
```

#### 4. Fix cache hash collision risk with graceful migration
**File**: `tools/outreach/src/lib/cache.ts`
**Changes**: Use full hash + store key in cached file for verification. Handle old-format entries gracefully (treat as valid if no `key` field, but rewrite on next `setCache`).

```typescript
type CacheEntry<T> = {
  key: string;
  data: T;
};

function getCachePath(key: string): string {
  const hash = createHash("sha256").update(key).digest("hex");
  return join(CACHE_DIR, `${hash}.json`);
}

export function getCached<T>(key: string, ttlDays: number): T | null {
  ensureCacheDir();
  const path = getCachePath(key);
  if (!existsSync(path)) return null;

  const stat = statSync(path);
  const ageMs = Date.now() - stat.mtimeMs;
  const ttlMs = ttlDays * 24 * 60 * 60 * 1000;
  if (ageMs > ttlMs) return null;

  const content = readFileSync(path, "utf-8");
  const parsed = JSON.parse(content);

  // New format: { key, data }
  if (parsed && typeof parsed === "object" && "key" in parsed && "data" in parsed) {
    const entry = parsed as CacheEntry<T>;
    if (entry.key !== key) return null; // Collision detected
    return entry.data;
  }

  // Legacy format (bare data, no key field): accept as valid.
  // The old 16-char hash addressed this key, so trust it.
  // It will be rewritten in new format on next setCache().
  return parsed as T;
}

export function setCache<T>(key: string, data: T): void {
  ensureCacheDir();
  const path = getCachePath(key);
  const tmpPath = path + ".tmp";
  const entry: CacheEntry<T> = { key, data };
  writeFileSync(tmpPath, JSON.stringify(entry), "utf-8");
  renameSync(tmpPath, path);
}
```

**Key design decision:** Legacy cache entries (without `key` field) are treated as valid and served normally. They get upgraded to the new format the next time `setCache()` is called for that key. This prevents a thundering herd of API calls on first run post-upgrade.

**Migration concern:** The hash function changed from 16-char truncated to full 64-char hex. Old cache files won't be found by the new path function. To handle this gracefully, add a one-time migration step:

```typescript
import { readdirSync } from "node:fs";

function migrateOldCache(): void {
  if (!existsSync(CACHE_DIR)) return;
  const files = readdirSync(CACHE_DIR).filter((f) => f.endsWith(".json") && f.length === 21); // 16-char hash + ".json"
  if (files.length === 0) return;

  console.log(`Migrating ${files.length} old cache entries to new format...`);
  for (const file of files) {
    const oldPath = join(CACHE_DIR, file);
    const content = readFileSync(oldPath, "utf-8");
    const parsed = JSON.parse(content);

    // Old format entries have no key field — we can't reconstruct the full hash
    // without the original key. Leave them in place; they'll be unreachable
    // (new hash produces different filename) and will be cleaned up by TTL.
    // Don't delete — just let them expire naturally.
  }
}
```

Actually, simpler: old files (16-char hash names) simply won't be found by the new `getCachePath()` (which produces 64-char hash names). They're effectively dead cache — harmless files that expire naturally via filesystem TTL or manual cleanup. No migration code needed; the cache rebuilds organically as items are re-fetched and stored with new hashes.

**Final approach:** No explicit migration step. Old cache files are orphaned and harmless. New cache entries use full hashes. The cache rebuilds transparently as items are fetched — rate-limited by pLimit(5/10) so no thundering herd.

#### 5. Add SIGINT + resume + interrupt recovery to generate-openers.ts
**File**: `tools/outreach/src/generate-openers.ts`
**Changes**: Three recovery modes: (a) `--retry-failed` retries failures.json, (b) `--resume` skips already-cached candidates, (c) SIGINT saves partial progress

```typescript
import { installSignalHandlers, onShutdown, isInterrupted } from "./lib/signals.js";

async function main() {
  installSignalHandlers();
  // ... existing setup ...

  const retryFailed = process.argv.includes("--retry-failed");
  const resumeMode = process.argv.includes("--resume");
  let candidates = output.candidates;

  if (retryFailed && existsSync("data/failures.json")) {
    const failedRaw = readFileSync("data/failures.json", "utf-8");
    const failed = JSON.parse(failedRaw) as { login: string }[];
    const failedLogins = new Set(failed.map((f) => f.login));
    candidates = candidates.filter((c) => failedLogins.has(c.login));
    console.log(`Retry mode: retrying ${candidates.length} previously failed candidates\n`);
  } else if (resumeMode) {
    // Skip candidates that already have cached openers (interrupt recovery)
    const env = getEnv();
    candidates = candidates.filter((c) => {
      const cacheKey = `opener:${env.OPENER_MODEL}:${c.login}`;
      return getCached<OutreachMessages>(cacheKey, env.OPENER_CACHE_TTL_DAYS) === null;
    });
    console.log(`Resume mode: ${candidates.length} candidates remaining (skipping cached)\n`);
  }

  // Register shutdown to save partial CSV + failures
  onShutdown(() => {
    if (rows.length > 0) {
      const csv = stringify(rows.sort((a, b) => b.score - a.score), { header: true });
      writeFileSync("data/outreach-partial.csv", csv);
      console.log(`  Saved ${rows.length} partial rows to data/outreach-partial.csv`);
    }
    if (failures.length > 0) {
      writeFileSync("data/failures.json", JSON.stringify(failures, null, 2));
      console.log(`  Saved ${failures.length} failures to data/failures.json`);
    }
  });

  // ... task execution ...

  // On successful completion: merge partial if exists, clean up state files
  if (!isInterrupted()) {
    if (existsSync("data/outreach-partial.csv")) {
      unlinkSync("data/outreach-partial.csv");
    }
    // Don't delete failures.json — user may want to --retry-failed
  }
}
```

**Key design decisions:**
- `--retry-failed` (explicit failure retry) and `--resume` (interrupt recovery) are distinct flags with distinct semantics
- `--resume` uses the cache as its state — any candidate with a cached opener is considered done
- On successful complete run, partial files are cleaned up automatically
- failures.json is preserved for potential `--retry-failed` — user controls when to delete

### Tests (write alongside implementation — TDD):

#### Unit Tests:
- **signals.ts integration**: Simulate SIGINT, verify cleanup callbacks fire, verify `isInterrupted()` returns true, verify cleanup errors are logged to stderr
- **cache.ts collision**: Write entry with key A, attempt read with different key — verify returns null
- **cache.ts legacy format**: Write bare JSON (no key field), read back — verify returns data (backward compat)
- **cache.ts full hash**: Write and read back new format — verify key verification passes
- **github.ts**: Verify `onSecondaryRateLimit` returns false after 5 retries

#### Integration Tests:
- **mine-github.ts batching**: With a small candidate list, verify memory doesn't grow unbounded
- **generate-openers.ts --retry-failed**: Create a failures.json, run with `--retry-failed`, verify only failed logins are re-processed
- **generate-openers.ts --resume**: Pre-cache some candidates, run with `--resume`, verify cached candidates are skipped

### Success Criteria:

#### Automated Verification:
- [ ] Cache collision detection unit test passes
- [ ] Cache legacy format backward-compat test passes
- [ ] GitHub retry cap unit test passes
- [ ] `tsc --noEmit` passes
- [ ] Running `pnpm openers --retry-failed` with existing failures.json only processes failed logins
- [ ] Running `pnpm openers --resume` skips candidates with existing cache entries

#### Manual Verification:
- [ ] Send SIGINT during `pnpm mine` — verify partial-candidates.json AND .mine-progress.json are written
- [ ] Run `pnpm mine` again after interrupt — verify it skips already-processed logins
- [ ] Send SIGINT during `pnpm openers` — verify outreach-partial.csv is written
- [ ] Run `pnpm openers --resume` after interrupt — verify it picks up where it left off
- [ ] Run `pnpm mine` on 100+ candidates — verify process memory stays stable (no OOM)

---

## Phase 4: Correctness & Hygiene (P2 + P3)

### Overview
Fix remaining correctness bugs and hygiene issues. These are lower risk but still wrong.

### Implementation:

#### 1. Strip quotes in env parser + add OPENER_CACHE_TTL_DAYS
**File**: `tools/outreach/src/lib/env.ts`
**Changes**: Strip surrounding quotes from parsed values (line 15) AND add `OPENER_CACHE_TTL_DAYS` to the env schema

```typescript
// Line 15 — strip quotes:
const value = trimmed.slice(eqIdx + 1).trim().replace(/^["']|["']$/g, "");

// Add to envSchema:
OPENER_CACHE_TTL_DAYS: z.coerce.number().default(30),
```

#### 2. Fix cost estimation with per-model pricing
**File**: `tools/outreach/src/generate-openers.ts`
**Changes**: Replace hardcoded pricing with model-aware rates. Define `PRICING` and `modelId` at the top of `main()` so both dry-run and real-run paths can reference them.

```typescript
const PRICING: Record<string, { input: number; output: number }> = {
  "us.anthropic.claude-sonnet-4-6": { input: 3, output: 15 },
  "us.anthropic.claude-opus-4-7": { input: 15, output: 75 },
};

// Defined early so both dry-run and real-run paths can use it:
const env = getEnv();
const modelId = env.OPENER_MODEL === "opus" ? "us.anthropic.claude-opus-4-7" : "us.anthropic.claude-sonnet-4-6";

// ... later in summary:
const rates = PRICING[modelId] || { input: 3, output: 15 };
const estimatedCost = ((totalInput * rates.input + totalOutput * rates.output) / 1_000_000).toFixed(2);
```

**Key design decision:** `modelId` and `PRICING` are defined at the top of `main()` before any conditional branches (dry-run / retry / normal), so all code paths reference the same values. This prevents the undefined-variable bug that would occur if `modelId` were defined inside the real-run branch but referenced in dry-run.

#### 3. Rename misleading parameter
**File**: `tools/outreach/src/lib/github.ts`
**Changes**: Rename `maxPages` to `maxItems` in `fetchStargazers`

```typescript
export async function fetchStargazers(
  owner: string,
  repo: string,
  maxItems: number
): Promise<GitHubUser[]> {
```

(Call site in `mine-github.ts:75` already passes `maxStargazers` — no caller change needed.)

#### 4. Remove dead scoring code
**File**: `tools/outreach/src/lib/scoring.ts`
**Changes**: Remove government/competitor penalty from `scoreCandidate` since `shouldFilter()` in mine-github.ts already removes these candidates before scoring runs

```typescript
// DELETE lines 129-139 entirely:
//   // -5 if government
//   if (isGovernment(candidate.company, candidate.bio)) { ... }
//   // -5 if direct competitor
//   if (isCompetitor(candidate.company)) { ... }
```

Note: Keep the `isMegacorp`, `isGovernment`, `isCompetitor` function exports — they're used by `shouldFilter()` in mine-github.ts.

#### 5. Cache key includes model
**File**: `tools/outreach/src/generate-openers.ts`
**Changes**: Include model in cache key. Uses the `env` variable already available from item 2 above.

```typescript
const cacheKey = `opener:${env.OPENER_MODEL}:${candidate.login}`;
```

#### 6. Close SQLite connection via signals.ts (NOT standalone handlers)
**File**: `tools/outreach/src/lib/db.ts`
**Changes**: Register cleanup with the centralized signals module. Do NOT add standalone `process.on` handlers — those would conflict with signals.ts and potentially exit before other cleanup runs.

```typescript
import { onShutdown } from "./signals.js";

export function getDb(dbPath: string): Database.Database {
  if (_db) return _db;
  // ... existing init ...

  // Register cleanup with centralized signal handler
  onShutdown(() => {
    if (_db) { _db.close(); _db = null; }
  });

  // Also handle normal exit (not signal-based)
  process.on("exit", () => {
    if (_db) { _db.close(); _db = null; }
  });

  return _db;
}
```

**Key design decision:** Only `process.on("exit")` is registered directly (for normal termination). SIGINT/SIGTERM go through signals.ts via `onShutdown()`, ensuring proper ordering — partial-save handlers run first, then db.close() runs as part of the same cleanup chain.

#### 7. Validate parseInt in tracker
**File**: `tools/outreach/src/tracker.ts`
**Changes**: Add ID validation helper, use everywhere

```typescript
function parseId(input: string): number {
  const id = parseInt(input, 10);
  if (Number.isNaN(id) || id < 1) {
    console.error(chalk.red(`Invalid ID: "${input}" — must be a positive integer`));
    process.exit(1);
  }
  return id;
}
```

Replace all `parseInt(id)` calls in show (line 126), mark (line 175), touch (line 228).

#### 8. Use getEnv() consistently in tracker — lazy initialization
**File**: `tools/outreach/src/tracker.ts`
**Changes**: Replace module-level `process.env` with lazy `getEnv()` call inside each command action, NOT at module top level. This ensures `pnpm tracker --help` works even without a .env file.

```typescript
import { getEnv } from "./lib/env.js";

// Remove line 39: const DB_PATH = process.env.TRACKER_DB_PATH || "data/tracker.db";

// In each command action, get DB_PATH lazily:
.action((csvPath: string) => {
  const db = getDb(getEnv().TRACKER_DB_PATH);
  // ...
});
```

**Key design decision:** Lazy initialization means Commander can parse `--help` and `--version` without env validation firing. The `getEnv()` call only happens when an actual command runs.

### Tests (write alongside implementation — TDD):

#### Unit Tests:
- **env.ts quote stripping**: `KEY="value"` → `value`, `KEY='value'` → `value`, `KEY=value` → `value`, `KEY="val=ue"` → `val=ue`
- **parseId**: `"42"` → 42, `"abc"` → exits, `"-1"` → exits, `"0"` → exits
- **cost estimation**: Verify Sonnet vs Opus produce different costs for same token counts
- **cache key with model**: Verify different models produce different cache keys

### Success Criteria:

#### Automated Verification:
- [ ] `tsc --noEmit` passes
- [ ] Unit tests for env parsing pass (including values with embedded = signs)
- [ ] Unit tests for parseId pass
- [ ] Renaming `maxPages` → `maxItems` doesn't break any callers
- [ ] `pnpm tracker --help` works without .env file present

#### Manual Verification:
- [ ] Set `GITHUB_TOKEN="ghp_abc"` in .env.local (with quotes) — verify `getEnv()` returns `ghp_abc` without quotes
- [ ] Run `pnpm tracker show abc` — verify clear error message instead of silent failure
- [ ] Change `OPENER_MODEL` from sonnet to opus — verify cache miss (new key)

---

## Phase 5: Consumer UX Improvements

### Overview
Add pre-flight validation, dry-run mode, retry-failed workflow, structured run summaries, and discoverability features.

### Implementation:

#### 1. Pre-flight validation command with remediation guidance
**File**: `tools/outreach/src/check-env.ts` (NEW)
**Purpose**: Verify all credentials and config before starting expensive operations. Every failure includes specific remediation steps.

```typescript
import { existsSync, readdirSync } from "node:fs";
import chalk from "chalk";
import { getEnv } from "./lib/env.js";
import { getOctokit } from "./lib/github.js";
import AnthropicBedrock from "@anthropic-ai/bedrock-sdk";

async function main() {
  const isTTY = process.stdout.isTTY ?? false;
  const ok = isTTY ? chalk.green("✓") : "[OK]";
  const fail = isTTY ? chalk.red("✗") : "[FAIL]";
  const warn = isTTY ? chalk.yellow("⚠") : "[WARN]";

  console.log(isTTY ? chalk.bold("TinyOps Outreach v0.1.0 — Pre-flight check\n") : "TinyOps Outreach v0.1.0 — Pre-flight check\n");
  let allGood = true;

  // 1. Env validation
  try {
    getEnv();
    console.log(`  ${ok} Environment variables loaded`);
  } catch {
    console.log(`  ${fail} Environment validation failed`);
    console.log(`    → Create .env.local with required vars. See README.md for template.`);
    console.log(`    → Required: GITHUB_TOKEN`);
    console.log(`    → Optional: AWS_ACCESS_KEY_ID, AWS_SECRET_ACCESS_KEY, AWS_REGION`);
    allGood = false;
  }

  if (!allGood) {
    console.log(chalk.red.bold("\nFix environment first, then re-run pnpm check."));
    process.exit(1);
  }

  // 2. GitHub token
  try {
    const octokit = getOctokit();
    const { data: rateLimit } = await octokit.rateLimit.get();
    const remaining = rateLimit.rate.remaining;
    const resetAt = new Date(rateLimit.rate.reset * 1000).toLocaleTimeString();
    console.log(`  ${ok} GitHub token valid (${remaining} requests remaining, resets ${resetAt})`);

    if (remaining < 100) {
      console.log(`    ${warn} Low rate limit — consider waiting until ${resetAt}`);
    }
  } catch (err) {
    const msg = (err as Error).message;
    console.log(`  ${fail} GitHub token invalid: ${msg}`);
    if (msg.includes("401")) {
      console.log(`    → Token may be expired or revoked`);
      console.log(`    → Generate a new one: https://github.com/settings/tokens/new`);
      console.log(`    → Required scopes: read:user, read:org (for stargazer fetching)`);
    }
    console.log(`    → Set GITHUB_TOKEN in .env.local (without quotes)`);
    allGood = false;
  }

  // 3. AWS/Bedrock credentials
  try {
    const env = getEnv();
    const client = new AnthropicBedrock({ awsRegion: env.AWS_REGION });
    console.log(`  ${ok} AWS credentials configured (region: ${env.AWS_REGION})`);
    console.log(`    Model: ${env.OPENER_MODEL === "opus" ? "Claude Opus 4.7" : "Claude Sonnet 4.6"}`);
  } catch (err) {
    console.log(`  ${fail} AWS credentials error: ${(err as Error).message}`);
    console.log(`    → Set AWS_ACCESS_KEY_ID and AWS_SECRET_ACCESS_KEY in .env.local`);
    console.log(`    → Or configure AWS CLI: aws configure`);
    console.log(`    → Verify Bedrock model access in AWS Console → Bedrock → Model access`);
    allGood = false;
  }

  // 4. Cache directory
  if (existsSync("data/cache")) {
    const files = readdirSync("data/cache").filter((f) => f.endsWith(".json"));
    console.log(`  ${ok} Cache directory exists (${files.length} cached entries)`);
  } else {
    console.log(`  ${warn} Cache directory missing (will be created on first run)`);
  }

  // 5. Data directory
  if (existsSync("data")) {
    console.log(`  ${ok} Data directory exists`);
  } else {
    console.log(`  ${warn} Data directory missing (will be created on first run)`);
  }

  console.log();
  if (allGood) {
    console.log(isTTY ? chalk.green.bold("All checks passed. Ready to run.") : "All checks passed. Ready to run.");
  } else {
    console.log(isTTY ? chalk.red.bold("Some checks failed. Fix issues above before running.") : "Some checks failed. Fix issues above before running.");
    process.exit(1);
  }
}

main().catch((err) => {
  console.error("Check failed:", err);
  process.exit(1);
});
```

**Key design decisions:**
- Every failure includes: what went wrong, why, and how to fix it (with exact URLs/commands)
- TTY-aware: uses chalk colors in terminal, plain text markers in pipes/CI
- Low rate-limit warning prevents starting a 30-min run that will immediately hit limits

#### 2. Dry-run mode for generate-openers
**File**: `tools/outreach/src/generate-openers.ts`
**Changes**: Add `--dry-run` flag. References `modelId` and `PRICING` defined earlier in `main()`.

```typescript
const dryRun = process.argv.includes("--dry-run");

if (dryRun) {
  const isTTY = process.stdout.isTTY ?? false;
  console.log(isTTY ? chalk.bold("DRY RUN — no API calls will be made\n") : "DRY RUN — no API calls will be made\n");
  console.log(`Candidates: ${candidates.length}`);
  console.log(`Model: ${env.OPENER_MODEL} (${modelId})`);
  console.log(`Concurrency: 5`);

  const openerTtl = env.OPENER_CACHE_TTL_DAYS;
  const cachedCount = candidates.filter((c) => {
    const cacheKey = `opener:${env.OPENER_MODEL}:${c.login}`;
    return getCached<OutreachMessages>(cacheKey, openerTtl) !== null;
  }).length;

  console.log(`Already cached: ${cachedCount}`);
  console.log(`Would call API for: ${candidates.length - cachedCount}`);

  const rates = PRICING[modelId] || { input: 3, output: 15 };
  const estTokensPerCandidate = 800;
  const estOutputPerCandidate = 300;
  const apiCalls = candidates.length - cachedCount;
  const estCost = ((apiCalls * estTokensPerCandidate * rates.input + apiCalls * estOutputPerCandidate * rates.output) / 1_000_000).toFixed(2);
  console.log(`Estimated cost: ~$${estCost}`);
  console.log(`\nTop 3 candidates that would be processed:`);
  for (const c of candidates.slice(0, 3)) {
    console.log(`  ${c.login} (score: ${c.score}) — ${c.signals[0] || "no signal"}`);
  }
  return;
}
```

**Key design decision:** `openerTtl` uses `OPENER_CACHE_TTL_DAYS` (env-configurable, defaults to 30) — matches actual runtime behavior and addresses issue item about hardcoded TTL.

#### 3. Help text and discoverability for CLI flags
**File**: `tools/outreach/src/generate-openers.ts`
**Changes**: Add `--help` support so users can discover flags

```typescript
if (process.argv.includes("--help") || process.argv.includes("-h")) {
  console.log(`
Usage: pnpm openers [options]

Options:
  --dry-run        Show what would happen without making API calls
  --retry-failed   Re-process only candidates from data/failures.json
                   (takes priority over --resume if both specified)
  --resume         Skip candidates that already have cached openers
  --quiet          Only print errors and final summary
  --verbose        Print detailed per-candidate output
  -h, --help       Show this help message

Examples:
  pnpm openers --dry-run          # Preview cost and candidate count
  pnpm openers --retry-failed     # Retry only previous failures
  pnpm openers --resume           # Continue after Ctrl+C interrupt
`);
  process.exit(0);
}
```

Similarly for `mine-github.ts`:
```typescript
if (process.argv.includes("--help") || process.argv.includes("-h")) {
  console.log(`
Usage: pnpm mine [options]

Options:
  --limit <n>      Max stargazers per repo (default: from env MAX_STARGAZERS_PER_REPO)
  --quiet          Only print errors and final summary
  --verbose        Print detailed per-profile output
  -h, --help       Show this help message

Examples:
  pnpm mine --limit 500           # Fetch max 500 stargazers per repo
  pnpm mine --quiet               # Minimal output for scripting
`);
  process.exit(0);
}
```

#### 4. Enhanced run summary
**File**: `tools/outreach/src/generate-openers.ts`
**Changes**: Replace basic console.log summary with structured output

```typescript
const isTTY = process.stdout.isTTY ?? false;
const quiet = process.argv.includes("--quiet");

// After all tasks complete:
if (!quiet) {
  console.log(isTTY ? chalk.bold("\n--- Run Summary ---") : "\n--- Run Summary ---");
  console.log(`  Generated: ${generated} new`);
  console.log(`  Cached: ${cached} from cache`);
  if (failures.length > 0) {
    console.log(`  Failed: ${failures.length} (see data/failures.json)`);
  }
  console.log(`  Tokens: ${totalInput.toLocaleString()} in / ${totalOutput.toLocaleString()} out`);
  console.log(`  Cost: $${estimatedCost}`);
  console.log(`  Time: ${elapsed}s`);
  console.log(`  Output: data/outreach.csv (${rows.length} rows)`);

  // Output validation warning
  const suspiciousRows = rows.filter(
    (r) => !r.connection_request || r.connection_request.length < 20
  );
  if (suspiciousRows.length > 0) {
    console.log(`\n  WARNING: ${suspiciousRows.length} rows have suspiciously short/empty messages — review manually`);
  }

  // Suggest next steps
  if (failures.length > 0) {
    console.log(`\n  Next: pnpm openers --retry-failed  (to retry ${failures.length} failures)`);
  }
}
```

#### 5. Add --quiet and --verbose flags
**File**: `tools/outreach/src/generate-openers.ts` and `mine-github.ts`
**Changes**: Respect `--quiet` (errors + summary only) and `--verbose` (all per-candidate output)

```typescript
const quiet = process.argv.includes("--quiet");
const verbose = process.argv.includes("--verbose");

// Pass to ProgressTracker:
const progress = new ProgressTracker("Generating openers", candidates.length, { verbose });

// In the task loop:
if (cachedMessages) {
  messages = cachedMessages;
  progress.cache();
} else {
  try {
    const result = await generateOpeners(candidate);
    messages = result.messages;
    totalInput += result.inputTokens;
    totalOutput += result.outputTokens;
    const rates = PRICING[modelId] || { input: 3, output: 15 };
    const cost = (result.inputTokens * rates.input + result.outputTokens * rates.output) / 1_000_000;
    progress.success(cost); // Passes per-candidate cost to show running total
    setCache(cacheKey, messages);
  } catch (err) {
    // ... failure handling ...
    progress.fail();
    return;
  }
}

// Guard non-essential output:
if (!quiet) {
  console.log(`Generating openers for ${candidates.length} candidates...\n`);
}
```

#### 6. Add cleanup command for stale state files
**File**: `tools/outreach/src/clean.ts` (NEW)
**Purpose**: Remove all intermediate/state files from interrupted or abandoned runs

```typescript
import { existsSync, unlinkSync } from "node:fs";
import chalk from "chalk";

const STATE_FILES = [
  "data/outreach-partial.csv",
  "data/candidates-partial.json",
  "data/.mine-progress.json",
  "data/failures.json",
];

let removed = 0;
for (const file of STATE_FILES) {
  if (existsSync(file)) {
    unlinkSync(file);
    console.log(`  Removed ${file}`);
    removed++;
  }
}

if (removed === 0) {
  console.log(chalk.green("Nothing to clean — no state files found."));
} else {
  console.log(chalk.green(`\nCleaned ${removed} state file(s).`));
}
```

#### 7. Update package.json scripts
**File**: `tools/outreach/package.json`
**Changes**: Add check-env and clean scripts

```json
"scripts": {
  "check": "tsx src/check-env.ts",
  "clean": "tsx src/clean.ts",
  "mine": "tsx src/mine-github.ts",
  "openers": "tsx src/generate-openers.ts",
  "tracker": "tsx src/tracker.ts"
}
```

### Tests (write alongside implementation — TDD):

#### Unit Tests:
- **check-env.ts**: Mock valid/invalid env — verify exit codes and remediation messages present
- **dry-run mode**: Verify no API calls made, verify cost estimate uses env-configured TTL
- **output validation**: Verify suspicious rows are flagged when messages < 20 chars
- **--help flags**: Verify help text printed and exit code 0

#### Integration Tests:
- **Full pipeline**: `pnpm check` → `pnpm openers --dry-run` → `pnpm openers` → verify outputs
- **TTY vs non-TTY**: Verify output is readable when piped to file (no ANSI escape codes)

### Success Criteria:

#### Automated Verification:
- [ ] `tsc --noEmit` passes
- [ ] `pnpm check` exits 0 with valid env
- [ ] `pnpm openers --dry-run` exits 0 without making API calls
- [ ] `pnpm openers --retry-failed` only processes logins from failures.json
- [ ] `pnpm openers --help` prints usage and exits 0
- [ ] `pnpm mine --help` prints usage and exits 0
- [ ] Output piped to file contains no ANSI escape codes (NO_COLOR=1)

#### Manual Verification:
- [ ] Run `pnpm check` with missing GITHUB_TOKEN — verify clear error with remediation URL
- [ ] Run `pnpm openers --dry-run` — verify cost estimate and candidate preview shown
- [ ] Run full pipeline end-to-end — verify structured summary
- [ ] Verify progress output updates in-place in terminal (no 15 lines of noise)
- [ ] Run with `--quiet` — verify only errors and final summary shown

---

## Testing Strategy

Tests are integrated into each phase above (TDD). Summary:

| Phase | Unit Tests | Integration Tests |
|-------|-----------|-------------------|
| 1 | retry.ts, signals.ts, progress.ts | — |
| 2 | anthropic retry, extractTwitter, failures separation | Full opener run with mock |
| 3 | cache collision + legacy compat, github retry cap | mine-github batching, resume mode, interrupt recovery |
| 4 | env quote strip, parseId, cost calc, cache key | tracker --help without env |
| 5 | check-env, dry-run, output validation, --help | Full pipeline e2e, TTY/non-TTY output |

Test file location: `tools/outreach/src/__tests__/` (create directory)

Framework: Use Node's built-in `node:test` + `node:assert` (no additional dependency needed).

## Performance Considerations

- **Batched processing** (Phase 3) caps memory at ~100 concurrent profile objects instead of 6000+
- **Full SHA-256 hash** (Phase 3) increases cache filename length (64 chars vs 16) but eliminates collision risk
- **Cache migration** (Phase 3) is transparent — no thundering herd. Old entries are orphaned files that simply aren't found by the new path function. Cache rebuilds organically as items are re-fetched.
- **Retry backoff** (Phase 2) adds max 7s latency per failed candidate (1s + 2s + 4s) — acceptable for data integrity
- **Progress tracking** (Phase 5) in TTY mode uses `\r` (single line update) — zero scroll pollution
- **Signal handlers** (Phase 3) add zero runtime cost — only fire on actual SIGINT
- **stdout flush before exit** (Phase 1) adds negligible latency on shutdown (only matters during SIGINT)

## Quality Rules Compliance

| Rule | Relevant? | How Satisfied |
|------|-----------|---------------|
| QR-001: No sequential loop updates | No | No DB updates in loops — this is a CLI tool writing to files |
| QR-002: All queries must have limits | Yes | Tracker queries already have `LIMIT ?` — verified in search (LIMIT 20), queue (LIMIT ?) |
| QR-003: No raw parseInt | Yes | Phase 4 replaces all `parseInt(id)` with validated `parseId()` helper |
| QR-005: Rate limiting fail closed | No | N/A — no rate limiting in this tool (it's a client, not a server) |
| QR-009: Fire-and-forget must log errors | Yes | Phase 1 signals.ts logs cleanup errors. Phase 2 ensures API failures are logged and recorded, never swallowed. |
| QR-010: Loops/waits must have timeouts | Yes | Phase 3 caps GitHub secondary rate limit at 5 retries. Phase 2 caps API retry at 3 attempts. |
| QR-013: Use centralized config | Yes | Phase 4 replaces `process.env.TRACKER_DB_PATH` with lazy `getEnv().TRACKER_DB_PATH` |

## ESLint Rules Compliance

The `tools/outreach/` directory is NOT part of `apps/api` and does not run through the custom ESLint rules. However, we follow the same principles:

| Pattern | Status | Notes |
|---------|--------|-------|
| `parseInt` without validation | Fixed in Phase 4 | `parseId()` validates and exits on NaN |
| `process.env` direct access | Fixed in Phase 4 | Replaced with lazy `getEnv()` (except `EXTRA_KNOWN_ORGS` which is an optional override read at function call time) |
| Empty catch | Fixed in Phase 1 | signals.ts logs cleanup errors instead of swallowing |
| `await` in loop | Acceptable | `for` loop in mine-github processes batches sequentially for rate-limit compliance |

## Changelog

**Include entry:** No
**Reason:** This is an internal dev tool (`tools/outreach/`), not user-facing product functionality. No changelog entry needed.

## Migration Notes

- **Cache format change** (Phase 3): Hash function changes from 16-char truncated to full 64-char hex. Old cache files (with 16-char hash names) are simply not found by the new `getCachePath()` function — they're harmless orphans. New entries are written with full hashes. The `getCached()` function also handles legacy format entries (bare JSON without `key` wrapper) gracefully — serves them as valid but upgrades them on next `setCache()`. No thundering herd risk.
- **Failures file** (Phase 2): New `data/failures.json` file created on failures. Consumed by `--retry-failed`.
- **Partial files** (Phase 3): New `data/outreach-partial.csv` and `data/candidates-partial.json` written on interrupt. Cleaned up automatically on next successful complete run.
- **Progress state** (Phase 3): New `data/.mine-progress.json` tracks processed logins for interrupt recovery. Cleaned up on successful completion.

## References

- Original issue: GitHub issue #561
- Source files: `tools/outreach/src/**/*.ts`
- Quality rules: `docs/context/quality-rules.md`
