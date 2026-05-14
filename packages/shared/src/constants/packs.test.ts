import { describe, it, expect } from 'vitest';
import { ruleSchema } from '../validation/rule-schema';
import { PACK_REGISTRY, CATEGORIES, type PackDefinition } from './packs';
import { COST_GUARD_PACK_ID, COST_GUARD_RULES } from './cost-guard-pack';
import { DEPLOY_SAFETY_PACK_ID, DEPLOY_SAFETY_RULES } from './deploy-safety-pack';
import { PR_HEALTH_PACK_ID } from './pr-health-pack';
import { SUPPORTED_PROVIDERS } from './integrations';

describe('PACK_REGISTRY', () => {
  const packs = Object.values(PACK_REGISTRY);

  it('contains exactly 3 packs', () => {
    expect(packs).toHaveLength(3);
  });

  it('includes pr-health, cost-guard, and deploy-safety', () => {
    expect(Object.keys(PACK_REGISTRY)).toEqual(
      expect.arrayContaining([PR_HEALTH_PACK_ID, COST_GUARD_PACK_ID, DEPLOY_SAFETY_PACK_ID]),
    );
  });

  it.each(packs)('$name has all required fields', (pack: PackDefinition) => {
    expect(pack.id).toBeTruthy();
    expect(pack.name).toBeTruthy();
    expect(pack.category).toBeTruthy();
    expect(pack.description).toBeTruthy();
    expect(Array.isArray(pack.requiredIntegrations)).toBe(true);
    expect(Array.isArray(pack.optionalIntegrations)).toBe(true);
    expect(typeof pack.liveRuleCount).toBe('number');
    expect(typeof pack.optionalRuleCount).toBe('number');
    expect(typeof pack.comingSoonCount).toBe('number');
    expect(pack.rules).toBeTruthy();
  });

  it.each(packs)(
    '$name required integrations are all known providers',
    (pack: PackDefinition) => {
      for (const provider of pack.requiredIntegrations) {
        expect(SUPPORTED_PROVIDERS).toContain(provider);
      }
    },
  );

  it.each(packs)(
    '$name optional integrations are all known providers',
    (pack: PackDefinition) => {
      for (const provider of pack.optionalIntegrations) {
        expect(SUPPORTED_PROVIDERS).toContain(provider);
      }
    },
  );

  it.each(packs)(
    '$name id matches its registry key',
    (pack: PackDefinition) => {
      expect(PACK_REGISTRY[pack.id]?.id).toBe(pack.id);
    },
  );
});

describe('CATEGORIES', () => {
  it('has one category per pack', () => {
    const packCategories = new Set(Object.values(PACK_REGISTRY).map((p) => p.category));
    const categoryIds = new Set(CATEGORIES.map((c) => c.id));
    expect(categoryIds).toEqual(packCategories);
  });

  it('each category has a label and icon', () => {
    for (const cat of CATEGORIES) {
      expect(cat.label).toBeTruthy();
      expect(cat.icon).toBeTruthy();
    }
  });
});

describe('Cost Guard YAML validity', () => {
  it('vercelBudgetAlert produces valid YAML that passes ruleSchema', () => {
    const yaml = COST_GUARD_RULES.vercelBudgetAlert.yaml({ threshold: 50, channel: '#alerts' });
    const parsed = parseYamlLike(yaml);
    const result = ruleSchema.safeParse(parsed);
    expect(result.success).toBe(true);
  });

  it('supabaseRowLimit produces valid YAML that passes ruleSchema', () => {
    const yaml = COST_GUARD_RULES.supabaseRowLimit.yaml({ threshold: 10000, tableName: 'users' });
    const parsed = parseYamlLike(yaml);
    const result = ruleSchema.safeParse(parsed);
    expect(result.success).toBe(true);
  });

  it('vercelBudgetAlert uses billing.mtd check (not billing.mtd_spend)', () => {
    const yaml = COST_GUARD_RULES.vercelBudgetAlert.yaml({ threshold: 50, channel: '#alerts' });
    expect(yaml).toContain('check: billing.mtd');
    expect(yaml).not.toContain('billing.mtd_spend');
  });

  it('supabaseRowLimit uses table.{name}.count pattern', () => {
    const yaml = COST_GUARD_RULES.supabaseRowLimit.yaml({ threshold: 5000, tableName: 'orders' });
    expect(yaml).toContain('check: table.orders.count');
  });

  it('vercelBudgetAlert action uses method + params (not type)', () => {
    const yaml = COST_GUARD_RULES.vercelBudgetAlert.yaml({ threshold: 50, channel: '#billing' });
    expect(yaml).toContain('method: send_message');
    expect(yaml).toContain('params:');
    expect(yaml).not.toMatch(/^\s+type: send_message/m);
  });

  it('vercelBudgetAlert uses configurable channel', () => {
    const yaml = COST_GUARD_RULES.vercelBudgetAlert.yaml({ threshold: 50, channel: '#my-channel' });
    expect(yaml).toContain('#my-channel');
  });
});

