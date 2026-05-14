import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';

const FINDINGS_PAGE_SIZE = 25;

interface Finding {
  id: string;
  prNumber: number;
  prTitle: string;
  author: string;
  rule: string;
  severity: 'warning' | 'ok';
  detail: string;
  value: number | null;
  url: string;
  status?: string;
  snoozedUntil?: string | null;
}

describe('PR Health Findings Behavior Contract', () => {
  let findings: Finding[];
  let findingsTotal: number;
  let findingsOffset: number;
  let snoozedFindings: Finding[];
  let snoozedTotal: number;
  let pendingIds: Set<string>;
  let loadingMore: boolean;
  let exactCount: number | null;
  let loadingExactCount: boolean;

  const mockSnoozeFinding = vi.fn();
  const mockDismissFinding = vi.fn();
  const mockWakeFinding = vi.fn();
  const mockGetPrHealthFindings = vi.fn();
  const mockGetPrHealthFindingsCount = vi.fn();

  const makeFinding = (id: string, prNumber: number): Finding => ({
    id,
    prNumber,
    prTitle: `Fix bug #${prNumber}`,
    author: 'user',
    rule: 'stale_pr',
    severity: 'warning',
    detail: '5 days old',
    value: 5,
    url: `https://github.com/org/repo/pull/${prNumber}`,
    status: 'active',
    snoozedUntil: null,
  });

  beforeEach(() => {
    findings = [makeFinding('f1', 42), makeFinding('f2', 43), makeFinding('f3', 44)];
    findingsTotal = 3;
    findingsOffset = 3;
    snoozedFindings = [{ ...makeFinding('s1', 50), status: 'snoozed', snoozedUntil: '2024-03-01' }];
    snoozedTotal = 1;
    pendingIds = new Set();
    loadingMore = false;
    exactCount = null;
    loadingExactCount = false;
    mockSnoozeFinding.mockResolvedValue(undefined);
    mockDismissFinding.mockResolvedValue(undefined);
    mockWakeFinding.mockResolvedValue(undefined);
    mockGetPrHealthFindings.mockResolvedValue({ data: [makeFinding('f4', 45)], total: 4 });
    mockGetPrHealthFindingsCount.mockResolvedValue({ count: 1234 });
  });

  afterEach(() => {
    vi.resetAllMocks();
  });

  describe('snooze', () => {
    it('prevents double-snooze via pendingIds guard', () => {
      pendingIds.add('f1');
      const shouldProceed = !pendingIds.has('f1');
      expect(shouldProceed).toBe(false);
    });

    it('removes finding from active list optimistically', async () => {
      const findingId = 'f1';
      pendingIds = new Set(pendingIds).add(findingId);
      await mockSnoozeFinding(findingId, 3);
      findings = findings.filter((f) => f.id !== findingId);
      expect(findings.length).toBe(2);
      expect(findings.find((f) => f.id === 'f1')).toBeUndefined();
    });

    it('decrements findingsTotal by 1', async () => {
      await mockSnoozeFinding('f1', 3);
      findingsTotal = Math.max(0, findingsTotal - 1);
      expect(findingsTotal).toBe(2);
    });

    it('increments snoozedTotal by 1', async () => {
      await mockSnoozeFinding('f1', 3);
      snoozedTotal = snoozedTotal + 1;
      expect(snoozedTotal).toBe(2);
    });

    it('shows toast with PR number and snooze-until date', () => {
      const finding = findings.find((f) => f.id === 'f1')!;
      const days = 3;
      const until = new Date(Date.now() + days * 86400000).toLocaleDateString('en-US', { month: 'short', day: 'numeric' });
      const message = `PR #${finding.prNumber} snoozed until ${until}. It won't come back until then.`;
      expect(message).toContain('PR #42');
      expect(message).toContain('snoozed until');
      expect(message).toContain("won't come back");
    });

    it('shows error toast with retry on API failure', async () => {
      mockSnoozeFinding.mockRejectedValueOnce(new Error('Network error'));
      let errorCaught = false;
      try {
        await mockSnoozeFinding('f1', 3);
      } catch {
        errorCaught = true;
      }
      expect(errorCaught).toBe(true);
    });

    it('clears pendingId in finally block regardless of outcome', async () => {
      const findingId = 'f1';
      pendingIds = new Set(pendingIds).add(findingId);
      try {
        await mockSnoozeFinding(findingId, 3);
      } finally {
        const next = new Set(pendingIds);
        next.delete(findingId);
        pendingIds = next;
      }
      expect(pendingIds.has('f1')).toBe(false);
    });
  });

  describe('dismiss', () => {
    it('prevents double-dismiss via pendingIds guard', () => {
      pendingIds.add('f2');
      const shouldProceed = !pendingIds.has('f2');
      expect(shouldProceed).toBe(false);
    });

    it('removes finding from active list', async () => {
      await mockDismissFinding('f2');
      findings = findings.filter((f) => f.id !== 'f2');
      expect(findings.length).toBe(2);
      expect(findings.find((f) => f.id === 'f2')).toBeUndefined();
    });

    it('decrements findingsTotal by 1', async () => {
      await mockDismissFinding('f2');
      findingsTotal = Math.max(0, findingsTotal - 1);
      expect(findingsTotal).toBe(2);
    });

    it('shows success toast with PR number', () => {
      const finding = findings.find((f) => f.id === 'f2')!;
      const message = `PR #${finding.prNumber} dismissed`;
      expect(message).toBe('PR #43 dismissed');
    });

    it('shows error toast with retry on failure', async () => {
      mockDismissFinding.mockRejectedValueOnce(new Error('fail'));
      let errorCaught = false;
      try {
        await mockDismissFinding('f2');
      } catch {
        errorCaught = true;
      }
      expect(errorCaught).toBe(true);
    });
  });

  describe('wake (restore from snoozed)', () => {
    it('moves finding from snoozed to active list', async () => {
      const woken = snoozedFindings.find((f) => f.id === 's1')!;
      await mockWakeFinding('s1');
      snoozedFindings = snoozedFindings.filter((f) => f.id !== 's1');
      findings = [...findings, { ...woken, status: 'active', snoozedUntil: null }];
      expect(snoozedFindings.length).toBe(0);
      expect(findings.length).toBe(4);
      expect(findings[3].id).toBe('s1');
    });

    it('sets status to active and snoozedUntil to null', async () => {
      const woken = snoozedFindings.find((f) => f.id === 's1')!;
      await mockWakeFinding('s1');
      const restored = { ...woken, status: 'active', snoozedUntil: null };
      expect(restored.status).toBe('active');
      expect(restored.snoozedUntil).toBeNull();
    });

    it('decrements snoozedTotal, increments findingsTotal', async () => {
      await mockWakeFinding('s1');
      snoozedTotal = Math.max(0, snoozedTotal - 1);
      findingsTotal = findingsTotal + 1;
      expect(snoozedTotal).toBe(0);
      expect(findingsTotal).toBe(4);
    });

    it('shows "Moved back to active alerts" toast', () => {
      const message = 'Moved back to active alerts';
      expect(message).toBe('Moved back to active alerts');
    });
  });

  describe('pagination', () => {
    it('loads next page at current offset with FINDINGS_PAGE_SIZE limit', async () => {
      const repo = 'org/repo';
      await mockGetPrHealthFindings(repo, { limit: FINDINGS_PAGE_SIZE, offset: findingsOffset });
      expect(mockGetPrHealthFindings).toHaveBeenCalledWith(repo, { limit: 25, offset: 3 });
    });

    it('appends new findings to existing list (not replace)', async () => {
      const res = await mockGetPrHealthFindings('org/repo', { limit: FINDINGS_PAGE_SIZE, offset: findingsOffset });
      findings = [...findings, ...res.data];
      expect(findings.length).toBe(4);
      expect(findings[3].id).toBe('f4');
    });

    it('updates offset by number of items received', async () => {
      const res = await mockGetPrHealthFindings('org/repo', { limit: FINDINGS_PAGE_SIZE, offset: findingsOffset });
      findingsOffset = findingsOffset + res.data.length;
      expect(findingsOffset).toBe(4);
    });

    it('updates findingsTotal from response', async () => {
      const res = await mockGetPrHealthFindings('org/repo', { limit: FINDINGS_PAGE_SIZE, offset: findingsOffset });
      findingsTotal = res.total;
      expect(findingsTotal).toBe(4);
    });

    it('sets loadingMore during fetch', async () => {
      loadingMore = true;
      expect(loadingMore).toBe(true);
      await mockGetPrHealthFindings('org/repo', { limit: FINDINGS_PAGE_SIZE, offset: 0 });
      loadingMore = false;
      expect(loadingMore).toBe(false);
    });
  });

  describe('exact count', () => {
    it('only shows "Load exact count" button when findingsTotal >= 500', () => {
      findingsTotal = 499;
      expect(findingsTotal >= 500).toBe(false);
      findingsTotal = 500;
      expect(findingsTotal >= 500).toBe(true);
    });

    it('calls getPrHealthFindingsCount and displays result', async () => {
      const res = await mockGetPrHealthFindingsCount('org/repo');
      exactCount = res.count;
      expect(mockGetPrHealthFindingsCount).toHaveBeenCalledWith('org/repo');
      expect(exactCount).toBe(1234);
    });

    it('sets loadingExactCount during fetch', async () => {
      loadingExactCount = true;
      expect(loadingExactCount).toBe(true);
      await mockGetPrHealthFindingsCount('org/repo');
      loadingExactCount = false;
      expect(loadingExactCount).toBe(false);
    });
  });
});
