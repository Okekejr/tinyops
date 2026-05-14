import { describe, it, expect } from 'vitest';
import { calculateProtectionScore, generateImprovements, type RuleInput, type PolicyInput, type PackInput } from './protection-score';

function makeRule(overrides: Partial<RuleInput> = {}): RuleInput {
  return {
    id: `rule-${Math.random().toString(36).slice(2, 8)}`,
    name: 'Test Rule',
    enabled: true,
    packId: 'pr-health',
    conditionConfig: { repo: 'owner/repo' },
    actionConfig: { repo: 'owner/repo' },
    ...overrides,
  };
}

function makePolicy(overrides: Partial<PolicyInput> = {}): PolicyInput {
  return {
    id: `policy-${Math.random().toString(36).slice(2, 8)}`,
    name: 'Test Policy',
    enforcementLevel: 'block',
    evaluationCount: 100,
    passCount: 95,
    failCount: 5,
    repos: ['owner/repo'],
    type: 'pr',
    isActive: true,
    ...overrides,
  };
}

const defaultPacks: PackInput[] = [
  { id: 'pr-health', liveRuleCount: 3 },
  { id: 'cost-guard', liveRuleCount: 1 },
  { id: 'deploy-safety', liveRuleCount: 1 },
];

describe('calculateProtectionScore', () => {
  it('returns 100 with all factors at max', () => {
    const rules = [
      makeRule({ packId: 'pr-health' }),
      makeRule({ packId: 'pr-health' }),
      makeRule({ packId: 'pr-health' }),
      makeRule({ packId: 'cost-guard' }),
      makeRule({ packId: 'deploy-safety' }),
    ];
    const policies = [
      makePolicy({ type: 'pr', enforcementLevel: 'block', evaluationCount: 100, passCount: 100 }),
      makePolicy({ type: 'deploy', enforcementLevel: 'block', evaluationCount: 100, passCount: 100 }),
      makePolicy({ type: 'org', enforcementLevel: 'block', evaluationCount: 100, passCount: 100 }),
    ];
    const result = calculateProtectionScore(rules, policies, defaultPacks);
    expect(result.protectionScore).toBe(100);
    expect(result.scoreFactors).toHaveLength(6);
  });

  it('returns infrastructure health baseline with no packs and no policies', () => {
    const result = calculateProtectionScore([], [], defaultPacks);
    const infraFactor = result.scoreFactors.find((f) => f.id === 'infrastructureHealth');
    expect(infraFactor).toBeDefined();
    expect(infraFactor!.earned).toBeGreaterThan(0);
    expect(result.protectionScore).toBeLessThan(10);
    expect(result.scoreMeta.scoreLabel).toBe('Getting Started');
  });

  it('redistributes pass rate weight during cold-start (< 10 evals)', () => {
    const rules = [makeRule({ packId: 'pr-health' })];
    const policies = [makePolicy({ evaluationCount: 5, passCount: 5, type: 'pr' })];
    const result = calculateProtectionScore(rules, policies, defaultPacks);

    expect(result.scoreMeta.isWarmingUp).toBe(true);
    expect(result.scoreFactors).toHaveLength(5);
    expect(result.scoreFactors.find((f) => f.id === 'passRate')).toBeUndefined();

    const totalMax = result.scoreFactors.reduce((sum, f) => sum + f.max, 0);
    expect(totalMax).toBeGreaterThan(90);
  });

  it('computes correct weighted enforcement factor with mixed levels', () => {
    const rules = [makeRule()];
    const policies = [
      makePolicy({ enforcementLevel: 'block', evaluationCount: 50, passCount: 48 }),
      makePolicy({ enforcementLevel: 'warn', evaluationCount: 50, passCount: 48 }),
      makePolicy({ enforcementLevel: 'advisory', evaluationCount: 50, passCount: 48 }),
    ];
    const result = calculateProtectionScore(rules, policies, defaultPacks);
    const enforcement = result.scoreFactors.find((f) => f.id === 'enforcementStrength')!;
    // (1.0 + 0.5 + 0.2) / 3 * 20 = 11.33
    expect(enforcement.earned).toBeCloseTo(11.3, 0);
  });

  it('gives 25 pts for repo coverage when repos exist, 0 when none', () => {
    const withRepos = calculateProtectionScore(
      [makeRule({ conditionConfig: { repo: 'owner/repo' }, actionConfig: {} })],
      [makePolicy({ evaluationCount: 50, passCount: 48 })],
      defaultPacks,
    );
    const repoCov = withRepos.scoreFactors.find((f) => f.id === 'repoCoverage')!;
    expect(repoCov.earned).toBe(25);

    const noRepos = calculateProtectionScore(
      [makeRule({ conditionConfig: {}, actionConfig: {} })],
      [makePolicy({ repos: [], evaluationCount: 50, passCount: 48 })],
      defaultPacks,
    );
    const noRepoCov = noRepos.scoreFactors.find((f) => f.id === 'repoCoverage')!;
    expect(noRepoCov.earned).toBe(0);
  });

  it('returns correct score label at boundary values', () => {
    const maxRules = (n: number) => Array.from({ length: n }, (_, i) =>
      makeRule({ packId: i < 3 ? 'pr-health' : i < 4 ? 'cost-guard' : 'deploy-safety' }),
    );

    // 0 → Getting Started
    const r0 = calculateProtectionScore([], [], defaultPacks);
    expect(r0.scoreMeta.scoreLabel).toBe('Getting Started');

    // All rules enabled + repos + block enforcement + all types + high pass rate = 100 → Locked Down
    const rMax = calculateProtectionScore(
      maxRules(5),
      [
        makePolicy({ type: 'pr', enforcementLevel: 'block', evaluationCount: 100, passCount: 100 }),
        makePolicy({ type: 'deploy', enforcementLevel: 'block', evaluationCount: 100, passCount: 100 }),
        makePolicy({ type: 'org', enforcementLevel: 'block', evaluationCount: 100, passCount: 100 }),
      ],
      defaultPacks,
    );
    expect(rMax.scoreMeta.scoreLabel).toBe('Locked Down');
  });

  it('isWarmingUp is true when totalEvaluations < 10', () => {
    const result = calculateProtectionScore(
      [makeRule()],
      [makePolicy({ evaluationCount: 5, passCount: 5 })],
      defaultPacks,
    );
    expect(result.scoreMeta.isWarmingUp).toBe(true);
    expect(result.scoreMeta.totalEvaluations).toBe(5);
  });

  it('isWarmingUp is false when totalEvaluations >= 10', () => {
    const result = calculateProtectionScore(
      [makeRule()],
      [makePolicy({ evaluationCount: 50, passCount: 48 })],
      defaultPacks,
    );
    expect(result.scoreMeta.isWarmingUp).toBe(false);
  });
});

