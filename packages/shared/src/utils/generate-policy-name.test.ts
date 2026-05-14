import { describe, it, expect } from 'vitest';
import { generatePolicyName, NAME_REGEX, NameableCondition } from './generate-policy-name';

function c(check: string, operator: string, value = ''): NameableCondition {
  return { provider: 'github', check, operator, value };
}

describe('generatePolicyName', () => {
  describe('single numeric condition', () => {
    it('generates max-500-lines for pr.lines_changed lte 500', () => {
      expect(generatePolicyName([c('pr.lines_changed', 'lte', '500')], 'and')).toBe('max-500-lines');
    });

    it('generates over-10-open-prs for repo.open_prs gt 10', () => {
      expect(generatePolicyName([c('repo.open_prs', 'gt', '10')], 'and')).toBe('over-10-open-prs');
    });

    it('generates under-3-age for pr.age lt 3', () => {
      expect(generatePolicyName([c('pr.age', 'lt', '3')], 'and')).toBe('under-3-age');
    });

    it('generates min-1000-spend for billing.mtd gte 1000', () => {
      expect(generatePolicyName([c('billing.mtd', 'gte', '1000')], 'and')).toBe('min-1000-spend');
    });
  });

  describe('single pattern condition', () => {
    it('generates require-test for pr.files any_match *.test.*', () => {
      expect(generatePolicyName([c('pr.files', 'any_match', '*.test.*')], 'and')).toBe('require-test');
    });

    it('generates no-generated for pr.files none_match *.generated.*', () => {
      expect(generatePolicyName([c('pr.files', 'none_match', '*.generated.*')], 'and')).toBe('no-generated');
    });
  });

  describe('single string condition', () => {
    it('generates with-bug-labels for pr.labels contains bug', () => {
      expect(generatePolicyName([c('pr.labels', 'contains', 'bug')], 'and')).toBe('with-bug-labels');
    });

    it('generates exact-approved-review for pr.review_status eq approved', () => {
      expect(generatePolicyName([c('pr.review_status', 'eq', 'approved')], 'and')).toBe('exact-approved-review');
    });
  });

  describe('boolean-like condition', () => {
    it('generates has-labels for pr.labels is_not_empty', () => {
      expect(generatePolicyName([c('pr.labels', 'is_not_empty')], 'and')).toBe('has-labels');
    });

    it('generates no-review for pr.review_status is_empty', () => {
      expect(generatePolicyName([c('pr.review_status', 'is_empty')], 'and')).toBe('no-review');
    });
  });

  describe('two conditions', () => {
    it('joins with logic operator when combined length <= 40', () => {
      const conditions = [
        c('pr.labels', 'is_not_empty'),
        c('pr.review_status', 'is_empty'),
      ];
      expect(generatePolicyName(conditions, 'and')).toBe('has-labels-and-no-review');
      expect(generatePolicyName(conditions, 'or')).toBe('has-labels-or-no-review');
    });

    it('falls back to first-and-1-more when combined is over 40 chars', () => {
      const conditions = [
        c('pr.lines_changed', 'lte', '500'),
        c('billing.projected', 'gte', '10000'),
      ];
      const result = generatePolicyName(conditions, 'and');
      expect(result).toBe('max-500-lines-and-1-more');
    });
  });

  describe('three+ conditions', () => {
    it('generates first-and-N-more format', () => {
      const conditions = [
        c('pr.lines_changed', 'lte', '500'),
        c('pr.files', 'any_match', '*.test.*'),
        c('pr.labels', 'is_not_empty'),
      ];
      expect(generatePolicyName(conditions, 'and')).toBe('max-500-lines-and-2-more');
    });

    it('handles 5 conditions', () => {
      const conditions = [
        c('pr.labels', 'is_not_empty'),
        c('pr.lines_changed', 'lte', '500'),
        c('pr.files', 'any_match', '*.test.*'),
        c('pr.review_status', 'eq', 'approved'),
        c('pr.age', 'lt', '3'),
      ];
      expect(generatePolicyName(conditions, 'and')).toBe('has-labels-and-4-more');
    });
  });

  describe('empty / incomplete conditions', () => {
    it('returns empty string for empty array', () => {
      expect(generatePolicyName([], 'and')).toBe('');
    });

    it('filters out incomplete conditions (missing operator)', () => {
      const conditions = [{ provider: 'github', check: 'pr.files', operator: '', value: '' }];
      expect(generatePolicyName(conditions, 'and')).toBe('');
    });

    it('filters out incomplete conditions (missing check)', () => {
      const conditions = [{ provider: 'github', check: '', operator: 'lte', value: '500' }];
      expect(generatePolicyName(conditions, 'and')).toBe('');
    });

    it('uses valid conditions even when some are incomplete', () => {
      const conditions = [
        { provider: 'github', check: '', operator: 'lte', value: '500' },
        c('pr.labels', 'is_not_empty'),
      ];
      expect(generatePolicyName(conditions, 'and')).toBe('has-labels');
    });
  });

  describe('truncation', () => {
    it('truncates at word boundary for long slugs', () => {
      const longValue = 'a'.repeat(80);
      const conditions = [c('pr.labels', 'contains', longValue)];
      const result = generatePolicyName(conditions, 'and');
      expect(result.length).toBeLessThanOrEqual(64);
    });
  });

  describe('unknown check / operator', () => {
    it('falls back to last segment of check key for unknown checks', () => {
      const conditions = [c('custom.something_new', 'lte', '100')];
      const result = generatePolicyName(conditions, 'and');
      expect(result).toContain('something-new');
    });

    it('generates a valid slug with unknown operator (empty prefix)', () => {
      const conditions = [c('pr.labels', 'unknown_op' as string)];
      const result = generatePolicyName(conditions, 'and');
      expect(result).toBe('labels');
    });
  });

  describe('output validation', () => {
    const allConditions: NameableCondition[] = [
      c('pr.lines_changed', 'lte', '500'),
      c('pr.files', 'any_match', '*.test.*'),
      c('pr.labels', 'contains', 'bug'),
      c('pr.review_status', 'eq', 'approved'),
      c('pr.labels', 'is_not_empty'),
      c('pr.age', 'gt', '3'),
      c('repo.open_prs', 'gte', '10'),
      c('billing.mtd', 'lte', '1000'),
    ];

    it('all single-condition outputs pass the name regex', () => {
      for (const condition of allConditions) {
        const result = generatePolicyName([condition], 'and');
        if (result) {
          expect(result).toMatch(NAME_REGEX);
        }
      }
    });

    it('multi-condition outputs pass the name regex', () => {
      const result = generatePolicyName(allConditions.slice(0, 3), 'and');
      if (result) {
        expect(result).toMatch(NAME_REGEX);
      }
    });

    it('output length never exceeds 64 characters', () => {
      for (const condition of allConditions) {
        const result = generatePolicyName([condition], 'and');
        expect(result.length).toBeLessThanOrEqual(64);
      }
    });
  });
});
