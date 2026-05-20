import { writeFileSync, readFileSync, mkdirSync, existsSync, renameSync, unlinkSync } from "node:fs";
import pLimit from "p-limit";
import { stringify } from "csv-stringify/sync";
import { getEnv } from "./lib/env.js";
import { installSignalHandlers, onShutdown, isInterrupted } from "./lib/signals.js";
import { fetchStargazers, fetchProfile, fetchTopRepos } from "./lib/github.js";
import { scoreCandidate, isMegacorp, isGovernment, isCompetitor, isSoloDev } from "./lib/scoring.js";
import type { Candidate, CandidateOutput } from "./types.js";

const KNOWN_ORGS = new Set([
  "stripe", "vercel", "github", "google", "microsoft", "meta", "facebook",
  "amazon", "aws", "apple", "netflix", "uber", "airbnb", "shopify", "figma",
  "linear", "notion", "slack", "discord", "spotify", "twitter", "x",
  "angular", "reactjs", "vuejs", "nodejs", "golang", "rust-lang",
  "kubernetes", "docker", "hashicorp", "datadog", "grafana", "elastic",
  "mongodb", "postgresql", "redis", "supabase", "firebase", "cloudflare",
  "fly-io", "railway", "render", "planetscale", "prisma", "drizzle-team",
  "tailwindlabs", "shadcn", "radix-ui", "nextjs", "svelte", "remix-run",
]);

const EMAIL_PROVIDERS = new Set([
  "gmail", "yahoo", "hotmail", "outlook", "hey", "proton",
]);

// Extend known orgs via env var
const extraOrgs = process.env.EXTRA_KNOWN_ORGS;
if (extraOrgs) {
  for (const org of extraOrgs.split(",").map((o) => o.trim().toLowerCase())) {
    if (org) KNOWN_ORGS.add(org);
  }
}

const BATCH_SIZE = 100;
const PROGRESS_FILE = "data/.mine-progress.json";
const PARTIAL_FILE = "data/candidates-partial.json";

function extractTwitter(bio: string | null, blog: string | null, twitterUsername: string | null): string | null {
  // Priority 1: twitterUsername field from GitHub profile
  if (twitterUsername) return `https://x.com/${twitterUsername}`;

  // Priority 2: twitter.com/x.com URL in bio or blog
  const sources = [bio, blog].filter(Boolean).join(" ");
  const xMatch = sources.match(/(?:twitter\.com|x\.com)\/(\w+)/i);
  if (xMatch) return `https://x.com/${xMatch[1]}`;

  // Priority 3: @mention NOT in known orgs or email providers
  if (bio) {
    const atMatch = bio.match(/@(\w{2,15})\b/);
    if (atMatch) {
      const handle = atMatch[1].toLowerCase();
      if (!KNOWN_ORGS.has(handle) && !EMAIL_PROVIDERS.has(handle)) {
        return `https://x.com/${atMatch[1]}`;
      }
    }
  }
  return null;
}

function extractLinkedin(bio: string | null, blog: string | null): string | null {
  const sources = [bio, blog].filter(Boolean).join(" ");
  const match = sources.match(/linkedin\.com\/in\/([a-zA-Z0-9_-]+)/i);
  return match ? `https://linkedin.com/in/${match[1]}` : null;
}

function isInactive(updatedAt: string): boolean {
  const twelveMonthsAgo = Date.now() - 365 * 24 * 60 * 60 * 1000;
  return new Date(updatedAt).getTime() < twelveMonthsAgo;
}

function shouldFilter(profile: {
  login: string;
  bio: string | null;
  company: string | null;
  followers: number;
  updated_at: string;
  type?: string;
}): boolean {
  if (profile.login.includes("[bot]")) return true;
  if (profile.bio && /\bbot\b/i.test(profile.bio)) return true;
  if (profile.followers < 5) return true;
  if (!profile.bio && !profile.company) return true;
  if (isMegacorp(profile.company)) return true;
  if (isGovernment(profile.company, profile.bio)) return true;
  if (isCompetitor(profile.company)) return true;
  if (isSoloDev(profile.company, profile.login)) return true;
  if (isInactive(profile.updated_at)) return true;
  return false;
}

function printUsage(): void {
  console.log(`
Usage: mine-github [options]

Mine GitHub stargazers from competitor repos and generate candidate lists.

Options:
  --limit <n>     Max stargazers to fetch per repo (default: from env MAX_STARGAZERS_PER_REPO)
  --quiet         Suppress non-essential output
  --verbose       Show detailed progress for each profile
  --help, -h      Show this help message

Examples:
  npx tsx src/mine-github.ts
  npx tsx src/mine-github.ts --limit 500
  npx tsx src/mine-github.ts --quiet
  npx tsx src/mine-github.ts --verbose --limit 200

Environment:
  GITHUB_TOKEN             Required. GitHub personal access token.
  COMPETITOR_REPOS         Comma-separated list of owner/repo to mine.
  MAX_STARGAZERS_PER_REPO  Default limit per repo (default: 1000).
  EXTRA_KNOWN_ORGS         Comma-separated orgs to add to the Twitter denylist.
`);
}

