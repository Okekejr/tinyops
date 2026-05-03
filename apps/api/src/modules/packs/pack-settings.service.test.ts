import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';

let queryResults: unknown[][] = [];
let queryIndex = 0;

function nextResult() {
  const r = queryResults[queryIndex];
  queryIndex++;
  if (r instanceof Error) throw r;
  return r ?? [];
}

const createChain = (): Record<string, unknown> => {
  const chain: Record<string, unknown> = {};
  const terminal = () => Promise.resolve(nextResult());
  const terminalOrChain = (..._args: unknown[]) =>
    new Proxy(chain, {
      get(_, prop) {
        if (prop === 'then') return (...a: unknown[]) => terminal().then(...(a as [never]));
        return chain[prop as string];
      },
    });
  chain.select = terminalOrChain;
  chain.from = terminalOrChain;
  chain.where = terminalOrChain;
  chain.limit = terminalOrChain;
  chain.insert = terminalOrChain;
  chain.values = terminalOrChain;
  chain.onConflictDoUpdate = terminalOrChain;
  return chain;
};

vi.mock('@tinyops/db', () => ({
  getDb: () => createChain(),
  packSettings: { orgId: 'orgId', packId: 'packId', config: 'config' },
}));

vi.mock('drizzle-orm', () => ({
  eq: () => 'eq',
  and: () => 'and',
}));

function setQueryResults(results: unknown[][]) {
  queryResults = results;
  queryIndex = 0;
}

let PackSettingsService: typeof import('./pack-settings.service').PackSettingsService;

beforeEach(async () => {
  vi.clearAllMocks();
  setQueryResults([]);
  const mod = await import('./pack-settings.service');
  PackSettingsService = mod.PackSettingsService;
});

afterEach(() => {
  vi.restoreAllMocks();
});

describe('PackSettingsService', () => {
  describe('getConfig', () => {
    it('returns config from database when row exists', async () => {
      setQueryResults([[{ config: { healthUrl: 'https://app.com/health', delayMinutes: 10 } }]]);
      const svc = new PackSettingsService();
      const result = await svc.getConfig('org-1', 'deploy-safety');
      expect(result).toEqual({ healthUrl: 'https://app.com/health', delayMinutes: 10 });
    });

    it('returns empty object when no row exists', async () => {
      setQueryResults([[]]);
      const svc = new PackSettingsService();
      const result = await svc.getConfig('org-1', 'deploy-safety');
      expect(result).toEqual({});
    });

    it('returns empty object when row exists but config is null', async () => {
      setQueryResults([[{ config: null }]]);
      const svc = new PackSettingsService();
      const result = await svc.getConfig('org-1', 'deploy-safety');
      expect(result).toEqual({});
    });
  });

  describe('updateConfig', () => {
    it('upserts config for orgId and packId', async () => {
      setQueryResults([[]]);
      const svc = new PackSettingsService();
      await expect(svc.updateConfig('org-1', 'deploy-safety', { healthUrl: 'https://app.com' })).resolves.toBeUndefined();
    });
  });
});
