import { describe, it, expect } from 'vitest';
import { readFileSync, existsSync } from 'fs';
import { resolve } from 'path';
import { ruleSchema } from '@tinyops/shared';
import { parse as parseYaml } from 'yaml';
import { getRuleTemplates } from './resources/index.js';

const SKILL_ROOT = resolve(__dirname, '../../../.claude/skills/tinyops');

describe('TinyOps Claude Code Skill structure', () => {
  it('SKILL.md exists with valid frontmatter', () => {
    const path = resolve(SKILL_ROOT, 'SKILL.md');
    expect(existsSync(path)).toBe(true);

    const content = readFileSync(path, 'utf-8');
    expect(content).toMatch(/^---\n/);
    expect(content).toContain('name: tinyops');
    expect(content).toContain('description:');
  });

  it('references/tinyops-skill-guide.md exists', () => {
    const path = resolve(SKILL_ROOT, 'references/tinyops-skill-guide.md');
    expect(existsSync(path)).toBe(true);

    const content = readFileSync(path, 'utf-8');
    expect(content.length).toBeGreaterThan(5000);
  });

  it('examples/rule-creation.md exists', () => {
    const path = resolve(SKILL_ROOT, 'examples/rule-creation.md');
    expect(existsSync(path)).toBe(true);
  });

  it('examples/debugging.md exists', () => {
    const path = resolve(SKILL_ROOT, 'examples/debugging.md');
    expect(existsSync(path)).toBe(true);
  });

  it('has exactly 4 template files', () => {
    const templates = [
      'stale-pr-alert.yaml',
      'deploy-failure-alert.yaml',
      'large-pr-warning.yaml',
      'friday-deploy-block.yaml',
    ];
    for (const t of templates) {
      const path = resolve(SKILL_ROOT, 'templates', t);
      expect(existsSync(path), `${t} should exist`).toBe(true);
    }
  });
});

describe('Skill guide covers all required flows', () => {
  const guide = readFileSync(
    resolve(SKILL_ROOT, 'references/tinyops-skill-guide.md'),
    'utf-8',
  );

  it('contains Onboarding Flow', () => {
    expect(guide).toContain('## Onboarding Flow');
  });

  it('contains Rule Builder Flow', () => {
    expect(guide).toContain('## Rule Builder Flow');
  });

  it('contains Edit Flow', () => {
    expect(guide).toContain('## Edit Flow');
  });

  it('contains Debugging Flow', () => {
    expect(guide).toContain('## Debugging Flow');
  });

  it('contains Discovery Flow', () => {
    expect(guide).toContain('## Discovery Flow');
  });

  it('contains Management Flow', () => {
    expect(guide).toContain('## Management Flow');
  });

  it('contains Emergency Stop', () => {
    expect(guide).toContain('## Emergency Stop');
  });

  it('contains Global Behavioral Rules', () => {
    expect(guide).toContain('## Global Behavioral Rules');
  });

  it('contains MCP tool reference table', () => {
    expect(guide).toContain('## MCP Tools Used By This Skill');
  });

  it('references all 12 MCP tools', () => {
    const tools = [
      'list_rules', 'get_rule', 'list_executions', 'get_execution',
      'get_usage', 'create_rule', 'update_rule', 'promote_rule',
      'validate_rule_yaml', 'test_rule', 'set_rule_mode', 'delete_rule',
    ];
    for (const tool of tools) {
      expect(guide, `should reference tool: ${tool}`).toContain(tool);
    }
  });

  it('references all 4 MCP resources', () => {
    const resources = [
      'tinyops://providers',
      'tinyops://operators',
      'tinyops://plan-limits',
      'tinyops://rule-templates',
    ];
    for (const resource of resources) {
      expect(guide, `should reference resource: ${resource}`).toContain(resource);
    }
  });

  it('uses Watch/Live/Off terminology (not shadow/disabled in user output)', () => {
    expect(guide).toContain('Watch');
    expect(guide).toContain('Live');
    expect(guide).toContain('Off');
    expect(guide).toContain('API value `shadow` → display as "Watch"');
    expect(guide).toContain('API value `disabled` → display as "Off"');
  });

  it('documents test_rule must be called AFTER create_rule', () => {
    expect(guide).toContain('test_rule` requires an existing rule ID');
    expect(guide).toMatch(/validate.*create.*test/i);
  });

  it('documents glob syntax for matches operators (not regex)', () => {
    expect(guide).toContain('glob syntax');
    expect(guide).toContain('NOT regex');
  });
});