interface ProgressState {
  processedLogins: string[];
  candidates: Candidate[];
  sourceRepos: string[];
  totalStargazers: number;
}

function loadProgressState(): ProgressState | null {
  try {
    if (!existsSync(PROGRESS_FILE)) return null;
    const raw = readFileSync(PROGRESS_FILE, "utf-8");
    const state = JSON.parse(raw) as ProgressState;
    if (!Array.isArray(state.processedLogins) || !Array.isArray(state.candidates)) {
      return null;
    }
    return state;
  } catch {
    // Corrupted file, ignore
    return null;
  }
}

function saveProgressState(state: ProgressState): void {
  if (!existsSync("data")) mkdirSync("data", { recursive: true });
  writeFileSync(PROGRESS_FILE, JSON.stringify(state, null, 2));
}

function cleanupProgressFile(): void {
  try {
    if (existsSync(PROGRESS_FILE)) unlinkSync(PROGRESS_FILE);
  } catch {
    // Best effort
  }
  try {
    if (existsSync(PARTIAL_FILE)) unlinkSync(PARTIAL_FILE);
  } catch {
    // Best effort
  }
}

async function main() {
  // --help / -h
  if (process.argv.includes("--help") || process.argv.includes("-h")) {
    printUsage();
    process.exit(0);
  }

  // --quiet and --verbose flags
  const quiet = process.argv.includes("--quiet");
  const verbose = process.argv.includes("--verbose");

  // Install signal handlers for graceful shutdown
  installSignalHandlers();

  const startTime = Date.now();
  const env = getEnv();
  const repos = env.COMPETITOR_REPOS.split(",").map((r) => r.trim());

  const limitFlag = process.argv.find((a) => a.startsWith("--limit"));
  const limitValue = limitFlag
    ? parseInt(process.argv[process.argv.indexOf(limitFlag) + 1] || limitFlag.split("=")[1] || "", 10)
    : NaN;
  const maxStargazers = Number.isNaN(limitValue) ? env.MAX_STARGAZERS_PER_REPO : limitValue;

  if (!quiet) console.log(`Mining stargazers from ${repos.length} repos (max ${maxStargazers} per repo)\n`);

  // Track processed logins for progress saving
  const processedLogins = new Set<string>();
  const inFlightLogins = new Set<string>();
  const candidates: Candidate[] = [];

  // Check for resume state
  const resumeState = loadProgressState();
  if (resumeState) {
    for (const login of resumeState.processedLogins) {
      processedLogins.add(login);
    }
    candidates.push(...resumeState.candidates);
    if (!quiet) console.log(`Resuming from progress file: ${processedLogins.size} already processed, ${candidates.length} candidates found\n`);
  }

  // Register shutdown handler
  onShutdown(() => {
    // Save partial candidates
    if (!existsSync("data")) mkdirSync("data", { recursive: true });

    // Include in-flight as not processed (they may be incomplete)
    const allProcessed = Array.from(processedLogins);

    const partialOutput: CandidateOutput = {
      generatedAt: new Date().toISOString(),
      sourceRepos: repos,
      totalStargazers: 0,
      totalCandidates: candidates.length,
      candidates: [...candidates].sort((a, b) => b.score - a.score),
    };
    writeFileSync(PARTIAL_FILE, JSON.stringify(partialOutput, null, 2));

    const progressState: ProgressState = {
      processedLogins: allProcessed,
      candidates,
      sourceRepos: repos,
      totalStargazers: 0,
    };
    saveProgressState(progressState);

    console.log(`Saved ${candidates.length} candidates to ${PARTIAL_FILE}`);
    console.log(`Progress saved to ${PROGRESS_FILE} (${allProcessed.length} processed)`);
  });

  // Step 1: Fetch all stargazers
  const stargazerMap = new Map<string, Set<string>>();

  for (const repoFullName of repos) {
    if (isInterrupted()) break;

    const [owner, repo] = repoFullName.split("/");
    if (!quiet) console.log(`Fetching stargazers for ${repoFullName}...`);
    const stargazers = await fetchStargazers(owner, repo, maxStargazers);
    if (!quiet) console.log(`  Found ${stargazers.length} stargazers`);

    for (const user of stargazers) {
      if (user.type !== "User") continue;
      const existing = stargazerMap.get(user.login);
      if (existing) {
        existing.add(repoFullName);
      } else {
        stargazerMap.set(user.login, new Set([repoFullName]));
      }
    }
  }

  if (isInterrupted()) return;

  const totalStargazers = stargazerMap.size;
  if (!quiet) {
    console.log(`\nTotal unique stargazers: ${totalStargazers}`);
    console.log(`Fetching profiles and filtering...\n`);
  }

  // Step 2: Fetch profiles and filter (batched)
  const limit = pLimit(10);
  let processed = 0;
  let filtered = 0;

  const logins = Array.from(stargazerMap.keys());

  // Process in batches of BATCH_SIZE
  for (let batchStart = 0; batchStart < logins.length; batchStart += BATCH_SIZE) {
    if (isInterrupted()) break;

    const batch = logins.slice(batchStart, batchStart + BATCH_SIZE);
    const tasks = batch.map((login) =>
      limit(async () => {
        if (isInterrupted()) return;

        // Skip already-processed logins (from resume state)
        if (processedLogins.has(login)) {
          processed++;
          return;
        }

        inFlightLogins.add(login);

        const profile = await fetchProfile(login);
        processed++;

        if (!profile) {
          filtered++;
          inFlightLogins.delete(login);
          processedLogins.add(login);
          return;
        }

        if (shouldFilter(profile)) {
          filtered++;
          if (!quiet && processed % 50 === 0) {
            console.log(`[${processed}/${totalStargazers}] Processed (${candidates.length} candidates so far)`);
          }
          inFlightLogins.delete(login);
          processedLogins.add(login);
          return;
        }

        const topRepos = await fetchTopRepos(login);
        const starredRepos = Array.from(stargazerMap.get(login) || []);
        const twitterUrl = extractTwitter(profile.bio, profile.blog, profile.twitter_username);
        const linkedinUrl = extractLinkedin(profile.bio, profile.blog);

        const candidateBase = {
          login: profile.login,
          name: profile.name,
          bio: profile.bio,
          company: profile.company,
          location: profile.location,
          blog: profile.blog,
          email: profile.email,
          followers: profile.followers,
          publicRepos: profile.public_repos,
          hireable: profile.hireable,
          createdAt: profile.created_at,
          updatedAt: profile.updated_at,
          starredRepos,
          topRepos: topRepos.map((r) => ({
            name: r.name,
            stars: r.stargazers_count,
            description: r.description,
          })),
          twitterUrl,
          linkedinUrl,
          githubUrl: `https://github.com/${profile.login}`,
        };

        const { score, signals } = scoreCandidate(candidateBase);
        candidates.push({ ...candidateBase, score, signals });

        if (verbose || (!quiet && processed % 50 === 0)) {
          console.log(
            `[${processed}/${totalStargazers}] Fetched ${profile.login} (score: ${score})`
          );
        }

        inFlightLogins.delete(login);
        processedLogins.add(login);
      })
    );

    await Promise.all(tasks);
  }

  if (isInterrupted()) return;

  // Sort by score descending
  candidates.sort((a, b) => b.score - a.score);

  if (!quiet) {
    console.log(`\nDone processing.`);
    console.log(`  Total stargazers: ${totalStargazers}`);
    console.log(`  Filtered out: ${filtered}`);
    console.log(`  Candidates: ${candidates.length}`);
  }

  // Step 3: Write output
  if (!existsSync("data")) mkdirSync("data", { recursive: true });

  const output: CandidateOutput = {
    generatedAt: new Date().toISOString(),
    sourceRepos: repos,
    totalStargazers,
    totalCandidates: candidates.length,
    candidates,
  };

  writeFileSync("data/candidates.json.tmp", JSON.stringify(output, null, 2));
  renameSync("data/candidates.json.tmp", "data/candidates.json");

  const csvRows = candidates.map((c) => ({
    name: c.name || "",
    login: c.login,
    company: c.company || "",
    location: c.location || "",
    score: c.score,
    top_signals: c.signals.slice(0, 3).join("; "),
    github_url: c.githubUrl,
    twitter_url: c.twitterUrl || "",
    linkedin_url: c.linkedinUrl || "",
    email: c.email || "",
    top_repo: c.topRepos[0]?.name || "",
    bio_excerpt: (c.bio || "").slice(0, 120),
  }));

  const csv = stringify(csvRows, { header: true });
  writeFileSync("data/candidates.csv.tmp", csv);
  renameSync("data/candidates.csv.tmp", "data/candidates.csv");

  // Clean up progress file on successful completion
  cleanupProgressFile();

  const elapsed = ((Date.now() - startTime) / 1000).toFixed(1);
  if (!quiet) {
    console.log(`\nOutput written to data/candidates.json and data/candidates.csv`);
    console.log(`Run time: ${elapsed}s`);
  }

  // Validation checkpoint
  if (!quiet) {
    console.log(`\n--- Validation Checkpoint ---`);
    console.log(`Total stargazers fetched: ${totalStargazers}`);
    console.log(`Total candidates after filtering: ${candidates.length}`);
    console.log(`\nTop 5 candidates:`);
    for (const c of candidates.slice(0, 5)) {
      console.log(`  ${c.login} | ${c.name || "—"} | ${c.company || "—"} | score: ${c.score} | ${c.signals.join(", ")}`);
    }
    console.log(`\nBottom 5 candidates:`);
    for (const c of candidates.slice(-5)) {
      console.log(`  ${c.login} | ${c.name || "—"} | ${c.company || "—"} | score: ${c.score} | ${c.signals.join(", ")}`);
    }
  }
}

main().catch((err) => {
  console.error("Fatal error:", err);
  process.exit(1);
});
