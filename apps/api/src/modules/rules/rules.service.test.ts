import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { PLAN_LIMITS } from '@tinyops/shared';
import { AppException } from '../../common/app-exception';

let queryResults: unknown[][] = [];
let queryIndex = 0;

function nextResult() {
  const result = queryResults[queryIndex];
  queryIndex++;
  if (result instanceof Error) throw result;
  return result ?? [];
}

const createChain = (): Record<string, unknown> => {
  const chain: Record<string, unknown> = {};
  const terminal = () => Promise.resolve(nextResult());
  const terminalOrChain = (..._args: unknown[]) => {
    const proxy = new Proxy(chain, {
      get(_, prop) {
        if (prop === 'then') return (...thenArgs: unknown[]) => terminal().then(...(thenArgs as [never]));
        return chain[prop as string];
      },
    });
    return proxy;
  };

  chain.select = terminalOrChain;
  chain.from = terminalOrChain;
  chain.where = terminalOrChain;
  chain.orderBy = terminalOrChain;
  chain.insert = terminalOrChain;
  chain.values = terminalOrChain;
  chain.update = terminalOrChain;
  chain.set = terminalOrChain;
  chain.delete = terminalOrChain;
  chain.limit = terminalOrChain;
  chain.offset = terminalOrChain;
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
  rules: {
    id: 'id',
    orgId: 'orgId',
    name: 'name',
    mode: 'mode',
    packId: 'packId',
    triggerType: 'triggerType',
    triggerConfig: 'triggerConfig',
    webhookSecret: 'webhookSecret',
    hmacSecret: 'hmacSecret',
    previousWebhookSecret: 'previousWebhookSecret',
    previousSecretExpiresAt: 'previousSecretExpiresAt',
    enabled: 'enabled',
  },
}));

vi.mock('drizzle-orm', () => ({
  eq: () => 'eq',
  and: () => 'and',
  sql: Object.assign((s: TemplateStringsArray, ..._v: unknown[]) => ({ strings: s }), { raw: (s: string) => s }),
  desc: () => 'desc',
  isNull: () => 'isNull',
  ne: () => 'ne',
  inArray: () => 'inArray',
  not: () => 'not',
}));

vi.mock('crypto', () => ({
  randomBytes: () => ({
    toString: () => 'deadbeef'.repeat(8),
  }),
}));

const mockParser = {
  parseOne: vi.fn(),
  parse: vi.fn(),
};

const mockValidator = {
  validate: vi.fn(),
};

const mockScheduler = {
  registerRule: vi.fn().mockResolvedValue(undefined),
  removeRuleJob: vi.fn().mockResolvedValue(undefined),
};

function createParsedRule(overrides: Record<string, unknown> = {}) {
  return {
    name: 'Test Rule',
    description: 'A test rule',
    trigger: { type: 'schedule', cron: '0 * * * *' },
    condition: { provider: 'github', check: 'repo.stars', operator: 'gt', value: 100 },
    action: { provider: 'slack', method: 'send_message', params: { channel: '#ops' } },
    schedule_guard: undefined,
    ...overrides,
  };
}

function createDbRule(overrides: Record<string, unknown> = {}) {
  return {
    id: 'rule-1',
    orgId: 'org-1',
    name: 'Test Rule',
    description: 'A test rule',
    yamlSource: 'name: Test Rule\ntrigger:\n  type: schedule\n  cron: "0 * * * *"',
    parsedRule: createParsedRule(),
    triggerType: 'schedule',
    triggerConfig: { type: 'schedule', cron: '0 * * * *' },
    conditionConfig: null,
    actionConfig: { provider: 'slack', method: 'send_message', params: { channel: '#ops' } },
    scheduleGuard: null,
    webhookSecret: null,
    hmacSecret: null,
    previousWebhookSecret: null,
    previousSecretExpiresAt: null,
    mode: 'live',
    enabled: true,
    packId: null,
    createdBy: null,
    updatedBy: null,
    createdAt: new Date(),
    updatedAt: new Date(),
    ...overrides,
  };
}