describe('Template YAML validity', () => {
  const templateFiles = [
    'stale-pr-alert.yaml',
    'deploy-failure-alert.yaml',
    'large-pr-warning.yaml',
    'friday-deploy-block.yaml',
  ];

  for (const file of templateFiles) {
    describe(file, () => {
      const content = readFileSync(resolve(SKILL_ROOT, 'templates', file), 'utf-8');
      const parsed = parseYaml(content);

      it('parses as valid YAML', () => {
        expect(parsed).toBeDefined();
        expect(parsed.name).toBeTruthy();
      });

      it('passes ruleSchema validation', () => {
        const result = ruleSchema.safeParse(parsed);
        if (!result.success) {
          console.error(`${file} validation errors:`, result.error.format());
        }
        expect(result.success).toBe(true);
      });

      it('has a valid trigger type', () => {
        expect(['schedule', 'webhook', 'poll']).toContain(parsed.trigger.type);
      });

      it('has a valid action with provider and method', () => {
        expect(parsed.action.provider).toBeTruthy();
        expect(parsed.action.method).toBeTruthy();
        expect(parsed.action.params).toBeDefined();
      });
    });
  }
});

describe('friday-deploy-block.yaml (bug fix verification)', () => {
  const content = readFileSync(
    resolve(SKILL_ROOT, 'templates/friday-deploy-block.yaml'),
    'utf-8',
  );
  const parsed = parseYaml(content);

  it('does NOT have a condition block (deploy_day check removed)', () => {
    expect(parsed.condition).toBeUndefined();
  });

  it('uses schedule_guard.days_of_week to enforce Friday-only', () => {
    expect(parsed.schedule_guard).toBeDefined();
    expect(parsed.schedule_guard.days_of_week).toEqual([5]);
  });

  it('uses webhook trigger for deployment events', () => {
    expect(parsed.trigger.type).toBe('webhook');
    expect(parsed.trigger.event).toBe('deployment');
  });
});

describe('MCP resource templates (tinyops://rule-templates)', () => {
  const templates = getRuleTemplates();

  const VALID_CHECKS: Record<string, string[]> = {
    github: [
      'pr.files', 'pr.labels', 'pr.review_status', 'repo.open_issues',
      'repo.open_prs', 'actions.status', 'pr.age', 'pr.age_hours',
      'pr.lines_changed', 'repo.pull_requests', 'actions.latest_run',
    ],
    vercel: [
      'billing.mtd', 'billing.projected', 'deployment.status',
      'deployment.domain', 'deployment.latest', 'deployment.list',
      'usage.bandwidth', 'usage.serverless_invocations',
    ],
    slack: ['channel.member_count'],
    supabase: ['table.{name}.count', 'auth.users_count', 'db.size', 'storage.usage', 'edge_functions.invocations'],
  };

  it('returns 6 templates', () => {
    expect(templates).toHaveLength(6);
  });

  for (const template of templates) {
    describe(`${template.name}`, () => {
      const parsed = parseYaml(template.yaml);

      it('passes ruleSchema validation', () => {
        const result = ruleSchema.safeParse(parsed);
        if (!result.success) {
          console.error(`${template.name} errors:`, result.error.format());
        }
        expect(result.success).toBe(true);
      });

      it('uses only implemented provider checks', () => {
        if (!parsed.condition) return;

        const provider = parsed.condition.provider;
        const check = parsed.condition.check;
        const validChecks = VALID_CHECKS[provider];

        expect(validChecks, `Unknown provider: ${provider}`).toBeDefined();
        expect(
          validChecks,
          `Check "${check}" is not implemented for provider "${provider}". Valid checks: ${validChecks?.join(', ')}`,
        ).toContain(check);
      });

      it('does not use the removed deploy_day check', () => {
        if (!parsed.condition) return;
        expect(parsed.condition.check).not.toBe('deploy_day');
      });
    });
  }
});
