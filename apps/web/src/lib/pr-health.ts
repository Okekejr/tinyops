export type { Finding, ScanResult } from '@tinyops/shared';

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
  monitoringStatus: 'active' | 'broken' | 'inactive';
  degradedAt: string | null;
  degradedReason: string | null;
  recoveryAttempts: number;
  lastRecoveryAt: string | null;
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

export const FINDINGS_PAGE_SIZE = 25;

export const RULE_ACTIONS: Record<string, { primary: string; label: string }> = {
  stale_pr: { primary: 'Nudge on Slack', label: 'Stale' },
  oversized_pr: { primary: 'Suggest split', label: 'Oversized' },
  missing_tests: { primary: 'Comment reminder', label: 'No tests' },
};
