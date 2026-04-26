import { describe, it, expect } from 'vitest';
import { users, organizations, orgMembers, integrations, rules, executions } from './index';
import { getTableName } from 'drizzle-orm';

describe('database schema exports', () => {
  it('exports users table', () => {
    expect(users).toBeDefined();
    expect(getTableName(users)).toBe('users');
  });

  it('exports organizations table', () => {
    expect(organizations).toBeDefined();
    expect(getTableName(organizations)).toBe('organizations');
  });

  it('exports org_members table', () => {
    expect(orgMembers).toBeDefined();
    expect(getTableName(orgMembers)).toBe('org_members');
  });

  it('exports integrations table', () => {
    expect(integrations).toBeDefined();
    expect(getTableName(integrations)).toBe('integrations');
  });

  it('exports rules table', () => {
    expect(rules).toBeDefined();
    expect(getTableName(rules)).toBe('rules');
  });

  it('exports executions table', () => {
    expect(executions).toBeDefined();
    expect(getTableName(executions)).toBe('executions');
  });

  it('users table has expected columns', () => {
    const columns = Object.keys(users);
    expect(columns).toContain('id');
    expect(columns).toContain('email');
    expect(columns).toContain('passwordHash');
    expect(columns).toContain('githubId');
  });

  it('rules table has expected columns', () => {
    const columns = Object.keys(rules);
    expect(columns).toContain('id');
    expect(columns).toContain('orgId');
    expect(columns).toContain('yamlSource');
    expect(columns).toContain('parsedRule');
    expect(columns).toContain('triggerType');
    expect(columns).toContain('enabled');
  });

  it('executions table has expected columns', () => {
    const columns = Object.keys(executions);
    expect(columns).toContain('id');
    expect(columns).toContain('orgId');
    expect(columns).toContain('ruleId');
    expect(columns).toContain('idempotencyKey');
    expect(columns).toContain('status');
    expect(columns).toContain('durationMs');
  });
});
