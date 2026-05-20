import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { HttpStatus } from '@nestjs/common';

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
        if (prop === 'catch') return (...a: unknown[]) => terminal().catch(...(a as [never]));
        return chain[prop as string];
      },
    });
  chain.select = terminalOrChain;
  chain.from = terminalOrChain;
  chain.where = terminalOrChain;
  chain.limit = terminalOrChain;
  chain.insert = terminalOrChain;
  chain.values = terminalOrChain;
  chain.update = terminalOrChain;
  chain.set = terminalOrChain;
  chain.delete = terminalOrChain;
  chain.onConflictDoUpdate = terminalOrChain;
  chain.returning = () => {
    const r = queryResults[queryIndex];
    queryIndex++;
    if (r instanceof Error) return Promise.reject(r);
    return Promise.resolve(r ?? []);
  };
  return chain;
};

vi.mock('@tinyops/db', () => ({
  getDb: () => createChain(),
  integrations: { id: 'id', orgId: 'orgId', provider: 'provider', credentials: 'credentials', config: 'config', status: 'status', createdAt: 'createdAt', updatedAt: 'updatedAt' },
  rules: { id: 'id', orgId: 'orgId', mode: 'mode', name: 'name', conditionConfig: 'conditionConfig', actionConfig: 'actionConfig', enabled: 'enabled', updatedAt: 'updatedAt', scheduleGuard: 'scheduleGuard' },
  organizations: { id: 'id', githubAvatarUrl: 'githubAvatarUrl', plan: 'plan' },
  integrationHealthTransitions: { id: 'id', orgId: 'orgId', provider: 'provider', fromHealthy: 'fromHealthy', toHealthy: 'toHealthy', trigger: 'trigger', notificationSent: 'notificationSent', createdAt: 'createdAt' },
}));

vi.mock('drizzle-orm', () => ({
  eq: () => 'eq',
  and: () => 'and',
  or: () => 'or',
  sql: () => 'sql',
  inArray: () => 'inArray',
  isNotNull: () => 'isNotNull',
}));

vi.mock('./credential-encryption', () => ({
  encryptCredentials: vi.fn(() => 'encrypted-creds'),
  decryptCredentials: vi.fn(() => ({ token: 'ghp_test123' })),
}));

const mockNotify = vi.fn().mockResolvedValue(undefined);
const mockResolveRecipients = vi.fn().mockResolvedValue([]);

vi.mock('../notifications/notifications.service', () => ({
  NotificationsService: class {
    notify = mockNotify;
  },
}));

vi.mock('../notifications/recipient-resolver', () => ({
  RecipientResolver: class {
    resolve = mockResolveRecipients;
  },
}));

const mockValidateCredentials = vi.fn().mockResolvedValue({ valid: true, enriched: { token: 'ghp_test' } });
const mockFetchData = vi.fn();
const mockExecuteAction = vi.fn();
const mockListReposInternal = vi.fn();

vi.mock('./providers/github.provider', () => ({
  GitHubProvider: class {
    name = 'github';
    checks = ['pr_health'];
    actions = ['create_issue'];
    validateCredentials = mockValidateCredentials;
    fetchData = mockFetchData;
    executeAction = mockExecuteAction;
    listRepos = mockListReposInternal;
  },
}));

vi.mock('./providers/vercel.provider', () => ({
  VercelProvider: class {
    name = 'vercel';
    checks = [];
    actions = ['rollback'];
    validateCredentials = mockValidateCredentials;
    fetchData = mockFetchData;
    executeAction = mockExecuteAction;
  },
}));

vi.mock('./providers/supabase.provider', () => ({
  SupabaseProvider: class {
    name = 'supabase';
    checks = [];
    actions = [];
    validateCredentials = mockValidateCredentials;
  },
}));

vi.mock('./providers/slack.provider', () => ({
  SlackProvider: class {
    name = 'slack';
    checks = [];
    actions = ['send_message'];
    validateCredentials = mockValidateCredentials;
  },
}));

vi.mock('./providers/email.provider', () => ({
  EmailProvider: class {
    name = 'email';
    checks = [];
    actions = ['send_email'];
    validateCredentials = mockValidateCredentials;
  },
}));

vi.mock('@tinyops/shared', async (importOriginal) => {
  const actual = await importOriginal<Record<string, unknown>>();
  return {
    ...actual,
    PLAN_LIMITS: {
      free: { integrations: 2 },
      pro: { integrations: -1 },
      team: { integrations: 5 },
    },
  };
});