describe('Deploy Safety YAML validity', () => {
  it('deployNotification produces valid YAML that passes ruleSchema', () => {
    const yaml = DEPLOY_SAFETY_RULES.deployNotification.yaml({ repo: 'org/repo', channel: '#deploys' });
    const parsed = parseYamlLike(yaml);
    const result = ruleSchema.safeParse(parsed);
    expect(result.success).toBe(true);
  });

  it('deployNotification condition uses "ref" (not "push.ref")', () => {
    const yaml = DEPLOY_SAFETY_RULES.deployNotification.yaml({ repo: 'org/repo', channel: '#deploys' });
    expect(yaml).toContain('check: ref');
    expect(yaml).not.toContain('check: push.ref');
  });

  it('deployNotification condition includes provider: github', () => {
    const yaml = DEPLOY_SAFETY_RULES.deployNotification.yaml({ repo: 'org/repo', channel: '#deploys' });
    expect(yaml).toContain('provider: github');
  });

  it('deployNotification action uses method + params', () => {
    const yaml = DEPLOY_SAFETY_RULES.deployNotification.yaml({ repo: 'org/repo', channel: '#ops' });
    expect(yaml).toContain('method: send_message');
    expect(yaml).toContain('params:');
  });

  it('deployNotification uses configurable channel', () => {
    const yaml = DEPLOY_SAFETY_RULES.deployNotification.yaml({ repo: 'org/repo', channel: '#ops' });
    expect(yaml).toContain('#ops');
  });

  it('fridayDeployWarning is coming_soon', () => {
    expect(DEPLOY_SAFETY_RULES.fridayDeployWarning.status).toBe('coming_soon');
  });
});

describe('Pack rule counts match', () => {
  it('Cost Guard liveRuleCount matches actual live non-optional rules', () => {
    const pack = PACK_REGISTRY[COST_GUARD_PACK_ID];
    const liveNonOptional = Object.values(COST_GUARD_RULES).filter(
      (r) => r.status === 'live' && !r.optional,
    ).length;
    expect(pack.liveRuleCount).toBe(liveNonOptional);
  });

  it('Cost Guard optionalRuleCount matches actual optional live rules', () => {
    const pack = PACK_REGISTRY[COST_GUARD_PACK_ID];
    const optionalLive = Object.values(COST_GUARD_RULES).filter(
      (r) => r.status === 'live' && r.optional,
    ).length;
    expect(pack.optionalRuleCount).toBe(optionalLive);
  });

  it('Deploy Safety liveRuleCount matches actual non-optional live rules', () => {
    const pack = PACK_REGISTRY[DEPLOY_SAFETY_PACK_ID];
    const live = Object.values(DEPLOY_SAFETY_RULES).filter(
      (r) => r.status === 'live' && !r.optional,
    ).length;
    expect(pack.liveRuleCount).toBe(live);
  });

  it('Deploy Safety optionalRuleCount matches actual optional live rules', () => {
    const pack = PACK_REGISTRY[DEPLOY_SAFETY_PACK_ID];
    const optionalLive = Object.values(DEPLOY_SAFETY_RULES).filter(
      (r) => r.status === 'live' && r.optional,
    ).length;
    expect(pack.optionalRuleCount).toBe(optionalLive);
  });

  it('Deploy Safety comingSoonCount matches', () => {
    const pack = PACK_REGISTRY[DEPLOY_SAFETY_PACK_ID];
    const comingSoon = Object.values(DEPLOY_SAFETY_RULES).filter(
      (r) => r.status === 'coming_soon',
    ).length;
    expect(pack.comingSoonCount).toBe(comingSoon);
  });
});

/**
 * Minimal YAML-like parser that handles the indented key: value format
 * used by the pack rule YAML templates. Not a real YAML parser — just
 * enough to produce the object shape ruleSchema expects.
 */
function parseYamlLike(yaml: string): Record<string, unknown> {
  const result: Record<string, unknown> = {};
  const lines = yaml.trim().split('\n');
  let currentSection: string | null = null;
  let currentSubSection: string | null = null;

  for (const rawLine of lines) {
    const line = rawLine.trimEnd();
    if (!line.trim() || line.trim().startsWith('#')) continue;

    const indent = line.length - line.trimStart().length;
    const trimmed = line.trim();
    const colonIdx = trimmed.indexOf(':');
    if (colonIdx === -1) continue;

    const key = trimmed.slice(0, colonIdx).trim();
    const rawVal = trimmed.slice(colonIdx + 1).trim();

    if (indent === 0) {
      if (!rawVal) {
        currentSection = key;
        currentSubSection = null;
        if (!result[key]) result[key] = {};
      } else {
        result[key] = cleanValue(rawVal);
        currentSection = null;
      }
    } else if (indent <= 2 && currentSection) {
      const section = result[currentSection] as Record<string, unknown>;
      if (!rawVal) {
        currentSubSection = key;
        section[key] = {};
      } else {
        section[key] = cleanValue(rawVal);
        currentSubSection = null;
      }
    } else if (indent <= 6 && currentSection && currentSubSection) {
      const section = result[currentSection] as Record<string, unknown>;
      const sub = section[currentSubSection] as Record<string, unknown>;
      sub[key] = cleanValue(rawVal);
    }
  }

  return result;
}

function cleanValue(val: string): string | number | boolean {
  const unquoted = val.replace(/^["']|["']$/g, '');
  if (!isNaN(Number(unquoted)) && unquoted !== '') return Number(unquoted);
  if (unquoted === 'true') return true;
  if (unquoted === 'false') return false;
  return unquoted;
}
