export type GapCause =
  | 'circuit_breaker'
  | 'timeout_cluster'
  | 'error_cluster'
  | 'api_failure'
  | 'policy_paused_by_system';

export interface AffectedPR {
  repo: string;
  prNumber: number;
  sha: string;
  receivedAt: string;
  prUrl: string;
  retroChecked: boolean;
  retroCheckedAt: string | null;
  prTitle: string | null;
  mergedAt: string | null;
  mergedBy: string | null;
  additions: number | null;
  deletions: number | null;
  commitCount: number | null;
}

export interface EnforcementGapWindow {
  id: string;
  policyId: string;
  policyName: string;
  policySlug: string;
  enforcementLevel: string;
  startedAt: string;
  endedAt: string | null;
  durationMs: number;
  cause: GapCause;
  causeDetail: string;
  affectedPRs: AffectedPR[];
  affectedPRCount: number;
  resolved: boolean;
  evaluationIds: string[];
}

export interface GapSummary {
  totalGaps: number;
  totalGapDurationMs: number;
  totalAffectedPRs: number;
  unresolvedPRs: number;
  longestGap: {
    durationMs: number;
    policyName: string;
    startedAt: string;
  } | null;
  policiesAffected: number;
}

export interface GapTimelineResponse {
  gaps: EnforcementGapWindow[];
  summary: GapSummary;
  timeRange: { from: string; to: string };
  pagination: { total: number; limit: number; offset: number };
}

export interface GapExportRequest {
  from: string;
  to: string;
  policyId?: string;
  cause?: GapCause;
  format: 'csv';
}
