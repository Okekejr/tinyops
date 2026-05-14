import { createEnv } from '@t3-oss/env-nextjs';
import type { StandardSchemaV1 } from '@t3-oss/env-core';
import { z } from 'zod';

function formatValidationErrors(
  issues: readonly StandardSchemaV1.Issue[],
): never {
  const lines = issues.map((issue) => {
    const path = issue.path
      ?.map((p) => (typeof p === 'object' ? String(p.key) : String(p)))
      .join('.') ?? '(unknown)';
    return `  ${path}: ${issue.message}`;
  });
  const msg = [
    '',
    '[TinyOps] Invalid environment variables:',
    '',
    ...lines,
    '',
    'Copy apps/web/.env.example to apps/web/.env.local and fill in the values.',
    '',
  ].join('\n');
  throw new Error(msg);
}

export const env = createEnv({
  server: {
    NEXTAUTH_SECRET: z
      .string()
      .min(1, 'Required. Generate with: openssl rand -base64 32'),
    NEXTAUTH_URL: z
      .string()
      .url('Must be a valid URL (e.g. http://localhost:3000)'),
    GITHUB_CLIENT_ID: z.string().min(1).optional(),
    GITHUB_CLIENT_SECRET: z.string().min(1).optional(),
    INTERNAL_API_SECRET: z.string().min(32, 'Required. Must be at least 32 characters.').optional(),
  },
  client: {
    NEXT_PUBLIC_API_URL: z.string().url(),
    NEXT_PUBLIC_STRIPE_PRO_MONTHLY_PRICE_ID: z.string().optional(),
    NEXT_PUBLIC_STRIPE_PRO_ANNUAL_PRICE_ID: z.string().optional(),
    NEXT_PUBLIC_STRIPE_TEAM_MONTHLY_PRICE_ID: z.string().optional(),
    NEXT_PUBLIC_STRIPE_TEAM_ANNUAL_PRICE_ID: z.string().optional(),
    NEXT_PUBLIC_STRIPE_BUSINESS_MONTHLY_PRICE_ID: z.string().optional(),
    NEXT_PUBLIC_STRIPE_BUSINESS_ANNUAL_PRICE_ID: z.string().optional(),
  },
  runtimeEnv: {
    NEXTAUTH_SECRET: process.env.NEXTAUTH_SECRET,
    NEXTAUTH_URL: process.env.NEXTAUTH_URL,
    GITHUB_CLIENT_ID: process.env.GITHUB_CLIENT_ID,
    GITHUB_CLIENT_SECRET: process.env.GITHUB_CLIENT_SECRET,
    INTERNAL_API_SECRET: process.env.INTERNAL_API_SECRET,
    NEXT_PUBLIC_API_URL: process.env.NEXT_PUBLIC_API_URL,
    NEXT_PUBLIC_STRIPE_PRO_MONTHLY_PRICE_ID: process.env.NEXT_PUBLIC_STRIPE_PRO_MONTHLY_PRICE_ID,
    NEXT_PUBLIC_STRIPE_PRO_ANNUAL_PRICE_ID: process.env.NEXT_PUBLIC_STRIPE_PRO_ANNUAL_PRICE_ID,
    NEXT_PUBLIC_STRIPE_TEAM_MONTHLY_PRICE_ID: process.env.NEXT_PUBLIC_STRIPE_TEAM_MONTHLY_PRICE_ID,
    NEXT_PUBLIC_STRIPE_TEAM_ANNUAL_PRICE_ID: process.env.NEXT_PUBLIC_STRIPE_TEAM_ANNUAL_PRICE_ID,
    NEXT_PUBLIC_STRIPE_BUSINESS_MONTHLY_PRICE_ID: process.env.NEXT_PUBLIC_STRIPE_BUSINESS_MONTHLY_PRICE_ID,
    NEXT_PUBLIC_STRIPE_BUSINESS_ANNUAL_PRICE_ID: process.env.NEXT_PUBLIC_STRIPE_BUSINESS_ANNUAL_PRICE_ID,
  },
  onValidationError: formatValidationErrors,
  emptyStringAsUndefined: true,
  skipValidation: process.env.SKIP_ENV_VALIDATION === 'true',
});

if (typeof window === 'undefined') {
  if (
    (env.GITHUB_CLIENT_ID && !env.GITHUB_CLIENT_SECRET) ||
    (!env.GITHUB_CLIENT_ID && env.GITHUB_CLIENT_SECRET)
  ) {
    throw new Error(
      '[TinyOps] GITHUB_CLIENT_ID and GITHUB_CLIENT_SECRET must both be set or both be empty.\n' +
      'Create a GitHub OAuth App at https://github.com/settings/developers'
    );
  }
}

export function isGitHubOAuthConfigured(): boolean {
  if (typeof window !== 'undefined') return false;
  return !!(env.GITHUB_CLIENT_ID && env.GITHUB_CLIENT_SECRET);
}
