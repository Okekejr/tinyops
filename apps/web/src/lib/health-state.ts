export type IntegrationHealthState =
  | 'healthy'
  | 'unhealthy'
  | 'unverified'
  | 'stale'
  | 'checking';

export type SystemHealthStatus = 'healthy' | 'degraded' | 'critical' | 'unknown';

export const HEALTH_STATE_CONFIG: Record<IntegrationHealthState, {
  dot: string;
  badge: string;
  label: string;
  pulseStatus: 'active' | 'warning' | 'critical' | 'inactive';
}> = {
  healthy: { dot: 'bg-success', badge: 'accent', label: 'Connected', pulseStatus: 'active' },
  unhealthy: { dot: 'bg-danger', badge: 'danger', label: 'Issue Detected', pulseStatus: 'critical' },
  unverified: { dot: 'bg-accent/40', badge: 'default', label: 'Unverified', pulseStatus: 'inactive' },
  stale: { dot: 'bg-content-tertiary/40', badge: 'default', label: 'Stale', pulseStatus: 'inactive' },
  checking: { dot: 'bg-accent animate-pulse', badge: 'accent', label: 'Checking...', pulseStatus: 'inactive' },
};

const STALE_THRESHOLD_MS = 24 * 60 * 60 * 1000;

export function deriveHealthState(
  healthy: boolean | null | undefined,
  lastCheckedAt: number | null,
): IntegrationHealthState {
  if (healthy === undefined) return 'checking';
  if (healthy === null) return 'unverified';
  if (healthy === false) return 'unhealthy';
  if (lastCheckedAt && Date.now() - lastCheckedAt > STALE_THRESHOLD_MS) return 'stale';
  return 'healthy';
}

export function isStale(lastCheckedAt: number | null): boolean {
  if (!lastCheckedAt) return false;
  return Date.now() - lastCheckedAt > STALE_THRESHOLD_MS;
}
