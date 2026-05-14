export function buildFinding(overrides: Record<string, unknown> = {}) {
  return {
    id: 'finding-1',
    orgId: 'org-1',
    repo: 'owner/repo',
    prNumber: 42,
    prTitle: 'Fix login bug',
    author: 'dev-user',
    rule: 'stale_pr',
    severity: 'high',
    detail: 'Open for 14 days',
    value: 14,
    url: 'https://github.com/owner/repo/pull/42',
    status: 'active',
    snoozedUntil: null,
    firstDetectedAt: new Date('2026-04-20T10:00:00Z'),
    lastSeenAt: new Date('2026-05-06T10:00:00Z'),
    lastAlertedAt: null,
    resolvedAt: null,
    ...overrides,
  };
}
