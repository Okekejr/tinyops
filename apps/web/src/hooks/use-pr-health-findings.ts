'use client';

import { useState, useCallback, useRef } from 'react';
import { apiClient } from '@/lib/api-client';
import { safeLocalStorage } from '@/lib/safe-storage';
import { toast } from 'sonner';
import { showErrorToast } from '@/lib/error-toast';
import { FINDINGS_PAGE_SIZE } from '@/lib/pr-health';
import type { Finding } from '@/lib/pr-health';

interface UsePrHealthFindingsOptions {
  canManage: boolean;
}

interface UsePrHealthFindingsReturn {
  findings: Finding[];
  findingsTotal: number;
  snoozedFindings: Finding[];
  snoozedTotal: number;
  pendingIds: Set<string>;
  loadingMore: boolean;
  exactCount: number | null;
  loadingExactCount: boolean;
  showSnoozed: boolean;

  handleSnooze: (findingId: string, days?: number) => Promise<void>;
  handleDismiss: (findingId: string) => Promise<void>;
  handleWake: (findingId: string) => Promise<void>;
  loadMore: (repo: string) => Promise<void>;
  loadExactCount: (repo: string) => Promise<void>;
  toggleSnoozed: () => void;

  setFindingsData: (data: {
    findings: Finding[];
    findingsTotal: number;
    snoozedFindings: Finding[];
    snoozedTotal: number;
  }) => void;
  clearAll: () => void;
}

