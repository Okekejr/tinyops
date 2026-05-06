import type { Policy } from '@tinyops/shared';

export type HealthLevel = 'healthy' | 'awaiting' | 'erroring' | 'auto-paused' | 'paused';

export interface HealthState {
  level: HealthLevel;
  dotClass: string;
  textClass: string;
  borderClass: string;
  label: string;
  tooltip: string;
}

const STALE_THRESHOLD_MS = 7 * 24 * 60 * 60 * 1000;
const CIRCUIT_BREAKER_COOLDOWN_MS = 30 * 60 * 1000;
const MIN_EVALS_FOR_FAIL_RATE = 5;
const ERROR_RATE_THRESHOLD = 0.05;

export function computeHealth(policy: Policy): HealthState {
  if (!policy.isActive) {
    return {
      level: 'paused',
      dotClass: 'bg-content-tertiary',
      textClass: 'text-content-tertiary',
      borderClass: 'border-l-transparent',
      label: 'Paused',
      tooltip: 'Policy is paused — not running on new PRs',
    };
  }

  if (policy.circuitBreakerTrippedAt) {
    const elapsed = Date.now() - new Date(policy.circuitBreakerTrippedAt).getTime();
    if (elapsed < CIRCUIT_BREAKER_COOLDOWN_MS) {
      const remainingMin = Math.ceil((CIRCUIT_BREAKER_COOLDOWN_MS - elapsed) / 60_000);
      const tripCount = policy.circuitBreakerTripCount ?? 0;
      const isEscalated = tripCount >= 3;
      return {
        level: 'auto-paused',
        dotClass: isEscalated ? 'bg-danger' : 'bg-warning',
        textClass: isEscalated ? 'text-danger' : 'text-warning',
        borderClass: isEscalated ? 'border-l-danger' : 'border-l-warning',
        label: 'Auto-paused',
        tooltip: isEscalated
          ? `Automatically paused ${tripCount} times after repeated errors. Check your integration connection. Will retry in ~${remainingMin} min.`
          : `Automatically paused after repeated errors. Check your integration connection. Will retry in ~${remainingMin} min.`,
      };
    }
  }

  if (policy.evaluationCount === 0) {
    return {
      level: 'awaiting',
      dotClass: 'bg-content-tertiary',
      textClass: 'text-content-tertiary',
      borderClass: 'border-l-transparent',
      label: 'Awaiting first check',
      tooltip: 'This policy will run the next time a PR is pushed to a connected repo.',
    };
  }

  // Invariant: evaluationCount and errorCount are disjoint — evaluationCount only
  // increments via updateStats (successful evaluations), errorCount only increments
  // via incrementErrorCount (fail-open events that skip updateStats).
  const errorCount = policy.errorCount ?? 0;
  const totalAttempts = policy.evaluationCount + errorCount;
  if (errorCount > 0 && totalAttempts >= MIN_EVALS_FOR_FAIL_RATE && errorCount / totalAttempts > ERROR_RATE_THRESHOLD) {
    return {
      level: 'erroring',
      dotClass: 'bg-warning',
      textClass: 'text-warning',
      borderClass: 'border-l-warning',
      label: 'Check errors',
      tooltip: `${errorCount} evaluation errors out of ${totalAttempts} attempts. Checks auto-skip to avoid blocking PRs. At >80% failure in 1 hour, checks auto-pause for 30 min. Check evaluation history for details.`,
    };
  }

  const failRate = policy.failCount / policy.evaluationCount;

  if (policy.evaluationCount >= MIN_EVALS_FOR_FAIL_RATE) {
    if (policy.enforcementLevel === 'block' && failRate > 0.3) {
      return {
        level: 'erroring',
        dotClass: 'bg-danger',
        textClass: 'text-danger',
        borderClass: 'border-l-danger',
        label: `${Math.round(failRate * 100)}% failing`,
        tooltip: `${policy.failCount} of ${policy.evaluationCount} checks failed. This policy is actively blocking PRs.`,
      };
    }

    if (failRate > 0.2) {
      return {
        level: 'erroring',
        dotClass: 'bg-warning',
        textClass: 'text-warning',
        borderClass: 'border-l-warning',
        label: `${Math.round(failRate * 100)}% failing`,
        tooltip: `${policy.failCount} of ${policy.evaluationCount} checks failed.`,
      };
    }
  }

  const isStale = policy.lastEvaluatedAt &&
    Date.now() - new Date(policy.lastEvaluatedAt).getTime() > STALE_THRESHOLD_MS;

  if (isStale) {
    return {
      level: 'awaiting',
      dotClass: 'bg-content-tertiary',
      textClass: 'text-content-tertiary',
      borderClass: 'border-l-transparent',
      label: 'Stale',
      tooltip: 'No evaluations in the last 7 days.',
    };
  }

  const passRate = Math.round((policy.passCount / policy.evaluationCount) * 100);
  return {
    level: 'healthy',
    dotClass: 'bg-success',
    textClass: 'text-success',
    borderClass: 'border-l-transparent',
    label: 'Healthy',
    tooltip: `${passRate}% pass rate (${policy.evaluationCount} checks)`,
  };
}

export function needsAttention(health: HealthState): boolean {
  return health.level === 'erroring' || health.level === 'auto-paused';
}
