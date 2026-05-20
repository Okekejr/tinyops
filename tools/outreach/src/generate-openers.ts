import {
  readFileSync,
  writeFileSync,
  existsSync,
  mkdirSync,
  unlinkSync,
} from "node:fs";
import pLimit from "p-limit";
import chalk from "chalk";
import { stringify } from "csv-stringify/sync";
import { getEnv } from "./lib/env.js";
import { generateOpeners } from "./lib/anthropic.js";
import { getCached, setCache } from "./lib/cache.js";
import { installSignalHandlers, onShutdown, isInterrupted } from "./lib/signals.js";
import { ProgressTracker } from "./lib/progress.js";
import type { Candidate, CandidateOutput, OutreachMessages } from "./types.js";

type FailedCandidate = {
  login: string;
  error: string;
  timestamp: string;
};

async function main() {
  // --help flag
  const args = process.argv.slice(2);
  if (args.includes("--help") || args.includes("-h")) {
    console.log(`Usage: pnpm openers [options]

Generate personalized outreach openers for mined candidates.

Options:
  --dry-run        Show what would be generated without calling the API
  --retry-failed   Only retry candidates that previously failed
  --resume         Skip candidates that already have cached openers
  --quiet          Suppress non-essential output
  --verbose        Show detailed progress for each candidate

Examples:
  pnpm openers                    Generate openers for all candidates
  pnpm openers --dry-run          Preview candidates and estimated cost
  pnpm openers --retry-failed     Retry only previously failed candidates
  pnpm openers --resume           Resume from where you left off
  pnpm openers --quiet            Minimal output
`);
    process.exit(0);
  }

  const startTime = Date.now();

  const PRICING: Record<string, { input: number; output: number }> = {
    "us.anthropic.claude-sonnet-4-6": { input: 3, output: 15 },
    "us.anthropic.claude-opus-4-7": { input: 15, output: 75 },
  };

  const env = getEnv();
  const modelId =
    env.OPENER_MODEL === "opus"
      ? "us.anthropic.claude-opus-4-7"
      : "us.anthropic.claude-sonnet-4-6";

  // Parse flags
  const dryRun = args.includes("--dry-run");
  const retryFailed = args.includes("--retry-failed");
  const resume = args.includes("--resume");
  const quiet = args.includes("--quiet");
  const verbose = args.includes("--verbose");

  if (!existsSync("data/candidates.json")) {
    console.error("data/candidates.json not found. Run `pnpm mine` first.");
    process.exit(1);
  }

  const raw = readFileSync("data/candidates.json", "utf-8");
  const output: CandidateOutput = JSON.parse(raw);
  let candidates = output.candidates;

  // --retry-failed: filter to only previously failed candidates
  if (retryFailed && existsSync("data/failures.json")) {
    const failuresRaw = readFileSync("data/failures.json", "utf-8");
    const previousFailures: FailedCandidate[] = JSON.parse(failuresRaw);
    const failedLogins = new Set(previousFailures.map((f) => f.login));
    candidates = candidates.filter((c) => failedLogins.has(c.login));
    if (!quiet) {
      console.log(`Retrying ${candidates.length} previously failed candidates.\n`);
    }
  } else if (resume) {
    // --resume: filter to candidates without cached openers
    candidates = candidates.filter((c) => {
      const cacheKey = `opener:${env.OPENER_MODEL}:${c.login}`;
      return !getCached<OutreachMessages>(cacheKey, env.OPENER_CACHE_TTL_DAYS);
    });
    if (!quiet) {
      console.log(`Resuming: ${candidates.length} candidates remaining.\n`);
    }
  }

  // --dry-run: preview and exit
  if (dryRun) {
    const totalCandidates = output.candidates.length;
    const cachedCount = totalCandidates - candidates.length;
    // Rough estimate: ~800 input tokens, ~400 output tokens per candidate
    const estInputTokens = candidates.length * 800;
    const estOutputTokens = candidates.length * 400;
    const rates = PRICING[modelId];
    const estCost =
      (estInputTokens * rates.input + estOutputTokens * rates.output) / 1_000_000;

    console.log(chalk.bold("Dry run summary:\n"));
    console.log(`  Model:        ${modelId}`);
    console.log(`  Candidates:   ${candidates.length} to generate`);
    console.log(`  Cached:       ${cachedCount} (TTL: ${env.OPENER_CACHE_TTL_DAYS}d)`);
    console.log(`  Est. cost:    $${estCost.toFixed(2)}`);
    console.log(`\n  Top 3 candidates:`);
    for (const c of candidates.slice(0, 3)) {
      console.log(`    - ${c.login} (score: ${c.score}, signals: ${c.signals[0] || "none"})`);
    }
    return;
  }

  if (!quiet) {
    console.log(`Generating openers for ${candidates.length} candidates...\n`);
  }

  // Install signal handlers for graceful shutdown
  installSignalHandlers();

  const limit = pLimit(5);
  let totalInput = 0;
  let totalOutput = 0;
  const failures: FailedCandidate[] = [];

  type OutreachRow = {
    name: string;
    login: string;
    github_url: string;
    linkedin_url: string;
    twitter_url: string;
    company: string;
    score: number;
    top_signal: string;
    connection_request: string;
    github_message: string;
    followup_dm: string;
  };

  const rows: OutreachRow[] = [];

  // Progress tracking
  const progress = new ProgressTracker("Openers", candidates.length, { verbose });

  // Register shutdown handler to save partial progress
  onShutdown(() => {
    if (rows.length > 0) {
      const sortedRows = [...rows].sort((a, b) => b.score - a.score);
      if (!existsSync("data")) mkdirSync("data", { recursive: true });
      const csv = stringify(sortedRows, { header: true });
      writeFileSync("data/outreach-partial.csv", csv);
      console.log(`  Saved ${rows.length} rows to data/outreach-partial.csv`);
    }
    if (failures.length > 0) {
      writeFileSync("data/failures.json", JSON.stringify(failures, null, 2));
      console.log(`  Saved ${failures.length} failures to data/failures.json`);
    }
  });

  const tasks = candidates.map((candidate) =>
    limit(async () => {
      if (isInterrupted()) return;

      const cacheKey = `opener:${env.OPENER_MODEL}:${candidate.login}`;
      const cachedMessages = getCached<OutreachMessages>(
        cacheKey,
        env.OPENER_CACHE_TTL_DAYS
      );

      let messages: OutreachMessages;

      if (cachedMessages) {
        messages = cachedMessages;
        progress.cache();
      } else {
        try {
          const result = await generateOpeners(candidate);
          messages = result.messages;
          totalInput += result.inputTokens;
          totalOutput += result.outputTokens;
          setCache(cacheKey, messages);

          // Calculate per-candidate cost
          const rates = PRICING[modelId];
          const candidateCost =
            (result.inputTokens * rates.input +
              result.outputTokens * rates.output) /
            1_000_000;
          progress.success(candidateCost);
        } catch (err) {
          const errorMessage = (err as Error).message;
          if (!quiet) {
            console.error(
              `\n  ${chalk.red("Error")} for ${candidate.login}: ${errorMessage}`
            );
          }
          failures.push({
            login: candidate.login,
            error: errorMessage,
            timestamp: new Date().toISOString(),
          });
          progress.fail();
          return;
        }
      }

      rows.push({
        name: candidate.name || "",
        login: candidate.login,
        github_url: candidate.githubUrl,
        linkedin_url: candidate.linkedinUrl || "",
        twitter_url: candidate.twitterUrl || "",
        company: candidate.company || "",
        score: candidate.score,
        top_signal: candidate.signals[0] || "",
        connection_request: messages.connection_request,
        github_message: messages.github_message,
        followup_dm: messages.followup_dm,
      });
    })
  );

  await Promise.all(tasks);

  // Sort rows by score descending
  rows.sort((a, b) => b.score - a.score);

  if (!existsSync("data")) mkdirSync("data", { recursive: true });
  const csv = stringify(rows, { header: true });
  writeFileSync("data/outreach.csv", csv);

  // Save failures if any
  if (failures.length > 0) {
    writeFileSync("data/failures.json", JSON.stringify(failures, null, 2));
  }

  // Cleanup partial file on success (not interrupted)
  if (!isInterrupted() && existsSync("data/outreach-partial.csv")) {
    unlinkSync("data/outreach-partial.csv");
  }

  // Enhanced summary
  const elapsed = ((Date.now() - startTime) / 1000).toFixed(1);
  const rates = PRICING[modelId];
  const estimatedCost =
    (totalInput * rates.input + totalOutput * rates.output) / 1_000_000;
  const { succeeded, cached, failed } = progress.summary();

  if (!quiet) {
    console.log(chalk.bold("\nSummary"));
    console.log(`  Generated: ${chalk.green(`${succeeded} new`)}, ${chalk.cyan(`${cached} cached`)}`);
    if (failed > 0) {
      console.log(`  Failed:    ${chalk.red(`${failed}`)}`);
    }
    console.log(
      `  Tokens:    ${totalInput.toLocaleString()} input, ${totalOutput.toLocaleString()} output`
    );
    console.log(`  Cost:      $${estimatedCost.toFixed(4)} (${modelId})`);
    console.log(`  Time:      ${elapsed}s`);
    console.log(`  Output:    data/outreach.csv (${rows.length} rows)`);

    // Suspicious row warnings
    const emptyMessages = rows.filter(
      (r) => !r.connection_request && !r.github_message && !r.followup_dm
    );
    if (emptyMessages.length > 0) {
      console.log(
        `\n  ${chalk.yellow("Warning:")} ${emptyMessages.length} row(s) have empty messages`
      );
    }

    // Next steps
    console.log(chalk.dim("\nNext steps:"));
    if (failed > 0) {
      console.log(chalk.dim("  pnpm openers --retry-failed   Retry failed candidates"));
    }
    console.log(chalk.dim("  pnpm tracker import            Import into tracker DB"));
  }
}

main().catch((err) => {
  console.error("Fatal error:", err);
  process.exit(1);
});