describe('generateImprovements', () => {
  it('returns suggestions sorted by points descending', () => {
    const factors = calculateProtectionScore(
      [makeRule()],
      [makePolicy({ enforcementLevel: 'advisory', evaluationCount: 50, passCount: 40 })],
      defaultPacks,
    );
    const sorted = factors.improvements;
    for (let i = 1; i < sorted.length; i++) {
      expect(sorted[i - 1].points).toBeGreaterThanOrEqual(sorted[i].points);
    }
  });

  it('only suggests actions for factors below max', () => {
    const rules = Array.from({ length: 5 }, (_, i) =>
      makeRule({ packId: i < 3 ? 'pr-health' : i < 4 ? 'cost-guard' : 'deploy-safety' }),
    );
    const policies = [
      makePolicy({ type: 'pr', enforcementLevel: 'block', evaluationCount: 100, passCount: 100 }),
      makePolicy({ type: 'deploy', enforcementLevel: 'block', evaluationCount: 100, passCount: 100 }),
      makePolicy({ type: 'org', enforcementLevel: 'block', evaluationCount: 100, passCount: 100 }),
    ];
    const result = calculateProtectionScore(rules, policies, defaultPacks);
    expect(result.improvements).toHaveLength(0);
  });

  it('limits to 5 suggestions', () => {
    const rules = [
      makeRule({ enabled: false, name: 'Rule A' }),
      makeRule({ enabled: false, name: 'Rule B' }),
      makeRule({ enabled: false, name: 'Rule C' }),
    ];
    const policies = [
      makePolicy({ enforcementLevel: 'advisory', evaluationCount: 50, passCount: 30 }),
    ];
    const result = calculateProtectionScore(rules, policies, defaultPacks);
    expect(result.improvements.length).toBeLessThanOrEqual(5);
  });
});
