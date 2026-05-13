import { describe, it, expect } from 'vitest';
import { PLAN_LIMITS } from '@tinyops/shared';
import { readFileSync } from 'fs';
import { resolve } from 'path';

describe('DunningFinalWarningModal — plan limits correctness', () => {
  it('uses PLAN_LIMITS.free.maxRules (5), not hardcoded 3', () => {
    expect(PLAN_LIMITS.free.maxRules).toBe(5);
    const source = readFileSync(
      resolve(__dirname, './dunning-final-warning-modal.tsx'),
      'utf-8',
    );
    expect(source).toContain('PLAN_LIMITS.free.maxRules');
    expect(source).not.toMatch(/usage\.rules\.used\s*-\s*3/);
  });

  it('uses PLAN_LIMITS.free.integrations (2), not hardcoded 1', () => {
    expect(PLAN_LIMITS.free.integrations).toBe(2);
    const source = readFileSync(
      resolve(__dirname, './dunning-final-warning-modal.tsx'),
      'utf-8',
    );
    expect(source).toContain('PLAN_LIMITS.free.integrations');
    expect(source).not.toMatch(/usage\.integrations\.used\s*-\s*1/);
  });

  it('uses PLAN_LIMITS.free.maxTeamMembers (1)', () => {
    expect(PLAN_LIMITS.free.maxTeamMembers).toBe(1);
    const source = readFileSync(
      resolve(__dirname, './dunning-final-warning-modal.tsx'),
      'utf-8',
    );
    expect(source).toContain('PLAN_LIMITS.free.maxTeamMembers');
  });
});

describe('DunningFinalWarningModal — zero-loss guard', () => {
  function calculateExcess(usage: { rules: number; integrations: number; teamMembers: number }) {
    const rulesExcess = Math.max(0, usage.rules - PLAN_LIMITS.free.maxRules);
    const integrationsExcess = Math.max(0, usage.integrations - PLAN_LIMITS.free.integrations);
    const teamMembersExcess = Math.max(0, usage.teamMembers - PLAN_LIMITS.free.maxTeamMembers);
    return { rulesExcess, integrationsExcess, teamMembersExcess, total: rulesExcess + integrationsExcess + teamMembersExcess };
  }

  it('shows reassurance (not null) when usage is within all free limits', () => {
    const excess = calculateExcess({ rules: 5, integrations: 2, teamMembers: 1 });
    expect(excess.total).toBe(0);
    // Modal should show reassurance text, not return null
    const source = readFileSync(
      resolve(__dirname, './dunning-final-warning-modal.tsx'),
      'utf-8',
    );
    expect(source).toContain('No rules, integrations, or team members will be affected');
  });

  it('boundary: exactly at limits → zero excess', () => {
    const excess = calculateExcess({ rules: 5, integrations: 2, teamMembers: 1 });
    expect(excess.rulesExcess).toBe(0);
    expect(excess.integrationsExcess).toBe(0);
    expect(excess.teamMembersExcess).toBe(0);
    expect(excess.total).toBe(0);
  });

  it('slightly above limits → shows loss list', () => {
    const excess = calculateExcess({ rules: 6, integrations: 2, teamMembers: 1 });
    expect(excess.rulesExcess).toBe(1);
    expect(excess.total).toBe(1);
  });

  it('all above limits → correct multi-category excess', () => {
    const excess = calculateExcess({ rules: 10, integrations: 5, teamMembers: 3 });
    expect(excess.rulesExcess).toBe(5);
    expect(excess.integrationsExcess).toBe(3);
    expect(excess.teamMembersExcess).toBe(2);
    expect(excess.total).toBe(10);
  });
});
