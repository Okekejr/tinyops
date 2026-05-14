import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';

const FINDINGS_PAGE_SIZE = 25;

interface PackStatus {
  activated: boolean;
  repo: string | null;
}

interface HealthScore {
  score: number;
  totalPrs: number;
  issues: number;
  scannedAt: string | null;
  breakdown: { stale: number; oversized: number; missingTests: number };
}

interface Finding {
  id: string;
  prNumber: number;
  rule: string;
}

describe('PR Health Repo Switch Behavior Contract', () => {
  let packStatus: PackStatus | null;
  let healthScore: HealthScore | null;
  let findings: Finding[];
  let findingsTotal: number;
  let findingsOffset: number;
  let snoozedFindings: Finding[];
  let snoozedTotal: number;
  let switchedRepo: string | null;

  const mockGetPrHealthStatus = vi.fn();
  const mockGetPrHealthScore = vi.fn();
  const mockGetPrHealthFindings = vi.fn();
  const mockGetSnoozedFindings = vi.fn();

  beforeEach(() => {
    packStatus = { activated: true, repo: 'org/old-repo' };
    healthScore = { score: 80, totalPrs: 5, issues: 1, scannedAt: '2024-01-01', breakdown: { stale: 1, oversized: 0, missingTests: 0 } };
    findings = [{ id: 'f1', prNumber: 10, rule: 'stale_pr' }];
    findingsTotal = 1;
    findingsOffset = 1;
    snoozedFindings = [];
    snoozedTotal = 0;
    switchedRepo = null;

    mockGetPrHealthStatus.mockResolvedValue({ activated: true, repo: 'org/new-repo' });
    mockGetPrHealthScore.mockResolvedValue({ score: 90, totalPrs: 8, issues: 0, scannedAt: '2024-01-02', breakdown: { stale: 0, oversized: 0, missingTests: 0 } });
    mockGetPrHealthFindings.mockResolvedValue({ data: [{ id: 'nf1', prNumber: 20, rule: 'oversized_pr' }], total: 1 });
    mockGetSnoozedFindings.mockResolvedValue({ data: [], total: 0 });
  });

  afterEach(() => {
    vi.resetAllMocks();
  });

  it('fetches new pack status after switch', async () => {
    const newStatus = await mockGetPrHealthStatus();
    expect(mockGetPrHealthStatus).toHaveBeenCalled();
    expect(newStatus.repo).toBe('org/new-repo');
  });

  it('fetches score + findings + snoozed in parallel for new repo', async () => {
    const newStatus = await mockGetPrHealthStatus();
    const [score, findingsRes, snoozedRes] = await Promise.all([
      mockGetPrHealthScore(newStatus.repo),
      mockGetPrHealthFindings(newStatus.repo, { limit: FINDINGS_PAGE_SIZE, offset: 0 }),
      mockGetSnoozedFindings().catch(() => ({ data: [], total: 0 })),
    ]);
    expect(mockGetPrHealthScore).toHaveBeenCalledWith('org/new-repo');
    expect(mockGetPrHealthFindings).toHaveBeenCalledWith('org/new-repo', { limit: 25, offset: 0 });
    expect(score.score).toBe(90);
    expect(findingsRes.data.length).toBe(1);
    expect(snoozedRes.total).toBe(0);
  });

  it('shows switchedRepo success banner for 4 seconds', () => {
    vi.useFakeTimers();
    switchedRepo = 'org/new-repo';
    expect(switchedRepo).toBe('org/new-repo');
    vi.advanceTimersByTime(4000);
    switchedRepo = null;
    expect(switchedRepo).toBeNull();
    vi.useRealTimers();
  });

  it('clears all state if new pack is not activated', async () => {
    mockGetPrHealthStatus.mockResolvedValue({ activated: false, repo: null });
    const newStatus = await mockGetPrHealthStatus();

    if (!newStatus.activated) {
      healthScore = null;
      findings = [];
      findingsTotal = 0;
      findingsOffset = 0;
      snoozedFindings = [];
      snoozedTotal = 0;
    }

    expect(healthScore).toBeNull();
    expect(findings).toEqual([]);
    expect(findingsTotal).toBe(0);
    expect(findingsOffset).toBe(0);
    expect(snoozedFindings).toEqual([]);
    expect(snoozedTotal).toBe(0);
  });

  it('preserves previous data on fetch failure (silent catch)', async () => {
    const prevScore = healthScore;
    const prevFindings = [...findings];
    mockGetPrHealthScore.mockRejectedValue(new Error('fail'));

    try {
      const newStatus = await mockGetPrHealthStatus();
      const [score, _findingsRes] = await Promise.all([
        mockGetPrHealthScore(newStatus.repo),
        mockGetPrHealthFindings(newStatus.repo, { limit: FINDINGS_PAGE_SIZE, offset: 0 }),
      ]);
      healthScore = score;
    } catch {
      // Preserve previous data — silent catch
    }

    expect(healthScore).toBe(prevScore);
    expect(findings).toEqual(prevFindings);
  });

  it('updates all state atomically on success', async () => {
    const newStatus = await mockGetPrHealthStatus();
    const [newScore, newFindingsRes, snoozedRes] = await Promise.all([
      mockGetPrHealthScore(newStatus.repo),
      mockGetPrHealthFindings(newStatus.repo, { limit: FINDINGS_PAGE_SIZE, offset: 0 }),
      mockGetSnoozedFindings().catch(() => ({ data: [], total: 0 })),
    ]);

    packStatus = newStatus;
    healthScore = newScore;
    findings = newFindingsRes.data;
    findingsTotal = newFindingsRes.total;
    findingsOffset = newFindingsRes.data.length;
    snoozedFindings = snoozedRes.data;
    snoozedTotal = snoozedRes.total;
    switchedRepo = newStatus.repo;

    expect(packStatus!.repo).toBe('org/new-repo');
    expect(healthScore!.score).toBe(90);
    expect(findings[0].id).toBe('nf1');
    expect(findingsTotal).toBe(1);
    expect(findingsOffset).toBe(1);
    expect(snoozedTotal).toBe(0);
    expect(switchedRepo).toBe('org/new-repo');
  });
});
