import { writeFileSync, mkdirSync, existsSync, renameSync } from "node:fs";
import pLimit from "p-limit";
import { stringify } from "csv-stringify/sync";
import { getEnv } from "./lib/env.js";
import { fetchStargazers, fetchProfile, fetchTopRepos } from "./lib/github.js";
import { scoreCandidate, isMegacorp, isGovernment, isCompetitor, isSoloDev } from "./lib/scoring.js";
import type { Candidate, CandidateOutput } from "./types.js";

function extractTwitter(bio: string | null, blog: string | null, twitterUsername: string | null): string | null {
  if (twitterUsername) return `https://x.com/${twitterUsername}`;

  const sources = [bio, blog].filter(Boolean).join(" ");
  const xMatch = sources.match(/(?:twitter\.com|x\.com)\/(\w+)/i);
  if (xMatch) return `https://x.com/${xMatch[1]}`;

  if (bio) {
    const atMatch = bio.match(/@(\w{2,15})\b/);
    if (atMatch && !atMatch[1].match(/^(gmail|yahoo|hotmail|outlook|hey)$/i)) {
      return `https://x.com/${atMatch[1]}`;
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

async function main() {
  const startTime = Date.now();
  const env = getEnv();
  const repos = env.COMPETITOR_REPOS.split(",").map((r) => r.trim());

  const limitFlag = process.argv.find((a) => a.startsWith("--limit"));
  const limitValue = limitFlag
    ? parseInt(process.argv[process.argv.indexOf(limitFlag) + 1] || limitFlag.split("=")[1] || "", 10)
    : NaN;
  const maxStargazers = Number.isNaN(limitValue) ? env.MAX_STARGAZERS_PER_REPO : limitValue;

  console.log(`Mining stargazers from ${repos.length} repos (max ${maxStargazers} per repo)\n`);

  // Step 1: Fetch all stargazers
  const stargazerMap = new Map<string, Set<string>>();

  for (const repoFullName of repos) {
    const [owner, repo] = repoFullName.split("/");
    console.log(`Fetching stargazers for ${repoFullName}...`);
    const stargazers = await fetchStargazers(owner, repo, maxStargazers);
    console.log(`  Found ${stargazers.length} stargazers`);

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

  const totalStargazers = stargazerMap.size;
  console.log(`\nTotal unique stargazers: ${totalStargazers}`);
  console.log(`Fetching profiles and filtering...\n`);

  // Step 2: Fetch profiles and filter
  const limit = pLimit(10);
  const candidates: Candidate[] = [];
  let processed = 0;
  let filtered = 0;

  const logins = Array.from(stargazerMap.keys());
  const tasks = logins.map((login) =>
    limit(async () => {
      const profile = await fetchProfile(login);
      processed++;

      if (!profile) {
        filtered++;
        return;
      }

      if (shouldFilter(profile)) {
        filtered++;
        if (processed % 50 === 0) {
          console.log(`[${processed}/${totalStargazers}] Processed (${candidates.length} candidates so far)`);
        }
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

      if (processed % 50 === 0) {
        console.log(
          `[${processed}/${totalStargazers}] Fetched ${profile.login} (score: ${score})`
        );
      }
    })
  );

  await Promise.all(tasks);

  // Sort by score descending
  candidates.sort((a, b) => b.score - a.score);

  console.log(`\nDone processing.`);
  console.log(`  Total stargazers: ${totalStargazers}`);
  console.log(`  Filtered out: ${filtered}`);
  console.log(`  Candidates: ${candidates.length}`);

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

  const elapsed = ((Date.now() - startTime) / 1000).toFixed(1);
  console.log(`\nOutput written to data/candidates.json and data/candidates.csv`);
  console.log(`Run time: ${elapsed}s`);

  // Validation checkpoint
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

main().catch((err) => {
  console.error("Fatal error:", err);
  process.exit(1);
});
