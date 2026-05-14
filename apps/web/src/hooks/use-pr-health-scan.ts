'use client';

import { useState, useCallback, useEffect, useRef } from 'react';
import { usePrScanPolling, type StallLevel } from './use-pr-scan-polling';
import { useAutoRecoveryToast } from './use-auto-recovery-toast';
import { apiClient } from '@/lib/api-client';
import { showErrorToast } from '@/lib/error-toast';
import { FINDINGS_PAGE_SIZE } from '@/lib/pr-health';
import type { HealthScore, Finding } from '@/lib/pr-health';

interface UsePrHealthScanOptions {
  repo: string | null;
  enabled: boolean;
  onScanComplete?: (data: {
    score: HealthScore;
    findings: Finding[];
    findingsTotal: number;
    snoozedFindings: Finding[];
    snoozedTotal: number;
  }) => void;
}

interface UsePrHealthScanReturn {
  refreshing: boolean;
  scanInProgress: boolean;
  scanPartial: boolean;
  scanScannedCount: number | undefined;
  scanTotalCount: number | undefined;
  scanStartedAt: string | null;
  scanTtlExpiresAt: string | null;
  scanStalled: boolean;
  stallLevel: StallLevel;
  justCompleted: boolean;
  handleRefresh: () => void;
  handleForceCancel: () => Promise<void>;
  resetStallTimer: () => void;
}

export function usePrHealthScan({ repo, enabled, onScanComplete }: UsePrHealthScanOptions): UsePrHealthScanReturn {
  const [refreshing, setRefreshing] = useState(false);
  const [scanPartial, setScanPartial] = useState(false);
  const [scanScannedCount, setScanScannedCount] = useState<number>();
  const [scanTotalCount, setScanTotalCount] = useState<number>();
  const [justCompleted, setJustCompleted] = useState(false);
  const onCompleteRef = useRef(onScanComplete);
  onCompleteRef.current = onScanComplete;
  const repoRef = useRef(repo);
  repoRef.current = repo;

  const polling = usePrScanPolling({
    hardTimeoutMs: 90_000,
    onComplete: (result) => {
      const currentRepo = repoRef.current;
      if (!currentRepo) {
        setRefreshing(false);
        return;
      }
      if (result.partial) {
        setScanPartial(true);
        setScanScannedCount(result.totalPrs);
        setScanTotalCount(result.totalPrs);
      }
      Promise.all([
        apiClient.getPrHealthScore(currentRepo),
        apiClient.getPrHealthFindings(currentRepo, { limit: FINDINGS_PAGE_SIZE, offset: 0 }),
        apiClient.getSnoozedFindings().catch(() => ({ data: [] as Finding[], total: 0 })),
      ]).then(([score, findingsRes, snoozedRes]) => {
        onCompleteRef.current?.({
          score: score as HealthScore,
          findings: findingsRes.data,
          findingsTotal: findingsRes.total,
          snoozedFindings: snoozedRes.data as Finding[],
          snoozedTotal: snoozedRes.total,
        });
      }).catch((e) => {
        showErrorToast(e);
      }).finally(() => {
        setRefreshing(false);
        setJustCompleted(true);
        setTimeout(() => setJustCompleted(false), 1500);
      });
    },
    onError: () => {
      setRefreshing(false);
    },
  });

  useAutoRecoveryToast({
    wasAbandoned: polling.wasAbandoned,
    abandonReason: polling.abandonReason,
    operation: 'scan',
    onRetry: () => handleRefresh(),
  });

  const handleRefresh = useCallback(() => {
    if (!repoRef.current || refreshing) return;
    setRefreshing(true);
    setScanPartial(false);
    polling.start(repoRef.current);
  }, [refreshing, polling]);

  const handleForceCancel = useCallback(async () => {
    polling.cancel();
    setRefreshing(false);
  }, [polling]);

  useEffect(() => {
    if (!enabled || !repo) return;
    apiClient.getPrScanStatus().then((status) => {
      if (status.status === 'running') {
        setRefreshing(true);
        polling.reconnect();
      } else if (status.status === 'completed' && status.result?.partial) {
        setScanPartial(true);
        setScanScannedCount(status.result.totalPrs);
        setScanTotalCount(status.result.totalPrs);
      }
    }).catch(() => { void 0; });
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [enabled, repo]);

  return {
    refreshing,
    scanInProgress: polling.running,
    scanPartial,
    scanScannedCount,
    scanTotalCount,
    scanStartedAt: polling.startedAt,
    scanTtlExpiresAt: polling.ttlExpiresAt,
    scanStalled: polling.stalled,
    stallLevel: polling.stallLevel,
    justCompleted,
    handleRefresh,
    handleForceCancel,
    resetStallTimer: polling.resetStallTimer,
  };
}
