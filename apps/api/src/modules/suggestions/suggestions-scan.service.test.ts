import { describe, it, expect, vi, beforeEach } from 'vitest';

vi.mock('@tinyops/db', () => ({
  getDb: () => ({ select: () => ({ from: () => ({ where: () => ({ limit: () => Promise.resolve([{ plan: 'pro' }]) }) }) }) }),
  organizations: { id: 'id', plan: 'plan' },
}));

vi.mock('drizzle-orm', () => ({ eq: (...a: unknown[]) => a }));

const mockListByOrg = vi.fn();
const mockIntegrationsService = { listByOrg: mockListByOrg };
const mockSuggestionsService = { upsertBatch: vi.fn().mockResolvedValue([]) };
const mockSnapshotService = { save: vi.fn() };
const mockAIService = { enhanceBatch: vi.fn().mockImplementation((s) => Promise.resolve(s)) };
const mockCollaborativeAnalyzer = { analyze: vi.fn().mockResolvedValue([]) };
const mockRedis = null;

import { SuggestionsScanService } from './suggestions-scan.service';

function createService() {
  return new SuggestionsScanService(
    mockRedis as never,
    mockIntegrationsService as never,
    mockSuggestionsService as never,
    mockSnapshotService as never,
    mockAIService as never,
    mockCollaborativeAnalyzer as never,
  );
}

describe('SuggestionsScanService', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('returns empty when no integrations are connected', async () => {
    mockListByOrg.mockResolvedValue([]);
    const service = createService();
    const result = await service.scanOrg('org-1', 'manual');
    expect(result).toEqual([]);
  });

  it('recognizes integrations with status "active" as connected', async () => {
    mockListByOrg.mockResolvedValue([
      { provider: 'github', status: 'active' },
    ]);
    const service = createService();
    const result = await service.scanOrg('org-1', 'manual');
    // Should NOT return [] from the "no connected integrations" early exit
    // (it may still return [] from analyzers finding nothing, but the integration check passed)
    expect(mockListByOrg).toHaveBeenCalledWith('org-1');
    // Collaborative analyzer is always called when integrations exist
    expect(mockCollaborativeAnalyzer.analyze).toHaveBeenCalled();
  });

  it('does NOT recognize integrations with status "connected" (old format)', async () => {
    mockListByOrg.mockResolvedValue([
      { provider: 'github', status: 'connected' },
    ]);
    const service = createService();
    const result = await service.scanOrg('org-1', 'manual');
    expect(result).toEqual([]);
    expect(mockCollaborativeAnalyzer.analyze).not.toHaveBeenCalled();
  });

  it('does NOT recognize integrations with status "inactive"', async () => {
    mockListByOrg.mockResolvedValue([
      { provider: 'github', status: 'inactive' },
    ]);
    const service = createService();
    const result = await service.scanOrg('org-1', 'manual');
    expect(result).toEqual([]);
  });

  it('runs GitHub analyzer when github integration is active', async () => {
    mockListByOrg.mockResolvedValue([
      { provider: 'github', status: 'active' },
    ]);
    const service = createService();
    await service.scanOrg('org-1', 'manual');
    // GitHub analyzer is created internally and called — we verify via collaborative
    expect(mockCollaborativeAnalyzer.analyze).toHaveBeenCalledWith('org-1');
  });
});
