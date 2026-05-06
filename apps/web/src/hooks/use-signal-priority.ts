import { usePoll } from './use-poll';
import { apiClient } from '@/lib/api-client';
import { useSystemHealth } from '@/contexts/system-health-context';
import type { CriticalAlert, SystemHealthDetailResponse } from '@tinyops/shared';

const DISMISS_TTL_MS = 4 * 3_600_000;
const STORAGE_KEY = 'tinyops:dismissed-alerts';

function getDismissedAlerts(): Record<string, number> {
  try {
    return JSON.parse(localStorage.getItem(STORAGE_KEY) ?? '{}');
  } catch {
    return {};
  }
}

function dismissAlert(alertId: string) {
  const dismissed = getDismissedAlerts();
  dismissed[alertId] = Date.now();
  localStorage.setItem(STORAGE_KEY, JSON.stringify(dismissed));
}

function cleanupDismissed(currentAlertIds: string[]) {
  const dismissed = getDismissedAlerts();
  const cleaned: Record<string, number> = {};
  for (const id of currentAlertIds) {
    if (dismissed[id]) cleaned[id] = dismissed[id];
  }
  localStorage.setItem(STORAGE_KEY, JSON.stringify(cleaned));
}

function isAlertDismissed(alertId: string): boolean {
  const dismissed = getDismissedAlerts();
  const dismissedAt = dismissed[alertId];
  if (!dismissedAt) return false;
  return Date.now() - dismissedAt < DISMISS_TTL_MS;
}

export function useSignalPriority() {
  const { data: systemHealth } = useSystemHealth();

  const { data: detailData } = usePoll<SystemHealthDetailResponse>(
    () => apiClient.getSystemHealthDetail(),
    60_000,
  );

  const { data: alertsData } = usePoll<{ alerts: CriticalAlert[] }>(
    () => apiClient.getCriticalAlerts(),
    60_000,
  );

  const allAlerts = alertsData?.alerts ?? [];
  const visibleAlerts = allAlerts.filter(a => !isAlertDismissed(a.id));
  const hasCriticalAlerts = visibleAlerts.length > 0;
  const isDegraded = detailData?.overall !== undefined && detailData.overall !== 'healthy';

  if (allAlerts.length > 0) {
    cleanupDismissed(allAlerts.map(a => a.id));
  }

  return {
    criticalAlerts: visibleAlerts.slice(0, 2),
    overflowCount: Math.max(0, visibleAlerts.length - 2),
    showCriticalAlertCard: hasCriticalAlerts,
    showDegradationBanner: isDegraded && !hasCriticalAlerts,
    showDegradedModeBanner: !isDegraded && !hasCriticalAlerts && systemHealth?.rateLimiter === 'memory-fallback',
    overall: detailData?.overall ?? 'healthy',
    services: detailData?.services ?? [],
    dismissAlert,
  };
}
