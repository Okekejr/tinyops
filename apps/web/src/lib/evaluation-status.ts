import type { EvaluationStatus } from '@tinyops/shared';

export function getStatusDisplay(status: EvaluationStatus) {
  switch (status) {
    case 'evaluated':
      return { label: 'Evaluated', variant: 'default' as const };
    case 'error':
      return { label: 'Check failed', variant: 'danger' as const };
    case 'timeout':
      return { label: 'Timed out', variant: 'warning' as const };
    case 'circuit_breaker_skip':
      return { label: 'Auto-paused', variant: 'warning' as const };
    case 'validation_error':
      return { label: 'Validation failed', variant: 'danger' as const };
    default:
      return { label: status, variant: 'default' as const };
  }
}