describe('RulesService', () => {
  let service: InstanceType<typeof import('./rules.service').RulesService>;

  beforeEach(async () => {
    vi.clearAllMocks();
    queryResults = [];
    queryIndex = 0;

    mockParser.parseOne.mockReturnValue(createParsedRule());
    mockParser.parse.mockReturnValue({ rules: [createParsedRule()], errors: [] });
    mockValidator.validate.mockReturnValue(undefined);
    mockScheduler.registerRule.mockResolvedValue(undefined);
    mockScheduler.removeRuleJob.mockResolvedValue(undefined);

    const mod = await import('./rules.service');
    service = new mod.RulesService(
      mockParser as never,
      mockValidator as never,
      mockScheduler as never,
      { add: vi.fn().mockResolvedValue(undefined) } as never,
      { add: vi.fn().mockResolvedValue(undefined) } as never,
    );
  });

  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllEnvs();
  });

  describe('create', () => {
    it('creates a rule and registers with scheduler', async () => {
      queryResults = [
        [{ count: 2 }],  // countByOrg for enforceRuleLimit
        [createDbRule()], // insert returning
      ];

      const result = await service.create('org-1', 'name: Test Rule', 'pro');

      expect(mockParser.parseOne).toHaveBeenCalledWith('name: Test Rule');
      expect(mockValidator.validate).toHaveBeenCalledOnce();
      expect(mockScheduler.registerRule).toHaveBeenCalledWith({
        id: 'rule-1',
        trigger: { type: 'schedule', cron: '0 * * * *' },
      });
      expect(result.id).toBe('rule-1');
    });

    it('generates webhook secret for webhook trigger rules', async () => {
      mockParser.parseOne.mockReturnValue(createParsedRule({
        trigger: { type: 'webhook', event: 'push', source: 'github' },
      }));

      queryResults = [
        [{ count: 0 }],
        [createDbRule({ webhookSecret: 'deadbeef'.repeat(8), triggerType: 'webhook' })],
      ];

      const result = await service.create('org-1', 'name: Webhook Rule', 'pro');

      expect(result.webhookSecret).toBe('deadbeef'.repeat(8));
    });

    it('sets webhookSecret to null for non-webhook triggers', async () => {
      mockParser.parseOne.mockReturnValue(createParsedRule({
        trigger: { type: 'poll', interval: '5m' },
      }));

      queryResults = [
        [{ count: 0 }],
        [createDbRule({ webhookSecret: null, triggerType: 'poll' })],
      ];

      const result = await service.create('org-1', 'name: Poll Rule', 'pro');

      expect(result.webhookSecret).toBeNull();
    });

    it('throws PLAN_LIMIT_EXCEEDED when at rule limit', async () => {
      queryResults = [
        [{ count: 50 }], // countByOrg = 50, pro limit is 50
      ];

      await expect(service.create('org-1', 'name: Rule', 'pro'))
        .rejects.toSatisfy((err: AppException) =>
          err instanceof AppException && err.code === 'PLAN_LIMIT_EXCEEDED',
        );
    });

    it('skips limit enforcement for unlimited plans', async () => {
      queryResults = [
        [createDbRule()], // insert returning (no countByOrg call for unlimited)
      ];

      const result = await service.create('org-1', 'name: Rule', 'team');

      expect(result.id).toBe('rule-1');
    });

    it('succeeds even when scheduler registration fails', async () => {
      mockScheduler.registerRule.mockRejectedValueOnce(new Error('Scheduler down'));

      queryResults = [
        [{ count: 0 }],
        [createDbRule()],
      ];

      const result = await service.create('org-1', 'name: Rule', 'pro');

      expect(result.id).toBe('rule-1');
    });
  });

  describe('createBatch', () => {
    it('creates multiple rules from batch yaml', async () => {
      const parsed1 = createParsedRule({ name: 'Rule A' });
      const parsed2 = createParsedRule({ name: 'Rule B' });
      mockParser.parse.mockReturnValue({ rules: [parsed1, parsed2], errors: [] });

      queryResults = [
        [{ count: 0 }],  // countByOrg for batch limit check
        [],              // pre-flight name conflict check (empty = no conflicts)
        [                // bulk insert returning both rules
          createDbRule({ name: 'Rule A', id: 'rule-a' }),
          createDbRule({ name: 'Rule B', id: 'rule-b' })
        ],
      ];

      const result = await service.createBatch('org-1', 'batch yaml', 'pro');

      expect(result.created).toHaveLength(2);
      expect(result.errors).toHaveLength(0);
      expect(mockScheduler.registerRule).toHaveBeenCalledTimes(2);
    });

    it('throws VALIDATION_FAILED when no valid rules found', async () => {
      mockParser.parse.mockReturnValue({ rules: [], errors: [{ message: 'Invalid' }] });

      await expect(service.createBatch('org-1', 'bad yaml', 'pro'))
        .rejects.toThrow(AppException);
    });

    it('throws PLAN_LIMIT_EXCEEDED when batch exceeds aggregate limit', async () => {
      const parsed1 = createParsedRule({ name: 'Rule A' });
      const parsed2 = createParsedRule({ name: 'Rule B' });
      mockParser.parse.mockReturnValue({ rules: [parsed1, parsed2], errors: [] });

      queryResults = [
        [{ count: 49 }], // countByOrg = 49, adding 2 would exceed 50
      ];

      await expect(service.createBatch('org-1', 'batch yaml', 'pro'))
        .rejects.toThrow(AppException);
    });

    it('validates each rule individually', async () => {
      const parsed1 = createParsedRule({ name: 'Rule A' });
      const parsed2 = createParsedRule({ name: 'Rule B' });
      mockParser.parse.mockReturnValue({ rules: [parsed1, parsed2], errors: [] });

      mockValidator.validate.mockImplementation(() => {});

      queryResults = [
        [{ count: 0 }],  // countByOrg
        [],              // pre-flight name conflict check
        [                // bulk insert
          createDbRule({ name: 'Rule A', id: 'rule-a' }),
          createDbRule({ name: 'Rule B', id: 'rule-b' })
        ],
      ];

      await service.createBatch('org-1', 'batch', 'pro');

      expect(mockValidator.validate).toHaveBeenCalledTimes(2); // validates each parsed rule once
    });

    it('skips limit check for unlimited plans', async () => {
      const parsed1 = createParsedRule({ name: 'Rule A' });
      mockParser.parse.mockReturnValue({ rules: [parsed1], errors: [] });

      queryResults = [
        // no countByOrg for batch (unlimited plan has maxRules: -1)
        [],  // pre-flight name conflict check
        [createDbRule({ name: 'Rule A', id: 'rule-a' })],  // bulk insert
      ];

      const result = await service.createBatch('org-1', 'yaml', 'team');

      expect(result.created).toHaveLength(1);
    });

    it('throws CONFLICT when name already exists (pre-flight check)', async () => {
      const parsed1 = createParsedRule({ name: 'Existing Rule' });
      mockParser.parse.mockReturnValue({ rules: [parsed1], errors: [] });

      queryResults = [
        [{ count: 0 }],  // countByOrg
        [{ name: 'Existing Rule' }],  // pre-flight check finds conflict
      ];

      await expect(service.createBatch('org-1', 'yaml', 'pro'))
        .rejects.toSatisfy((err: AppException) =>
          err instanceof AppException &&
          err.code === 'CONFLICT' &&
          err.message.includes('Existing Rule')
        );
    });
  });

  describe('findByIdAndOrg', () => {
    it('returns the rule when found', async () => {
      queryResults = [
        [createDbRule()],
      ];

      const result = await service.findByIdAndOrg('rule-1', 'org-1');

      expect(result).not.toBeNull();
      expect(result!.id).toBe('rule-1');
    });

    it('returns null when rule not found', async () => {
      queryResults = [[]];

      const result = await service.findByIdAndOrg('rule-missing', 'org-1');

      expect(result).toBeNull();
    });
  });

  describe('findById', () => {
    it('returns the rule when found', async () => {
      queryResults = [
        [createDbRule()],
      ];

      const result = await service.findById('rule-1');

      expect(result).not.toBeNull();
      expect(result!.id).toBe('rule-1');
    });

    it('returns null when rule not found', async () => {
      queryResults = [[]];

      const result = await service.findById('rule-missing');

      expect(result).toBeNull();
    });
  });

  describe('findByOrg', () => {
    it('returns paginated results with metadata', async () => {
      const ruleList = [createDbRule(), createDbRule({ id: 'rule-2' })];
      queryResults = [
        ruleList,
        [{ count: 25 }],
      ];

      const result = await service.findByOrg('org-1', 1, 20);

      expect(result.data).toHaveLength(2);
      expect(result.total).toBe(25);
      expect(result.page).toBe(1);
      expect(result.pageSize).toBe(20);
      expect(result.totalPages).toBe(2);
    });

    it('calculates offset from page number', async () => {
      queryResults = [
        [createDbRule()],
        [{ count: 40 }],
      ];

      const result = await service.findByOrg('org-1', 2, 20);

      expect(result.page).toBe(2);
    });

    it('returns empty data array when no rules exist', async () => {
      queryResults = [
        [],
        [{ count: 0 }],
      ];

      const result = await service.findByOrg('org-1');

      expect(result.data).toHaveLength(0);
      expect(result.total).toBe(0);
      expect(result.totalPages).toBe(0);
    });
  });

  describe('update', () => {
    it('updates rule and refreshes scheduler when mode is not disabled', async () => {
      queryResults = [
        [createDbRule({ mode: 'live' })], // findByIdAndOrg
        [createDbRule({ name: 'Updated' })], // update returning
      ];

      const result = await service.update('rule-1', 'org-1', 'name: Updated', 'pro');

      expect(mockParser.parseOne).toHaveBeenCalledWith('name: Updated');
      expect(mockScheduler.registerRule).toHaveBeenCalledWith(
        { id: 'rule-1', trigger: expect.objectContaining({ type: 'schedule' }) },
        { id: 'rule-1', trigger: expect.objectContaining({ type: 'schedule' }) },
      );
      expect(result.name).toBe('Updated');
    });

    it('throws NOT_FOUND when rule does not exist', async () => {
      queryResults = [[]];

      await expect(service.update('rule-missing', 'org-1', 'name: X', 'pro'))
        .rejects.toThrow(AppException);
    });

    it('skips scheduler update when mode is disabled', async () => {
      queryResults = [
        [createDbRule({ mode: 'disabled' })],
        [createDbRule({ name: 'Updated' })],
      ];

      await service.update('rule-1', 'org-1', 'name: Updated', 'pro');

      expect(mockScheduler.registerRule).not.toHaveBeenCalled();
    });

    it('enforces org ownership via findByIdAndOrg', async () => {
      queryResults = [[]], // findByIdAndOrg returns nothing for mismatched org

      await expect(service.update('rule-1', 'org-wrong', 'name: X', 'pro'))
        .rejects.toThrow(AppException);
    });
  });

  describe('delete', () => {
    it('removes rule from scheduler and database', async () => {
      queryResults = [
        [createDbRule()], // findByIdAndOrg
        [],              // delete
      ];

      const result = await service.delete('rule-1', 'org-1');

      expect(mockScheduler.removeRuleJob).toHaveBeenCalledWith({
        id: 'rule-1',
        trigger: { type: 'schedule', cron: '0 * * * *' },
      });
      expect(result.id).toBe('rule-1');
    });

    it('throws NOT_FOUND when rule does not exist', async () => {
      queryResults = [[]];

      await expect(service.delete('rule-missing', 'org-1'))
        .rejects.toThrow(AppException);
    });

    it('succeeds even when scheduler removal fails', async () => {
      mockScheduler.removeRuleJob.mockRejectedValueOnce(new Error('Queue error'));

      queryResults = [
        [createDbRule()],
        [],
      ];

      const result = await service.delete('rule-1', 'org-1');

      expect(result.id).toBe('rule-1');
    });
  });

  describe('toggle', () => {
    it('toggles disabled rule to live', async () => {
      const disabledRule = createDbRule({ mode: 'disabled', enabled: false });
      const liveRule = createDbRule({ mode: 'live', enabled: true });
      queryResults = [
        [disabledRule], // findByIdAndOrg for toggle
        [disabledRule], // findByIdAndOrg for setMode
        [liveRule],     // update returning in setMode
      ];

      const result = await service.toggle('rule-1', 'org-1');

      expect(result.mode).toBe('live');
    });

    it('toggles live rule to disabled', async () => {
      const liveRule = createDbRule({ mode: 'live', enabled: true });
      const disabledRule = createDbRule({ mode: 'disabled', enabled: false });
      queryResults = [
        [liveRule],      // findByIdAndOrg for toggle
        [liveRule],      // findByIdAndOrg for setMode
        [disabledRule],  // update returning in setMode
      ];

      const result = await service.toggle('rule-1', 'org-1');

      expect(result.mode).toBe('disabled');
    });
  });

  describe('setMode', () => {
    it('resets shadow counters when switching to shadow mode', async () => {
      queryResults = [
        [createDbRule({ mode: 'live' })],
        [createDbRule({ mode: 'shadow', shadowSuccessCount: 0, shadowEvaluationCount: 0 })],
      ];

      const result = await service.setMode('rule-1', 'org-1', 'shadow');

      expect(result.mode).toBe('shadow');
      expect(mockScheduler.registerRule).toHaveBeenCalled();
    });

    it('removes scheduler job when switching to disabled', async () => {
      queryResults = [
        [createDbRule({ mode: 'live' })],
        [createDbRule({ mode: 'disabled', enabled: false })],
      ];

      await service.setMode('rule-1', 'org-1', 'disabled');

      expect(mockScheduler.removeRuleJob).toHaveBeenCalledWith({
        id: 'rule-1',
        trigger: { type: 'schedule', cron: '0 * * * *' },
      });
    });

    it('registers scheduler job when switching to live', async () => {
      queryResults = [
        [createDbRule({ mode: 'disabled' })],
        [createDbRule({ mode: 'live', enabled: true })],
      ];

      await service.setMode('rule-1', 'org-1', 'live');

      expect(mockScheduler.registerRule).toHaveBeenCalledWith({
        id: 'rule-1',
        trigger: { type: 'schedule', cron: '0 * * * *' },
      });
    });

    it('throws NOT_FOUND when rule does not exist', async () => {
      queryResults = [[]];

      await expect(service.setMode('rule-missing', 'org-1', 'live'))
        .rejects.toThrow(AppException);
    });
  });

  describe('rotateWebhookSecret', () => {
    it('stores new secret and preserves old with expiry', async () => {
      const webhookRule = createDbRule({
        webhookSecret: 'old-secret-value',
        triggerType: 'webhook',
        triggerConfig: { type: 'webhook', event: 'push' },
      });
      const updatedRule = createDbRule({
        webhookSecret: 'deadbeef'.repeat(8),
        previousWebhookSecret: 'old-secret-value',
        previousSecretExpiresAt: new Date(),
      });

      queryResults = [
        [webhookRule],
        [updatedRule],
      ];

      const result = await service.rotateWebhookSecret('rule-1', 'org-1');

      expect(result.newSecret).toBe('deadbeef'.repeat(8));
      expect(result.oldSecretExpiresAt).toBeInstanceOf(Date);
    });

    it('throws VALIDATION_FAILED for non-webhook rule', async () => {
      queryResults = [
        [createDbRule({ webhookSecret: null })],
      ];

      await expect(service.rotateWebhookSecret('rule-1', 'org-1'))
        .rejects.toThrow(AppException);
    });

    it('throws NOT_FOUND when rule does not exist', async () => {
      queryResults = [[]];

      await expect(service.rotateWebhookSecret('rule-missing', 'org-1'))
        .rejects.toThrow(AppException);
    });
  });

  describe('setHmacSecret', () => {
    it('generates secret when enabling', async () => {
      queryResults = [
        [createDbRule()],
        [createDbRule({ hmacSecret: 'deadbeef'.repeat(8) })],
      ];

      const result = await service.setHmacSecret('rule-1', 'org-1', true);

      expect(result.hmacSecret).toBe('deadbeef'.repeat(8));
    });

    it('clears secret when disabling', async () => {
      queryResults = [
        [createDbRule({ hmacSecret: 'existing-secret' })],
        [createDbRule({ hmacSecret: null })],
      ];

      const result = await service.setHmacSecret('rule-1', 'org-1', false);

      expect(result.hmacSecret).toBeNull();
    });
  });

  describe('activatePack', () => {
    it('creates all rules in the pack', async () => {
      const parsed1 = createParsedRule({ name: 'Pack Rule 1', trigger: { type: 'schedule', cron: '0 * * * *' } });
      const parsed2 = createParsedRule({ name: 'Pack Rule 2', trigger: { type: 'poll', interval: '5m' } });
      mockParser.parseOne.mockReturnValueOnce(parsed1).mockReturnValueOnce(parsed2);

      queryResults = [
        [],              // check existing pack rules (empty = not activated)
        [{ count: 0 }],  // countByOrg for limit check
        [],              // pre-flight name conflict check
        [                // bulk insert returning both rules
          createDbRule({ id: 'pack-r1', name: 'Pack Rule 1', packId: 'pack-1' }),
          createDbRule({ id: 'pack-r2', name: 'Pack Rule 2', packId: 'pack-1', triggerType: 'poll' })
        ],
      ];

      const result = await service.activatePack('org-1', 'pack-1', ['yaml1', 'yaml2'], 'pro');

      expect(result).toHaveLength(2);
      expect(mockScheduler.registerRule).toHaveBeenCalledTimes(2);
    });

    it('throws CONFLICT when pack already activated', async () => {
      queryResults = [
        [createDbRule({ packId: 'pack-1' })], // existing pack rules found
      ];

      await expect(service.activatePack('org-1', 'pack-1', ['yaml'], 'pro'))
        .rejects.toThrow(AppException);
    });

    it('skips scheduler registration for webhook rules in pack', async () => {
      const webhookParsed = createParsedRule({
        name: 'Webhook Pack Rule',
        trigger: { type: 'webhook', event: 'push', source: 'github' },
      });
      mockParser.parseOne.mockReturnValue(webhookParsed);

      queryResults = [
        [],              // no existing pack rules
        [{ count: 0 }],  // countByOrg for limit check
        [],              // pre-flight name conflict check
        [createDbRule({ id: 'pack-r1', triggerType: 'webhook', packId: 'pack-1' })],  // bulk insert
      ];

      await service.activatePack('org-1', 'pack-1', ['yaml1'], 'pro');

      expect(mockScheduler.registerRule).not.toHaveBeenCalled();
    });

    it('registers non-webhook rules with scheduler', async () => {
      const scheduleParsed = createParsedRule({
        name: 'Schedule Pack Rule',
        trigger: { type: 'schedule', cron: '0 9 * * *' },
      });
      mockParser.parseOne.mockReturnValue(scheduleParsed);

      queryResults = [
        [],              // no existing pack rules
        [{ count: 0 }],  // countByOrg for limit check
        [],              // pre-flight name conflict check
        [createDbRule({ id: 'pack-r1', triggerType: 'schedule', packId: 'pack-1' })],  // bulk insert
      ];

      await service.activatePack('org-1', 'pack-1', ['yaml1'], 'pro');

      expect(mockScheduler.registerRule).toHaveBeenCalledWith({
        id: 'pack-r1',
        trigger: { type: 'schedule', cron: '0 9 * * *' },
      });
    });

    it('throws CONFLICT when pack rule name conflicts with existing rule', async () => {
      const parsed = createParsedRule({ name: 'Conflicting Name' });
      mockParser.parseOne.mockReturnValue(parsed);

      queryResults = [
        [],              // no existing pack rules (pack not activated)
        [{ count: 0 }],  // countByOrg
        [{ name: 'Conflicting Name' }],  // pre-flight check finds conflict
      ];

      await expect(service.activatePack('org-1', 'pack-1', ['yaml1'], 'pro'))
        .rejects.toSatisfy((err: AppException) =>
          err instanceof AppException &&
          err.code === 'CONFLICT' &&
          err.message.includes('Conflicting Name')
        );
    });
  });

  describe('deactivatePack', () => {
    it('removes scheduler jobs and deletes all pack rules', async () => {
      const packRules = [
        createDbRule({ id: 'pr-1', triggerType: 'schedule', triggerConfig: { type: 'schedule', cron: '0 * * * *' }, packId: 'pack-1' }),
        createDbRule({ id: 'pr-2', triggerType: 'poll', triggerConfig: { type: 'poll', interval: '5m' }, packId: 'pack-1' }),
      ];

      queryResults = [
        packRules,
        [],  // delete
      ];

      const result = await service.deactivatePack('org-1', 'pack-1');

      expect(mockScheduler.removeRuleJob).toHaveBeenCalledTimes(2);
      expect(result.deleted).toBe(2);
    });

    it('skips scheduler removal for webhook rules', async () => {
      const packRules = [
        createDbRule({ id: 'pr-1', triggerType: 'webhook', triggerConfig: { type: 'webhook', event: 'push' }, packId: 'pack-1' }),
        createDbRule({ id: 'pr-2', triggerType: 'schedule', triggerConfig: { type: 'schedule', cron: '0 * * * *' }, packId: 'pack-1' }),
      ];

      queryResults = [
        packRules,
        [],
      ];

      await service.deactivatePack('org-1', 'pack-1');

      expect(mockScheduler.removeRuleJob).toHaveBeenCalledTimes(1);
      expect(mockScheduler.removeRuleJob).toHaveBeenCalledWith({
        id: 'pr-2',
        trigger: { type: 'schedule', cron: '0 * * * *' },
      });
    });

    it('returns zero deleted for empty pack', async () => {
      queryResults = [
        [],  // no pack rules
        [],  // delete (no-op)
      ];

      const result = await service.deactivatePack('org-1', 'pack-1');

      expect(result.deleted).toBe(0);
      expect(mockScheduler.removeRuleJob).not.toHaveBeenCalled();
    });
  });

  describe('countByOrg', () => {
    it('counts non-pack rules only', async () => {
      queryResults = [
        [{ count: 7 }],
      ];

      const result = await service.countByOrg('org-1');

      expect(result).toBe(7);
    });

    it('returns zero when no rules exist', async () => {
      queryResults = [
        [{ count: 0 }],
      ];

      const result = await service.countByOrg('org-1');

      expect(result).toBe(0);
    });
  });
});
