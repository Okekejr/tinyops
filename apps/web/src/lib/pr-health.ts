export interface Finding {
  prNumber: number;
  prTitle: string;
  author: string;
  rule: 'stale_pr' | 'oversized_pr' | 'missing_tests' | 'healthy';
  severity: 'warning' | 'ok';
  detail: string;
  value: number | null;
  url: string;
  id?: string;
  status?: string;
  lastSeenAt?: string;
  lastAlertedAt?: string;
}

export interface ScanResult {
  repo: string;
  totalPrs: number;
  findings: Finding[];
  score: number;
  scannedAt: string;
  empty: boolean;
}

export interface HealthScore {
  score: number;
  totalPrs: number;
  issues: number;
  scannedAt: string | null;
  breakdown: { stale: number; oversized: number; missingTests: number };
}

export interface PackStatus {
  activated: boolean;
  rules: unknown[];
  repo: string | null;
  activatedAt: string | null;
}

export type ScoreLabel = 'Good' | 'Fair' | 'Poor';

export function getScoreLabel(score: number): ScoreLabel {
  if (score >= 80) return 'Good';
  if (score >= 50) return 'Fair';
  return 'Poor';
}

export function getScoreColor(score: number): string {
  if (score >= 80) return 'text-success';
  if (score >= 50) return 'text-warning';
  return 'text-danger';
}

export const RULE_ACTIONS: Record<string, { primary: string; label: string }> = {
  stale_pr: { primary: 'Nudge on Slack', label: 'Stale' },
  oversized_pr: { primary: 'Suggest split', label: 'Oversized' },
  missing_tests: { primary: 'Comment reminder', label: 'No tests' },
};
