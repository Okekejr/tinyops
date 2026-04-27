export const PLAN_LIMITS = {
  free: { maxRules: 5, maxExecutionsPerDay: 100, integrations: 2, minPollIntervalMin: 15, maxProtectedRepos: 1, maxPolicies: 2, maxTeamMembers: 1 },
  pro: { maxRules: 50, maxExecutionsPerDay: 5000, integrations: 10, minPollIntervalMin: 5, maxProtectedRepos: 10, maxPolicies: 20, maxTeamMembers: 3 },
  team: { maxRules: -1, maxExecutionsPerDay: 25000, integrations: -1, minPollIntervalMin: 1, maxProtectedRepos: -1, maxPolicies: -1, maxTeamMembers: -1 },
  business: { maxRules: -1, maxExecutionsPerDay: -1, integrations: -1, minPollIntervalMin: 1, maxProtectedRepos: -1, maxPolicies: -1, maxTeamMembers: -1 },
} as const;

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
