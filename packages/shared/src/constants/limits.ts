export const PLAN_LIMITS = {
  free: { maxRules: 5, maxExecutionsPerDay: 100, integrations: 2, minPollIntervalMin: 15, maxProtectedRepos: 1, maxPolicies: 2, maxTeamMembers: 1, maxWebhookRatePerMinute: 30, maxActiveSuggestions: -1, scanFrequency: 'onboard_only' as const, aiDescriptions: false, maxApiKeys: 2, maxApiCallsPerMinute: 60 },
  pro: { maxRules: 50, maxExecutionsPerDay: 5000, integrations: 10, minPollIntervalMin: 5, maxProtectedRepos: 10, maxPolicies: 20, maxTeamMembers: 3, maxWebhookRatePerMinute: 120, maxActiveSuggestions: 10, scanFrequency: 'weekly' as const, aiDescriptions: true, maxApiKeys: 10, maxApiCallsPerMinute: 120 },
  team: { maxRules: -1, maxExecutionsPerDay: 25000, integrations: -1, minPollIntervalMin: 1, maxProtectedRepos: -1, maxPolicies: -1, maxTeamMembers: -1, maxWebhookRatePerMinute: 300, maxActiveSuggestions: -1, scanFrequency: 'daily' as const, aiDescriptions: true, maxApiKeys: -1, maxApiCallsPerMinute: 300 },
  business: { maxRules: -1, maxExecutionsPerDay: -1, integrations: -1, minPollIntervalMin: 1, maxProtectedRepos: -1, maxPolicies: -1, maxTeamMembers: -1, maxWebhookRatePerMinute: -1, maxActiveSuggestions: -1, scanFrequency: 'hourly' as const, aiDescriptions: true, maxApiKeys: -1, maxApiCallsPerMinute: -1 },
} as const;

// Keep in sync with Stripe price IDs. Base monthly prices for dunning email display only.
export const PLAN_PRICING: Record<string, number> = {
  free: 0,
  pro: 19,
  team: 49,
  business: 99,
};

export function getPlanPrice(plan: string, options?: { fallback?: boolean }): number {
  const price = PLAN_PRICING[plan];
  if (price !== undefined) return price;
  if (options?.fallback) return PLAN_PRICING['pro'];
  throw new Error(`No pricing defined for plan: ${plan}`);
}

import type { PlanType } from '../types/user';

export function getNextTier(plan: PlanType): PlanType {
  const tiers: PlanType[] = ['free', 'pro', 'team', 'business'];
  const idx = tiers.indexOf(plan);
  return tiers[Math.min(idx + 1, tiers.length - 1)];
}

export const INTEGRATION_TIERS = {
  basic: ['github', 'vercel', 'supabase', 'slack', 'email'],
  premium: ['pagerduty', 'datadog', 'custom-webhook', 'jira', 'linear'],
} as const;

export type IntegrationTier = 'basic' | 'premium';

export function getIntegrationTier(provider: string): IntegrationTier {
  return (INTEGRATION_TIERS.basic as readonly string[]).includes(provider) ? 'basic' : 'premium';
}

const INTERVAL_MULTIPLIERS = { m: 1, h: 60, d: 1440 } as const;

export function parseIntervalMinutes(interval: string): number {
  const match = interval.match(/^(\d+)([mhd])$/);
  if (!match) throw new Error(`Invalid interval: ${interval}`);
  const [, amount, unit] = match;
  return parseInt(amount, 10) * INTERVAL_MULTIPLIERS[unit as keyof typeof INTERVAL_MULTIPLIERS];
}

export function parseIntervalMs(interval: string): number {
  return parseIntervalMinutes(interval) * 60 * 1000;
}