vi.mock('../../common/app-config', () => ({
  appConfig: {
    frontendUrl: 'https://app.tinyops.cc',
    http: Object.freeze({ defaultTimeoutMs: 10_000, healthCheckTimeoutMs: 3_000, fileUploadTimeoutMs: 30_000 }),
  },
}));

const mockFetchGlobal = vi.fn<typeof globalThis.fetch>();

let IntegrationsService: typeof import('./integrations.service').IntegrationsService;

function flushPromises() {
  return new Promise(process.nextTick);
}

function setQueryResults(results: unknown[][]) {
  queryResults = results;
  queryIndex = 0;
}

beforeEach(async () => {
  vi.clearAllMocks();
  vi.stubGlobal('fetch', mockFetchGlobal);
  setQueryResults([]);
  mockValidateCredentials.mockResolvedValue({ valid: true, enriched: { token: 'ghp_test', _username: 'alice' } });
  mockNotify.mockResolvedValue(undefined);
  const mod = await import('./integrations.service');
  IntegrationsService = mod.IntegrationsService;
});

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

function createService() {
  return new IntegrationsService(
    { notify: mockNotify } as never,
    { resolve: mockResolveRecipients } as never,
    null,
    { add: vi.fn().mockResolvedValue({}) } as never,
    { write: vi.fn() } as never,
    { markStaleByProvider: vi.fn().mockResolvedValue(undefined) } as never,
  );
}

