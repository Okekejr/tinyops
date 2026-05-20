import { readFileSync, writeFileSync, existsSync, mkdirSync } from "node:fs";
import pLimit from "p-limit";
import { stringify } from "csv-stringify/sync";
import { getEnv } from "./lib/env.js";
import { generateOpeners } from "./lib/anthropic.js";
import { getCached, setCache } from "./lib/cache.js";
import type { Candidate, CandidateOutput, OutreachMessages } from "./types.js";

async function main() {
  const startTime = Date.now();
  getEnv();

  if (!existsSync("data/candidates.json")) {
    console.error("data/candidates.json not found. Run `pnpm mine` first.");
    process.exit(1);
  }

  const raw = readFileSync("data/candidates.json", "utf-8");
  const output: CandidateOutput = JSON.parse(raw);
  const candidates = output.candidates;

  console.log(`Generating openers for ${candidates.length} candidates...\n`);

  const limit = pLimit(5);
  let totalInput = 0;
  let totalOutput = 0;
  let generated = 0;
  let cached = 0;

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

  const tasks = candidates.map((candidate) =>
    limit(async () => {
      const cacheKey = `opener:${candidate.login}`;
      const cachedMessages = getCached<OutreachMessages>(cacheKey, 30);

      let messages: OutreachMessages;

      if (cachedMessages) {
        messages = cachedMessages;
        cached++;
      } else {
        try {
          const result = await generateOpeners(candidate);
          messages = result.messages;
          totalInput += result.inputTokens;
          totalOutput += result.outputTokens;
          setCache(cacheKey, messages);
          generated++;
        } catch (err) {
          console.error(`  Error for ${candidate.login}: ${(err as Error).message}`);
          messages = {
            connection_request: "",
            github_message: "",
            followup_dm: "",
          };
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

      const total = generated + cached;
      if (total % 10 === 0) {
        console.log(`[${total}/${candidates.length}] Generated (${generated} new, ${cached} cached)`);
      }
    })
  );

  await Promise.all(tasks);

  // Sort rows by score descending
  rows.sort((a, b) => b.score - a.score);

  if (!existsSync("data")) mkdirSync("data", { recursive: true });
  const csv = stringify(rows, { header: true });
  writeFileSync("data/outreach.csv", csv);

  const elapsed = ((Date.now() - startTime) / 1000).toFixed(1);
  const estimatedCost = ((totalInput * 3 + totalOutput * 15) / 1_000_000).toFixed(2);

  console.log(`\nDone.`);
  console.log(`  Generated: ${generated} new, ${cached} from cache`);
  console.log(`  Tokens used: ${totalInput.toLocaleString()} input, ${totalOutput.toLocaleString()} output`);
  console.log(`  Estimated cost: $${estimatedCost}`);
  console.log(`  Output: data/outreach.csv`);
  console.log(`  Run time: ${elapsed}s`);
}

main().catch((err) => {
  console.error("Fatal error:", err);
  process.exit(1);
});