export function usePrHealthFindings({ canManage }: UsePrHealthFindingsOptions): UsePrHealthFindingsReturn {
  const [findings, setFindings] = useState<Finding[]>([]);
  const [findingsTotal, setFindingsTotal] = useState(0);
  const [findingsOffset, setFindingsOffset] = useState(0);
  const [snoozedFindings, setSnoozedFindings] = useState<Finding[]>([]);
  const [snoozedTotal, setSnoozedTotal] = useState(0);
  const [pendingIds, setPendingIds] = useState<Set<string>>(new Set());
  const [loadingMore, setLoadingMore] = useState(false);
  const [exactCount, setExactCount] = useState<number | null>(null);
  const [loadingExactCount, setLoadingExactCount] = useState(false);
  const [showSnoozed, setShowSnoozed] = useState(() => {
    if (typeof window !== 'undefined') return safeLocalStorage.getItem('tinyops-show-snoozed') === 'true';
    return false;
  });

  const findingsRef = useRef(findings);
  findingsRef.current = findings;
  const pendingIdsRef = useRef(pendingIds);
  pendingIdsRef.current = pendingIds;
  const snoozedFindingsRef = useRef(snoozedFindings);
  snoozedFindingsRef.current = snoozedFindings;
  const findingsOffsetRef = useRef(findingsOffset);
  findingsOffsetRef.current = findingsOffset;

  const handleSnooze = useCallback(async (findingId: string, days = 3) => {
    if (!canManage || pendingIdsRef.current.has(findingId)) return;
    const finding = findingsRef.current.find((f) => f.id === findingId);

    setPendingIds((prev) => new Set(prev).add(findingId));

    try {
      await apiClient.snoozeFinding(findingId, days);

      setFindings((prev) => prev.filter((f) => f.id !== findingId));
      setFindingsTotal((prev) => Math.max(0, prev - 1));
      setSnoozedTotal((prev) => prev + 1);

      const until = new Date(Date.now() + days * 86400000).toLocaleDateString('en-US', { month: 'short', day: 'numeric' });
      toast.success(
        finding
          ? `PR #${finding.prNumber} snoozed until ${until}. It won't come back until then.`
          : `Snoozed until ${until}. It won't come back until then.`
      );
    } catch (e) {
      showErrorToast(e, { onRetry: () => handleSnooze(findingId, days) });
    } finally {
      setPendingIds((prev) => { const next = new Set(prev); next.delete(findingId); return next; });
    }
  }, [canManage]);

  const handleDismiss = useCallback(async (findingId: string) => {
    if (!canManage || pendingIdsRef.current.has(findingId)) return;
    const finding = findingsRef.current.find((f) => f.id === findingId);

    setPendingIds((prev) => new Set(prev).add(findingId));

    try {
      await apiClient.dismissFinding(findingId);

      setFindings((prev) => prev.filter((f) => f.id !== findingId));
      setFindingsTotal((prev) => Math.max(0, prev - 1));

      toast.success(finding ? `PR #${finding.prNumber} dismissed` : 'Finding dismissed');
    } catch (e) {
      showErrorToast(e, { onRetry: () => handleDismiss(findingId) });
    } finally {
      setPendingIds((prev) => { const next = new Set(prev); next.delete(findingId); return next; });
    }
  }, [canManage]);

  const handleWake = useCallback(async (findingId: string) => {
    if (!canManage || pendingIdsRef.current.has(findingId)) return;
    const woken = snoozedFindingsRef.current.find((f) => f.id === findingId);

    setPendingIds((prev) => new Set(prev).add(findingId));

    try {
      await apiClient.wakeFinding(findingId);

      setSnoozedFindings((prev) => prev.filter((f) => f.id !== findingId));
      setSnoozedTotal((prev) => Math.max(0, prev - 1));
      if (woken) {
        setFindings((prev) => [...prev, { ...woken, status: 'active', snoozedUntil: null }]);
        setFindingsTotal((prev) => prev + 1);
      }

      toast.success('Moved back to active alerts');
    } catch (e) {
      showErrorToast(e, { onRetry: () => handleWake(findingId) });
    } finally {
      setPendingIds((prev) => { const next = new Set(prev); next.delete(findingId); return next; });
    }
  }, [canManage]);

  const loadMore = useCallback(async (repo: string) => {
    if (loadingMore) return;
    setLoadingMore(true);
    try {
      const res = await apiClient.getPrHealthFindings(repo, {
        limit: FINDINGS_PAGE_SIZE,
        offset: findingsOffsetRef.current,
      });
      setFindings((prev) => [...prev, ...res.data]);
      setFindingsOffset((prev) => prev + res.data.length);
      setFindingsTotal(res.total);
    } catch (e) {
      showErrorToast(e);
    } finally {
      setLoadingMore(false);
    }
  }, [loadingMore]);

  const loadExactCount = useCallback(async (repo: string) => {
    setLoadingExactCount(true);
    try {
      const res = await apiClient.getPrHealthFindingsCount(repo);
      setExactCount(res.count);
    } catch (e) {
      setExactCount(null);
      showErrorToast(e, { onRetry: () => loadExactCount(repo) });
    } finally {
      setLoadingExactCount(false);
    }
  }, []);

  const toggleSnoozed = useCallback(() => {
    setShowSnoozed((prev) => {
      const next = !prev;
      safeLocalStorage.setItem('tinyops-show-snoozed', String(next));
      return next;
    });
  }, []);

  const setFindingsData = useCallback((data: {
    findings: Finding[];
    findingsTotal: number;
    snoozedFindings: Finding[];
    snoozedTotal: number;
  }) => {
    setFindings(data.findings);
    setFindingsTotal(data.findingsTotal);
    setFindingsOffset(data.findings.length);
    setSnoozedFindings(data.snoozedFindings);
    setSnoozedTotal(data.snoozedTotal);
  }, []);

  const clearAll = useCallback(() => {
    setFindings([]);
    setFindingsTotal(0);
    setFindingsOffset(0);
    setSnoozedFindings([]);
    setSnoozedTotal(0);
    setExactCount(null);
  }, []);

  return {
    findings,
    findingsTotal,
    snoozedFindings,
    snoozedTotal,
    pendingIds,
    loadingMore,
    exactCount,
    loadingExactCount,
    showSnoozed,
    handleSnooze,
    handleDismiss,
    handleWake,
    loadMore,
    loadExactCount,
    toggleSnoozed,
    setFindingsData,
    clearAll,
  };
}