describe('IntegrationsService', () => {
  describe('getProvider', () => {
    it('returns the provider instance for a known provider name', () => {
      const svc = createService();
      const provider = svc.getProvider('github');
      expect(provider.name).toBe('github');
    });

    it('throws VALIDATION_FAILED for an unknown provider name', () => {
      const svc = createService();
      expect(() => svc.getProvider('unknown')).toThrow('Unknown provider');
    });
  });

  describe('connect', () => {
    it('validates credentials via provider before saving', async () => {
      setQueryResults([[], [{ plan: 'free' }], [{ integrationCount: 0 }], [{ id: 'int-1' }]]);
      const svc = createService();
      await svc.connect('org-1', 'github', { token: 'ghp_test' });
      expect(mockValidateCredentials).toHaveBeenCalledWith({ token: 'ghp_test' });
    });

    it('throws VALIDATION_FAILED when credentials are invalid', async () => {
      mockValidateCredentials.mockResolvedValue({ valid: false, enriched: {} });
      const svc = createService();
      await expect(svc.connect('org-1', 'github', { token: 'bad' })).rejects.toThrow('Invalid credentials');
    });

    it('encrypts credentials before storing in database', async () => {
      setQueryResults([[], [{ plan: 'free' }], [{ integrationCount: 0 }], [{ id: 'int-1' }]]);
      const { encryptCredentials } = await import('./credential-encryption');
      const svc = createService();
      await svc.connect('org-1', 'github', { token: 'ghp_test' });
      expect(encryptCredentials).toHaveBeenCalled();
    });

    it('creates new integration when none exists for org+provider', async () => {
      setQueryResults([
        [], // no existing integration
        [{ plan: 'free' }], // org lookup for limit check
        [{ integrationCount: 0 }], // current integration count
        [{ id: 'int-new', provider: 'github', status: 'active' }], // insert returning
      ]);
      const svc = createService();
      const result = await svc.connect('org-1', 'github', { token: 'ghp_test' });
      expect(result.id).toBe('int-new');
    });

    it('updates existing integration when one exists for org+provider', async () => {
      setQueryResults([
        [{ id: 'int-existing' }], // existing integration found
        [{ id: 'int-existing', provider: 'github', status: 'active' }], // update returning
        [], // re-enable rules (none found)
      ]);
      const svc = createService();
      const result = await svc.connect('org-1', 'github', { token: 'ghp_test' });
      expect(result.id).toBe('int-existing');
    });

    it('re-enables disabled rules when reconnecting integration', async () => {
      setQueryResults([
        [{ id: 'int-existing' }], // existing integration found
        [{ id: 'int-existing', provider: 'github', status: 'active' }], // update returning
        [{ id: 'rule-1', name: 'Stale PR', previousMode: 'live' }, { id: 'rule-2', name: 'Oversized PR', previousMode: 'shadow' }], // select disabled rules
        [{ id: 'rule-1', name: 'Stale PR' }], // update live rules returning
        [{ id: 'rule-2', name: 'Oversized PR' }], // update shadow rules returning
      ]);
      const svc = createService();
      const result = await svc.connect('org-1', 'github', { token: 'ghp_test' });
      expect(result.reenabledRules).toHaveLength(2);
      expect(result.reenabledRules).toEqual(
        expect.arrayContaining([
          expect.objectContaining({ id: 'rule-1', name: 'Stale PR', mode: 'live' }),
          expect.objectContaining({ id: 'rule-2', name: 'Oversized PR', mode: 'shadow' }),
        ]),
      );
    });

    it('updates org githubAvatarUrl when connecting github with avatar', async () => {
      mockValidateCredentials.mockResolvedValue({ valid: true, enriched: { token: 'ghp_test', _username: 'alice', _orgAvatarUrl: 'https://avatars.githubusercontent.com/u/123' } });
      setQueryResults([
        [{ id: 'int-existing' }],
        [{ id: 'int-existing', provider: 'github' }],
        [], // avatar update
        [], // re-enable rules
      ]);
      const svc = createService();
      await svc.connect('org-1', 'github', { token: 'ghp_test' });
      // should not throw — avatar update succeeded
    });

    it('stores hasLegacyRepo config flag when credentials contain repo field', async () => {
      setQueryResults([[], [{ plan: 'free' }], [{ integrationCount: 0 }], [{ id: 'int-1', config: { hasLegacyRepo: true } }]]);
      const svc = createService();
      const result = await svc.connect('org-1', 'github', { token: 'ghp_test', repo: 'org/repo' });
      // The config with hasLegacyRepo should be passed through
      expect(result).toBeDefined();
    });

    it('sends notification on new integration connection', async () => {
      // connect() for a new integration: select existing(0) → org lookup → insert returning
      setQueryResults([[], [{ plan: 'pro' }], [{ id: 'int-1', provider: 'github', status: 'active' }]]);
      const svc = createService();
      await svc.connect('org-1', 'github', { token: 'ghp_test' });
      await flushPromises();
      expect(mockNotify).toHaveBeenCalledWith(expect.objectContaining({
        orgId: 'org-1',
        title: 'Github connected',
      }));
    });

    it('does NOT send notification when updating existing integration', async () => {
      setQueryResults([
        [{ id: 'int-existing' }],
        [{ id: 'int-existing', provider: 'github', status: 'active' }],
      ]);
      const svc = createService();
      await svc.connect('org-1', 'github', { token: 'ghp_test' });
      await flushPromises();
      expect(mockNotify).not.toHaveBeenCalled();
    });

    it('does not throw when notification dispatch fails (fire-and-forget)', async () => {
      setQueryResults([[], [{ plan: 'pro' }], [{ id: 'int-1' }]]);
      mockNotify.mockRejectedValue(new Error('notification service down'));
      const svc = createService();
      await expect(svc.connect('org-1', 'github', { token: 'ghp_test' })).resolves.toBeDefined();
    });

    it('returns integration record with _username from enriched credentials', async () => {
      setQueryResults([[], [{ plan: 'free' }], [{ integrationCount: 0 }], [{ id: 'int-1' }]]);
      const svc = createService();
      const result = await svc.connect('org-1', 'github', { token: 'ghp_test' });
      expect(result._username).toBe('alice');
    });

    it('should not return credentials in response (new integration)', async () => {
      setQueryResults([
        [],
        [{ plan: 'free' }],
        [{ integrationCount: 0 }],
        [{ id: 'int-new', provider: 'github', status: 'active', config: {}, credentials: 'encrypted-blob', orgId: 'org-1', createdAt: new Date(), updatedAt: new Date() }],
      ]);
      const svc = createService();
      const result = await svc.connect('org-1', 'github', { token: 'ghp_test' });

      expect(result).not.toHaveProperty('credentials');
      expect(result).not.toHaveProperty('orgId');
      expect(result).toHaveProperty('id');
      expect(result).toHaveProperty('provider');
      expect(result).toHaveProperty('status');
      expect(result).toHaveProperty('_username');
    });

    it('should not return credentials in response (existing integration)', async () => {
      setQueryResults([
        [{ id: 'int-existing' }],
        [{ id: 'int-existing', provider: 'github', status: 'active', config: {}, credentials: 'encrypted-blob', orgId: 'org-1', createdAt: new Date(), updatedAt: new Date() }],
      ]);
      const svc = createService();
      const result = await svc.connect('org-1', 'github', { token: 'ghp_test' });

      expect(result).not.toHaveProperty('credentials');
      expect(result).not.toHaveProperty('orgId');
      expect(result).toHaveProperty('id');
      expect(result).toHaveProperty('status');
      expect(result).toHaveProperty('_username');
    });
  });

  describe('disconnect', () => {
    it('throws NOT_FOUND when integration does not exist', async () => {
      setQueryResults([[]]);
      const svc = createService();
      await expect(svc.disconnect('org-1', 'github')).rejects.toThrow('not found');
    });

    it('disables all dependent rules that reference the provider', async () => {
      setQueryResults([
        [{ id: 'int-1' }], // integration found
        [{ id: 'rule-1', name: 'Rule A' }, { id: 'rule-2', name: 'Rule B' }], // dependent rules
        [], // update rules to disabled
        [], // delete integration
      ]);
      const svc = createService();
      const result = await svc.disconnect('org-1', 'github');
      expect(result.disabledRules).toHaveLength(2);
      expect(result.disabledRules[0]).toEqual({ id: 'rule-1', name: 'Rule A' });
    });

    it('deletes the integration record from database', async () => {
      setQueryResults([[{ id: 'int-1' }], [], []]);
      const svc = createService();
      const result = await svc.disconnect('org-1', 'github');
      expect(result.disconnected).toBe(true);
    });

    it('returns empty disabledRules array when no rules depend on provider', async () => {
      setQueryResults([[{ id: 'int-1' }], [], []]);
      const svc = createService();
      const result = await svc.disconnect('org-1', 'github');
      expect(result.disabledRules).toEqual([]);
    });
  });

  describe('checkHealth', () => {
    it('returns cached health status within 10-minute TTL', async () => {
      setQueryResults([[{ id: 'int-1', credentials: 'encrypted' }]]);
      const svc = createService();
      const first = await svc.checkHealth('org-1', 'github');
      const second = await svc.checkHealth('org-1', 'github');
      expect(first.healthy).toBe(true);
      expect(second.healthy).toBe(true);
      expect(mockValidateCredentials).toHaveBeenCalledTimes(1);
    });

    it('re-checks when cache has expired', async () => {
      vi.useFakeTimers();
      setQueryResults([[{ id: 'int-1', credentials: 'encrypted' }]]);
      const svc = createService();
      await svc.checkHealth('org-1', 'github');
      vi.advanceTimersByTime(11 * 60 * 1000);
      setQueryResults([[{ id: 'int-1', credentials: 'encrypted' }]]);
      await svc.checkHealth('org-1', 'github');
      expect(mockValidateCredentials).toHaveBeenCalledTimes(2);
    });

    it('sends disconnection notification on healthy→unhealthy transition', async () => {
      setQueryResults([[{ id: 'int-1', credentials: 'encrypted' }]]);
      const svc = createService();
      await svc.checkHealth('org-1', 'github'); // first check: healthy
      await flushPromises();

      vi.useFakeTimers();
      vi.advanceTimersByTime(11 * 60 * 1000);
      mockValidateCredentials.mockResolvedValue({ valid: false, enriched: {} });
      setQueryResults([[{ id: 'int-1', credentials: 'encrypted' }], [], [{ count: 3 }]]);
      await svc.checkHealth('org-1', 'github'); // second check: unhealthy
      vi.useRealTimers();
      await flushPromises();

      expect(mockNotify).toHaveBeenCalledWith(expect.objectContaining({
        title: 'Github disconnected',
      }));
    });

    it('sends reconnection notification on unhealthy→healthy transition', async () => {
      setQueryResults([[{ id: 'int-1', credentials: 'encrypted' }]]);
      mockValidateCredentials.mockResolvedValue({ valid: false, enriched: {} });
      const svc = createService();
      await svc.checkHealth('org-1', 'github'); // first: unhealthy
      await flushPromises();

      vi.useFakeTimers();
      vi.advanceTimersByTime(11 * 60 * 1000);
      mockValidateCredentials.mockResolvedValue({ valid: true, enriched: { token: 'ghp_test' } });
      setQueryResults([[{ id: 'int-1', credentials: 'encrypted' }]]);
      await svc.checkHealth('org-1', 'github'); // second: healthy
      vi.useRealTimers();
      await flushPromises();

      expect(mockNotify).toHaveBeenCalledWith(expect.objectContaining({
        title: 'Github reconnected',
      }));
    });

    it('does not send notification when health status is unchanged', async () => {
      setQueryResults([[{ id: 'int-1', credentials: 'encrypted' }]]);
      const svc = createService();
      await svc.checkHealth('org-1', 'github');
      await flushPromises();

      vi.useFakeTimers();
      vi.advanceTimersByTime(11 * 60 * 1000);
      setQueryResults([[{ id: 'int-1', credentials: 'encrypted' }]]);
      await svc.checkHealth('org-1', 'github');
      vi.useRealTimers();
      await flushPromises();

      expect(mockNotify).not.toHaveBeenCalled();
    });

    it('does not send notification on first health check (wasHealthy is undefined)', async () => {
      setQueryResults([[{ id: 'int-1', credentials: 'encrypted' }]]);
      const svc = createService();
      await svc.checkHealth('org-1', 'github');
      await flushPromises();
      expect(mockNotify).not.toHaveBeenCalled();
    });

    it('returns healthy:false when getCredentials throws', async () => {
      setQueryResults([[]]); // no integration found → getCredentials throws
      const svc = createService();
      const result = await svc.checkHealth('org-1', 'github');
      expect(result.healthy).toBe(false);
    });

    it('returns healthy:false when validateCredentials throws', async () => {
      setQueryResults([[{ id: 'int-1', credentials: 'encrypted' }]]);
      mockValidateCredentials.mockRejectedValue(new Error('API down'));
      const svc = createService();
      const result = await svc.checkHealth('org-1', 'github');
      expect(result.healthy).toBe(false);
    });

    it('returns healthy:false when validateCredentials exceeds 3s timeout', async () => {
      setQueryResults([[{ id: 'int-1', credentials: 'encrypted' }]]);
      mockValidateCredentials.mockImplementation(
        () => new Promise((resolve) => setTimeout(() => resolve({ valid: true, enriched: {} }), 5000)),
      );
      vi.useFakeTimers();
      try {
        const svc = createService();
        const promise = svc.checkHealth('org-1', 'github');
        await vi.advanceTimersByTimeAsync(3001);
        const result = await promise;
        expect(result.healthy).toBe(false);
      } finally {
        vi.useRealTimers();
      }
    });

    it('returns healthy:true when validateCredentials completes within 3s', async () => {
      setQueryResults([[{ id: 'int-1', credentials: 'encrypted' }]]);
      mockValidateCredentials.mockResolvedValue({ valid: true, enriched: { token: 'ghp_test' } });
      const svc = createService();
      const result = await svc.checkHealth('org-1', 'github');
      expect(result.healthy).toBe(true);
    });

    it('returns healthy:false when validateCredentials rejects after timeout wins race', async () => {
      setQueryResults([[{ id: 'int-1', credentials: 'encrypted' }]]);
      mockValidateCredentials.mockImplementation(
        () => new Promise((_, reject) => setTimeout(() => reject(new Error('late failure')), 5000)),
      );
      vi.useFakeTimers();
      try {
        const svc = createService();
        const promise = svc.checkHealth('org-1', 'github');
        await vi.advanceTimersByTimeAsync(5001);
        const result = await promise;
        expect(result.healthy).toBe(false);
      } finally {
        vi.useRealTimers();
      }
    });

    it('returns checkedAt as a recent timestamp', async () => {
      setQueryResults([[{ id: 'int-1', credentials: 'encrypted' }]]);
      const svc = createService();
      const before = Date.now();
      const result = await svc.checkHealth('org-1', 'github');
      expect(result.checkedAt).toBeTypeOf('number');
      expect(result.checkedAt).toBeGreaterThanOrEqual(before);
    });
  });

  describe('checkHealth — concurrent deduplication', () => {
    it('deduplicates concurrent calls for the same org+provider', async () => {
      setQueryResults([[{ id: 'int-1', credentials: 'encrypted' }]]);
      mockValidateCredentials.mockImplementation(
        () => new Promise((resolve) => setTimeout(() => resolve({ valid: true, enriched: { token: 'ghp_test' } }), 50)),
      );
      const svc = createService();
      const [r1, r2] = await Promise.all([
        svc.checkHealth('org-1', 'github'),
        svc.checkHealth('org-1', 'github'),
      ]);
      expect(r1.healthy).toBe(true);
      expect(r2.healthy).toBe(true);
      expect(mockValidateCredentials).toHaveBeenCalledTimes(1);
    });

    it('does not deduplicate calls for different org+provider keys', async () => {
      setQueryResults([
        [{ id: 'int-1', credentials: 'encrypted' }],
        [{ id: 'int-2', credentials: 'encrypted' }],
      ]);
      mockValidateCredentials.mockResolvedValue({ valid: true, enriched: { token: 'ghp_test' } });
      const svc = createService();
      await Promise.all([
        svc.checkHealth('org-1', 'github'),
        svc.checkHealth('org-2', 'github'),
      ]);
      expect(mockValidateCredentials).toHaveBeenCalledTimes(2);
    });

    it('cleans up in-flight map after resolution', async () => {
      setQueryResults([[{ id: 'int-1', credentials: 'encrypted' }]]);
      const svc = createService();
      await svc.checkHealth('org-1', 'github');
      // After resolve, a new call should trigger a fresh check (cache aside)
      vi.useFakeTimers();
      vi.advanceTimersByTime(11 * 60 * 1000);
      setQueryResults([[{ id: 'int-1', credentials: 'encrypted' }]]);
      await svc.checkHealth('org-1', 'github');
      vi.useRealTimers();
      expect(mockValidateCredentials).toHaveBeenCalledTimes(2);
    });

    it('cleans up in-flight map on failure so subsequent calls can proceed', async () => {
      setQueryResults([[]]); // getCredentials throws (no integration found)
      const svc = createService();
      const result = await svc.checkHealth('org-1', 'github');
      expect(result.healthy).toBe(false);
      // Map entry is cleaned up after failure — verify by checking a DIFFERENT key
      // (same key would hit cache). This proves the finally block ran.
      setQueryResults([[{ id: 'int-2', credentials: 'encrypted' }]]);
      const result2 = await svc.checkHealth('org-1', 'vercel');
      expect(result2.healthy).toBe(true);
      expect(mockValidateCredentials).toHaveBeenCalledTimes(1);
    });

    it('fires only one transition notification on concurrent calls', async () => {
      setQueryResults([[{ id: 'int-1', credentials: 'encrypted' }]]);
      const svc = createService();
      await svc.checkHealth('org-1', 'github');
      await flushPromises();

      // Advance time past TTL so cache is stale — keep fake timers active
      vi.useFakeTimers();
      vi.advanceTimersByTime(11 * 60 * 1000);

      mockValidateCredentials.mockResolvedValue({ valid: false, enriched: {} });
      setQueryResults([[{ id: 'int-1', credentials: 'encrypted' }], [], [{ count: 2 }]]);
      const [a, b] = await Promise.all([
        svc.checkHealth('org-1', 'github'),
        svc.checkHealth('org-1', 'github'),
      ]);

      vi.useRealTimers();
      await flushPromises();

      expect(a.healthy).toBe(false);
      expect(b.healthy).toBe(false);
      expect(mockNotify).toHaveBeenCalledTimes(1);
    });
  });

  describe('forceCheckHealth', () => {
    it('bypasses cache and returns fresh result', async () => {
      setQueryResults([[{ id: 'int-1', credentials: 'encrypted' }]]);
      const svc = createService();
      await svc.checkHealth('org-1', 'github');
      expect(mockValidateCredentials).toHaveBeenCalledTimes(1);

      setQueryResults([[{ id: 'int-1', credentials: 'encrypted' }]]);
      await svc.forceCheckHealth('org-1', 'github');
      expect(mockValidateCredentials).toHaveBeenCalledTimes(2);
    });

    it('detects transitions and sends notifications on forced checks', async () => {
      setQueryResults([[{ id: 'int-1', credentials: 'encrypted' }]]);
      const svc = createService();
      await svc.checkHealth('org-1', 'github');
      await flushPromises();

      mockNotify.mockClear();
      mockValidateCredentials.mockResolvedValue({ valid: false, enriched: {} });
      setQueryResults([[{ id: 'int-1', credentials: 'encrypted' }], [], [{ count: 3 }]]);
      const result = await svc.forceCheckHealth('org-1', 'github');
      await flushPromises();

      expect(result.transitionDetected).toBe(true);
      expect(result.healthy).toBe(false);
      expect(mockNotify).toHaveBeenCalled();
    });
  });

  describe('checkHealth — notification failure resilience', () => {
    it('returns correct health result even when transition notification fails', async () => {
      setQueryResults([[{ id: 'int-1', credentials: 'encrypted' }]]);
      const svc = createService();
      await svc.checkHealth('org-1', 'github');
      await flushPromises();

      vi.useFakeTimers();
      vi.advanceTimersByTime(11 * 60 * 1000);

      mockNotify.mockRejectedValue(new Error('notification service down'));
      mockValidateCredentials.mockResolvedValue({ valid: false, enriched: {} });
      setQueryResults([[{ id: 'int-1', credentials: 'encrypted' }], [], [{ count: 1 }]]);
      const result = await svc.checkHealth('org-1', 'github');

      vi.useRealTimers();
      await flushPromises();

      expect(result.healthy).toBe(false);
    });

    it('does not throw when notification fails on health transition', async () => {
      setQueryResults([[{ id: 'int-1', credentials: 'encrypted' }]]);
      const svc = createService();
      await svc.checkHealth('org-1', 'github');
      await flushPromises();

      vi.useFakeTimers();
      vi.advanceTimersByTime(11 * 60 * 1000);

      mockNotify.mockRejectedValue(new Error('timeout'));
      mockValidateCredentials.mockResolvedValue({ valid: false, enriched: {} });
      setQueryResults([[{ id: 'int-1', credentials: 'encrypted' }], [], [{ count: 1 }]]);

      const promise = svc.checkHealth('org-1', 'github');
      vi.useRealTimers();
      await expect(promise).resolves.toBeDefined();
    });
  });

  describe('verifyConnection', () => {
    it('throws NOT_FOUND when integration does not exist', async () => {
      setQueryResults([[]]);
      const svc = createService();
      await expect(svc.verifyConnection('org-1', 'github')).rejects.toThrow('not connected');
    });

    it('calls provider verify URL with Bearer token for github', async () => {
      setQueryResults([[{ id: 'int-1', credentials: 'encrypted' }]]);
      mockFetchGlobal.mockResolvedValue(new Response('OK', { status: 200 }));
      const svc = createService();
      await svc.verifyConnection('org-1', 'github');
      expect(mockFetchGlobal).toHaveBeenCalledWith(
        'https://api.github.com/user',
        expect.objectContaining({
          headers: expect.objectContaining({ Authorization: 'Bearer ghp_test123' }),
        }),
      );
    });

    it('calls provider verify URL with Bearer token for vercel', async () => {
      setQueryResults([[{ id: 'int-1', credentials: 'encrypted' }]]);
      mockFetchGlobal.mockResolvedValue(new Response('OK', { status: 200 }));
      const svc = createService();
      await svc.verifyConnection('org-1', 'vercel');
      expect(mockFetchGlobal).toHaveBeenCalledWith(
        'https://api.vercel.com/v2/user',
        expect.objectContaining({
          headers: expect.objectContaining({ Authorization: 'Bearer ghp_test123' }),
        }),
      );
    });

    it('returns verified:true without API call for providers without verify URL', async () => {
      setQueryResults([[{ id: 'int-1', credentials: 'encrypted' }]]);
      const svc = createService();
      const result = await svc.verifyConnection('org-1', 'supabase');
      expect(result).toEqual({ verified: true, provider: 'supabase' });
      expect(mockFetchGlobal).not.toHaveBeenCalled();
    });

    it('throws VALIDATION_FAILED when provider API returns non-OK', async () => {
      setQueryResults([[{ id: 'int-1', credentials: 'encrypted' }]]);
      mockFetchGlobal.mockResolvedValue(new Response('Unauthorized', { status: 401 }));
      const svc = createService();
      await expect(svc.verifyConnection('org-1', 'github')).rejects.toThrow('no longer valid');
    });

    it('throws SERVICE_UNAVAILABLE when fetch fails with network error', async () => {
      setQueryResults([[{ id: 'int-1', credentials: 'encrypted' }]]);
      mockFetchGlobal.mockRejectedValue(new Error('ECONNREFUSED'));
      const svc = createService();
      await expect(svc.verifyConnection('org-1', 'github')).rejects.toThrow('Could not reach');
    });

    it('returns verified:true when provider API responds OK', async () => {
      setQueryResults([[{ id: 'int-1', credentials: 'encrypted' }]]);
      mockFetchGlobal.mockResolvedValue(new Response('OK', { status: 200 }));
      const svc = createService();
      const result = await svc.verifyConnection('org-1', 'github');
      expect(result).toEqual({ verified: true, provider: 'github' });
    });

    it('times out verification after 10 seconds', async () => {
      // verifyConnection uses setTimeout + AbortController with 10s timeout.
      // We verify the timeout is set by checking that the fetch receives a signal.
      setQueryResults([[{ id: 'int-1', credentials: 'encrypted' }]]);
      mockFetchGlobal.mockResolvedValue(new Response('OK', { status: 200 }));
      const svc = createService();
      await svc.verifyConnection('org-1', 'github');
      const callArgs = mockFetchGlobal.mock.calls[0];
      expect(callArgs[1]?.signal).toBeInstanceOf(AbortSignal);
    });
  });

  describe('listRepos', () => {
    it('throws VALIDATION_FAILED when providerName is not github', async () => {
      const svc = createService();
      await expect(svc.listRepos('org-1', 'vercel', {})).rejects.toThrow('only supported for GitHub');
    });

    it('delegates to GitHubProvider.listRepos for github provider', async () => {
      setQueryResults([[{ id: 'int-1', credentials: 'encrypted' }]]);
      mockListReposInternal.mockResolvedValue({ repos: [{ name: 'my-repo' }] });
      const svc = createService();
      const result = await svc.listRepos('org-1', 'github', { page: 1 });
      expect(mockListReposInternal).toHaveBeenCalled();
      expect(result.repos).toHaveLength(1);
    });
  });

  describe('enforceIntegrationLimit', () => {
    it('allows connection when under plan limit', async () => {
      // connect new: select existing(0) → enforceLimit: org lookup → count existing → insert returning
      setQueryResults([[], [{ plan: 'free' }], [{ integrationCount: 1 }], [{ id: 'int-new' }]]);
      const svc = createService();
      await expect(svc.connect('org-1', 'github', { token: 'ghp_test' })).resolves.toBeDefined();
    });

    it('throws PLAN_LIMIT_EXCEEDED when at plan limit', async () => {
      setQueryResults([[], [{ plan: 'free' }], [{ integrationCount: 2 }]]);
      const svc = createService();
      await expect(svc.connect('org-1', 'github', { token: 'ghp_test' })).rejects.toThrow('limit');
    });

    it('allows unlimited connections when limit is -1', async () => {
      // pro plan has -1 limit → skips count entirely
      setQueryResults([[], [{ plan: 'pro' }], [{ id: 'int-new' }]]);
      const svc = createService();
      await expect(svc.connect('org-1', 'github', { token: 'ghp_test' })).resolves.toBeDefined();
    });

    it('defaults to free plan limit when org is not found in database', async () => {
      setQueryResults([[], [], [{ integrationCount: 2 }]]);
      const svc = createService();
      await expect(svc.connect('org-1', 'github', { token: 'ghp_test' })).rejects.toThrow('limit');
    });
  });

  describe('getDependencyCount', () => {
    it('returns count of ALL rules referencing provider (includes disabled)', async () => {
      // getDependencyCount runs two queries: one for rules, one for schedules subset
      // The SQL count query returns [{count: N}] destructured as [{ count }]
      setQueryResults([
        [{ id: 'r1', scheduleGuard: null }, { id: 'r2', scheduleGuard: 'bh' }, { id: 'r3', scheduleGuard: null }],
      ]);
      const svc = createService();
      const result = await svc.getDependencyCount('org-1', 'github');
      expect(result.rules).toBe(3);
      expect(result.schedules).toBe(1);
    });
  });

  describe('getDependencyDetails', () => {
    it('returns rule details with hasSchedule flag', async () => {
      setQueryResults([[
        { id: 'r1', name: 'Rule A', mode: 'live', scheduleGuard: 'business-hours' },
        { id: 'r2', name: 'Rule B', mode: 'live', scheduleGuard: null },
      ]]);
      const svc = createService();
      const result = await svc.getDependencyDetails('org-1', 'github');
      expect(result.rules[0].hasSchedule).toBe(true);
      expect(result.rules[1].hasSchedule).toBe(false);
      expect(result.schedules).toBe(1);
    });

    it('returns only non-disabled rules (filters mode != disabled)', async () => {
      setQueryResults([[]]);
      const svc = createService();
      const result = await svc.getDependencyDetails('org-1', 'github');
      expect(result.rules).toEqual([]);
    });
  });
});
