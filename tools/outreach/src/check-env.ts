import { existsSync } from "node:fs";
import { Octokit } from "@octokit/rest";
import { getEnv } from "./lib/env.js";

const isTTY = process.stdout.isTTY ?? false;
const ok = isTTY ? "✓" : "[OK]";
const fail = isTTY ? "✗" : "[FAIL]";
const warn = isTTY ? "⚠" : "[WARN]";

let hasFailure = false;

function pass(label: string, detail?: string) {
  const msg = detail ? `${label} — ${detail}` : label;
  console.log(`  ${ok} ${msg}`);
}

function error(label: string, detail: string, fix: string) {
  hasFailure = true;
  console.log(`  ${fail} ${label} — ${detail}`);
  console.log(`      Fix: ${fix}`);
}

function warning(label: string, detail: string) {
  console.log(`  ${warn} ${label} — ${detail}`);
}

async function main() {
  console.log("TinyOps Outreach v0.1.0 — Pre-flight check\n");

  // 1. Environment validation
  console.log("Environment:");
  let env: ReturnType<typeof getEnv> | null = null;
  try {
    env = getEnv();
    pass("Env validation", "all required variables present");
  } catch {
    error(
      "Env validation",
      "missing or invalid environment variables",
      "Copy .env.example to .env.local and fill in values. See README for details."
    );
  }

  if (!env) {
    console.log(`\n${fail} Pre-flight check failed. Fix issues above and re-run.\n`);
    process.exit(1);
  }

  // 2. GitHub token
  console.log("\nGitHub:");
  try {
    const octokit = new Octokit({ auth: env.GITHUB_TOKEN });
    const { data } = await octokit.rateLimit.get();
    const remaining = data.resources.core.remaining;
    if (remaining < 100) {
      warning(
        "GitHub token",
        `only ${remaining} requests remaining (resets at ${new Date(data.resources.core.reset * 1000).toLocaleTimeString()})`
      );
    } else {
      pass("GitHub token", `${remaining} requests remaining`);
    }
  } catch (err) {
    error(
      "GitHub token",
      (err as Error).message,
      "Generate a token at https://github.com/settings/tokens with 'public_repo' scope. Set GITHUB_TOKEN in .env.local"
    );
  }

  // 3. AWS/Bedrock credentials
  console.log("\nAWS/Bedrock:");
  if (env.AWS_ACCESS_KEY_ID && env.AWS_SECRET_ACCESS_KEY) {
    pass("AWS credentials", `region=${env.AWS_REGION}, explicit keys provided`);
  } else if (
    process.env.AWS_PROFILE ||
    process.env.AWS_ROLE_ARN ||
    existsSync(`${process.env.HOME}/.aws/credentials`)
  ) {
    pass(
      "AWS credentials",
      `region=${env.AWS_REGION}, using default credential chain`
    );
  } else {
    error(
      "AWS credentials",
      "no credentials found",
      "Set AWS_ACCESS_KEY_ID and AWS_SECRET_ACCESS_KEY in .env.local, or configure ~/.aws/credentials. See https://docs.aws.amazon.com/cli/latest/userguide/cli-configure-files.html"
    );
  }

  // 4. Cache directory
  console.log("\nDirectories:");
  if (existsSync("data/cache")) {
    pass("Cache directory", "data/cache exists");
  } else {
    warning("Cache directory", "data/cache does not exist (will be created on first run)");
  }

  // 5. Data directory
  if (existsSync("data")) {
    pass("Data directory", "data/ exists");
  } else {
    warning("Data directory", "data/ does not exist (will be created on first run)");
  }

  // Final result
  if (hasFailure) {
    console.log(`\n${fail} Pre-flight check failed. Fix issues above and re-run.\n`);
    process.exit(1);
  } else {
    console.log(`\n${ok} All checks passed. Ready to run.\n`);
  }
}

main().catch((err) => {
  console.error("Fatal error:", err);
  process.exit(1);
});
