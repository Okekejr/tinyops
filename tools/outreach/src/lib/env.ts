import { z } from "zod";
import { readFileSync, existsSync } from "node:fs";
import { resolve } from "node:path";

function loadEnvFile(filename: string) {
  const envPath = resolve(process.cwd(), filename);
  if (!existsSync(envPath)) return;
  const content = readFileSync(envPath, "utf-8");
  for (const line of content.split("\n")) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith("#")) continue;
    const eqIdx = trimmed.indexOf("=");
    if (eqIdx === -1) continue;
    const key = trimmed.slice(0, eqIdx).trim();
    const value = trimmed.slice(eqIdx + 1).trim().replace(/^["']|["']$/g, "");
    if (!process.env[key]) {
      process.env[key] = value;
    }
  }
}

function loadDotenv() {
  loadEnvFile(".env.local");
  loadEnvFile(".env");
}

loadDotenv();

const envSchema = z.object({
  GITHUB_TOKEN: z.string().min(1, "GITHUB_TOKEN is required"),
  AWS_REGION: z.string().default("us-east-1"),
  AWS_ACCESS_KEY_ID: z.string().optional(),
  AWS_SECRET_ACCESS_KEY: z.string().optional(),
  COMPETITOR_REPOS: z
    .string()
    .default(
      "Mergifyio/mergify,renovatebot/renovate,danger/danger-js,getsentry/sentry,dependabot/dependabot-core,trunk-io/trunk-action"
    ),
  MAX_STARGAZERS_PER_REPO: z.coerce.number().default(1000),
  OPENER_MODEL: z.enum(["sonnet", "opus"]).default("sonnet"),
  OPENER_CACHE_TTL_DAYS: z.coerce.number().default(30),
  TRACKER_DB_PATH: z.string().default("data/tracker.db"),
  GITHUB_CACHE_TTL_DAYS: z.coerce.number().default(7),
});

export type Env = z.infer<typeof envSchema>;

let _env: Env | null = null;

export function getEnv(): Env {
  if (_env) return _env;
  const result = envSchema.safeParse(process.env);
  if (!result.success) {
    console.error("Environment validation failed:");
    for (const issue of result.error.issues) {
      console.error(`  ${issue.path.join(".")}: ${issue.message}`);
    }
    process.exit(1);
  }
  _env = result.data;
  return _env;
}

