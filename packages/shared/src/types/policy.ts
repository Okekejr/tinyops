import type { ConditionConfig } from './rule';

export type PolicyType = 'pr' | 'deploy' | 'org';
export type EnforcementLevel = 'advisory' | 'warn' | 'block';
export type EvaluationStatus = 'evaluated' | 'error' | 'timeout' | 'circuit_breaker_skip' | 'validation_error';
export type DataUnavailableBehavior = 'fail_closed' | 'skip' | 'fail_open';

export interface PolicyConditionGroup {
  logic: 'and' | 'or';
  conditions: ConditionConfig[];
  dataUnavailableBehavior?: DataUnavailableBehavior;
}

export interface Policy {
  id: string;
  orgId: string;
  name: string;
  slug: string;
  description?: string;
  type: PolicyType;
  enforcementLevel: EnforcementLevel;
  conditions: PolicyConditionGroup;
  repos: string[];
  message?: string;
  templateId?: string;
  isActive: boolean;
  advisoryStartedAt?: string;
  evaluationCount: number;
  passCount: number;
  failCount: number;
  errorCount: number;
  lastEvaluatedAt?: string;
  circuitBreakerTrippedAt?: string;
  circuitBreakerTripCount: number;
  createdAt: string;
  updatedAt: string;
}

export interface PolicyEvaluation {
  id: string;
  policyId: string;
  repo: string;
  prNumber: number;
  sha: string;
  passed: boolean;
  status: EvaluationStatus;
  enforcementLevel: EnforcementLevel;
  conditionResults: ConditionEvalResult[];
  statusPosted?: string;
  violationMessage?: string;
  errorMessage?: string;
  overrideBy?: string;
  overrideReason?: string;
  durationMs?: number;
  evaluatedAt: string;
}

export interface ConditionEvalResult {
  condition: ConditionConfig;
  passed: boolean;
  actualValue: unknown;
  message: string;
  dataUnavailable?: boolean;
  skipped?: boolean;
  retryAttempts?: number;
  dataNotConfigured?: boolean;
  typeMismatch?: {
    actual: string;
    expected: string;
    operator: string;
    message: string;
  };
}

export interface DryRunResult {
  results: Array<{
    repo: string;
    prNumber: number;
    prTitle: string;
    sha: string;
    passed: boolean;
    conditionResults: ConditionEvalResult[];
    wouldHaveBlocked: boolean;
    dataConfidence?: {
      total: number;
      available: number;
      failed: Array<{ key: string; error: string }>;
    };
  }>;
  summary: { total: number; passed: number; failed: number; wouldHaveBlocked: number };
  timeout?: boolean;
}

export interface PromotionProgress {
  daysSinceAdvisory: number;
  daysRequired: number;
  evaluationCount: number;
  evaluationsRequired: number;
  readyToPromote: boolean;
}

export type BulkAction = 'activate' | 'deactivate' | 'delete';

export interface BulkActionResult {
  succeeded: number;
  failed: number;
  errors?: Array<{ policyId: string; error: string }>;
}

export interface PolicySummary {
  total: number;
  active: number;
  attentionCount: number;
  complianceRate: number | null;
  totalEvaluations: number;
  totalPasses: number;
  totalErrors?: number;
  evaluationReliabilityRate?: number | null;
  lastEvaluatedAt: string | null;
  coveredRepoCount: number;
  hasAllReposPolicy: boolean;
  healthDistribution: {
    healthy: number;
    attention: number;
    paused: number;
  };
}

export interface PolicyTemplate {
  id: string;
  name: string;
  description: string;
  type: PolicyType;
  conditions: PolicyConditionGroup;
  message: string;
  requiredIntegrations: string[];
}
