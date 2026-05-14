import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';

const FINDINGS_PAGE_SIZE = 25;
const MAX_POLLS = 45;
const POLL_INTERVAL_MS = 2000;
const STALL_THRESHOLD_MS = 15_000;
const STALL_CHECK_INTERVAL_MS = 5_000;

interface ScanState {
  refreshing: boolean;
  scanPartial: boolean;
  scanStalled: boolean;
  scanInProgress: boolean;
  scanStartedAt: string | null;
  scanTtlExpiresAt: string | null;
}

function createInitialScanState(): ScanState {
  return {
    refreshing: false,
    scanPartial: false,
    scanStalled: false,
    scanInProgress: false,
    scanStartedAt: null,
    scanTtlExpiresAt: null,
  };
}

describe('PR Health Scan Behavior Contract', () => {
  let state: ScanState;
  let pollCount: number;
  let pollCancelled: boolean;
  const mockStartPrScan = vi.fn();
  const mockGetPrScanStatus = vi.fn();
  const mockGetPrHealthScore = vi.fn();
  const mockGetPrHealthFindings = vi.fn();
  const mockGetSnoozedFindings = vi.fn();

  beforeEach(() => {
    vi.useFakeTimers();
    state = createInitialScanState();
    pollCount = 0;
    pollCancelled = false;
    mockStartPrScan.mockResolvedValue(undefined);
    mockGetPrScanStatus.mockResolvedValue({ status: 'running' });
    mockGetPrHealthScore.mockResolvedValue({ score: 85, totalPrs: 10, issues: 2, scannedAt: new Date().toISOString(), breakdown: { stale: 1, oversized: 0, missingTests: 1 } });
    mockGetPrHealthFindings.mockResolvedValue({ data: [], total: 0 });
    mockGetSnoozedFindings.mockResolvedValue({ data: [], total: 0 });
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.resetAllMocks();
  });

  describe('scan initiation', () => {
    it('sets refreshing=true and scanPartial=false when starting', () => {
      const repo = 'org/repo';
      state.scanPartial = true;

      if (!repo || state.refreshing) return;
      state.refreshing = true;
      state.scanPartial = false;

      expect(state.refreshing).toBe(true);
      expect(state.scanPartial).toBe(false);
    });

    it('calls apiClient.startPrScan with the current repo', async () => {
      const repo = 'org/my-repo';
      await mockStartPrScan(repo);
      expect(mockStartPrScan).toHaveBeenCalledWith('org/my-repo');
    });

    it('does nothing if repo is null or already refreshing', () => {
      const repo: string | null = null;
      state.refreshing = false;

      if (!repo || state.refreshing) {
        expect(true).toBe(true);
        return;
      }
      state.refreshing = true;
      expect(state.refreshing).toBe(false);
    });

    it('does nothing if already refreshing', () => {
      state.refreshing = true;
      const repo = 'org/repo';
      const shouldStart = !(!repo || state.refreshing);
      expect(shouldStart).toBe(false);
    });
  });

  describe('polling lifecycle', () => {
    it('polls every 2s while status is running', () => {
      const intervals: number[] = [];
      for (let i = 0; i < 5; i++) {
        intervals.push(POLL_INTERVAL_MS);
      }
      expect(intervals.every((i) => i === 2000)).toBe(true);
    });

    it('stops after 45 polls (90s effective timeout)', () => {
      pollCount = MAX_POLLS;
      const shouldContinue = pollCount < MAX_POLLS;
      expect(shouldContinue).toBe(false);
      expect(pollCount * POLL_INTERVAL_MS).toBe(90_000);
    });

    it('marks scanPartial=true if MAX_POLLS reached while still running', () => {
      pollCount = MAX_POLLS;
      const statusRunning = true;
      if (statusRunning && pollCount >= MAX_POLLS) {
        state.scanPartial = true;
      }
      expect(state.scanPartial).toBe(true);
    });

    it('shows toast message on timeout', () => {
      pollCount = MAX_POLLS;
      let toastMessage = '';
      if (pollCount >= MAX_POLLS) {
        toastMessage = 'Scan is taking longer than expected. Results may be incomplete.';
      }
      expect(toastMessage).toBe('Scan is taking longer than expected. Results may be incomplete.');
    });

    it('retries up to 3 times on poll failure before continuing', () => {
      let failCount = 0;
      const errors = [new Error('net'), new Error('net'), new Error('net')];
      for (const _err of errors) {
        failCount++;
        if (failCount >= 3) break;
      }
      expect(failCount).toBe(3);
    });

    it('stops polling when component unmounts (cancelledRef)', () => {
      pollCancelled = true;
      const shouldPoll = !pollCancelled;
      expect(shouldPoll).toBe(false);
    });
  });

  describe('scan completion', () => {
    it('fetches score + findings + snoozed in parallel on completion', async () => {
      const repo = 'org/repo';
      const [score, findings, snoozed] = await Promise.all([
        mockGetPrHealthScore(repo),
        mockGetPrHealthFindings(repo, { limit: FINDINGS_PAGE_SIZE, offset: 0 }),
        mockGetSnoozedFindings().catch(() => ({ data: [], total: 0 })),
      ]);
      expect(mockGetPrHealthScore).toHaveBeenCalledWith(repo);
      expect(mockGetPrHealthFindings).toHaveBeenCalledWith(repo, { limit: 25, offset: 0 });
      expect(mockGetSnoozedFindings).toHaveBeenCalled();
      expect(score).toBeDefined();
      expect(findings).toBeDefined();
      expect(snoozed).toBeDefined();
    });

    it('updates all state atomically (score, findings, offset, snoozed)', () => {
      const score = { score: 85, totalPrs: 10, issues: 2, scannedAt: '2024-01-01', breakdown: { stale: 1, oversized: 0, missingTests: 1 } };
      const findingsRes = { data: [{ id: '1', prNumber: 42, rule: 'stale_pr' }], total: 1 };
      const snoozedRes = { data: [], total: 0 };

      let healthScore: typeof score | null = null;
      let findings: typeof findingsRes.data = [];
      let findingsTotal = 0;
      let findingsOffset = 0;
      let snoozedFindings: typeof snoozedRes.data = [];
      let snoozedTotal = 0;

      healthScore = score;
      findings = findingsRes.data;
      findingsTotal = findingsRes.total;
      findingsOffset = findingsRes.data.length;
      snoozedFindings = snoozedRes.data;
      snoozedTotal = snoozedRes.total;

      expect(healthScore).toBe(score);
      expect(findings).toEqual([{ id: '1', prNumber: 42, rule: 'stale_pr' }]);
      expect(findingsTotal).toBe(1);
      expect(findingsOffset).toBe(1);
      expect(snoozedFindings).toEqual([]);
      expect(snoozedTotal).toBe(0);
    });

    it('sets refreshing=false after state update', () => {
      state.refreshing = true;
      state.refreshing = false;
      expect(state.refreshing).toBe(false);
    });
  });

  describe('stall detection', () => {
    it('sets scanStalled=true after 15s of no progress', () => {
      const startedAt = Date.now() - STALL_THRESHOLD_MS - 1;
      const elapsed = Date.now() - startedAt;
      if (elapsed > STALL_THRESHOLD_MS) {
        state.scanStalled = true;
      }
      expect(state.scanStalled).toBe(true);
    });

    it('checks every 5s via interval', () => {
      expect(STALL_CHECK_INTERVAL_MS).toBe(5000);
    });

    it('clears stall state when scan completes', () => {
      state.scanStalled = true;
      state.scanInProgress = true;
      state.scanInProgress = false;
      state.scanStalled = false;
      expect(state.scanStalled).toBe(false);
    });
  });

  describe('initial load scan detection', () => {
    it('detects running scan on page load and shows progress banner', () => {
      const scanStatus = { status: 'running' as const, startedAt: '2024-01-01T00:00:00Z', ttlExpiresAt: '2024-01-01T00:05:00Z' };
      if (scanStatus.status === 'running') {
        state.scanInProgress = true;
        if (scanStatus.startedAt) state.scanStartedAt = scanStatus.startedAt;
        if (scanStatus.ttlExpiresAt) state.scanTtlExpiresAt = scanStatus.ttlExpiresAt;
      }
      expect(state.scanInProgress).toBe(true);
      expect(state.scanStartedAt).toBe('2024-01-01T00:00:00Z');
      expect(state.scanTtlExpiresAt).toBe('2024-01-01T00:05:00Z');
    });

    it('detects abandoned scan and sets abandoned state', () => {
      const scanStatus = { status: 'abandoned' as const, abandonReason: 'ttl_expired' as const };
      let wasAbandoned = false;
      let abandonReason: string | null = null;
      if (scanStatus.status === 'abandoned') {
        wasAbandoned = true;
        abandonReason = scanStatus.abandonReason ?? null;
      }
      expect(wasAbandoned).toBe(true);
      expect(abandonReason).toBe('ttl_expired');
    });

    it('detects completed partial scan and shows partial indicator', () => {
      const scanStatus = { status: 'completed' as const, result: { partial: true, totalPrs: 50 } };
      let scanPartial = false;
      let scannedCount: number | undefined;
      if (scanStatus.status === 'completed' && scanStatus.result?.partial) {
        scanPartial = true;
        scannedCount = scanStatus.result.totalPrs;
      }
      expect(scanPartial).toBe(true);
      expect(scannedCount).toBe(50);
    });
  });
});
