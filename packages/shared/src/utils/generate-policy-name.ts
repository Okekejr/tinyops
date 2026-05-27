export interface NameableCondition {
  provider: string;
  check: string;
  operator: string;
  value: string;
}

const CHECK_SHORT_NAMES: Record<string, string> = {
  'pr.lines_changed': 'lines',
  'pr.files': 'files',
  'pr.labels': 'labels',
  'pr.review_status': 'review',
  'pr.age': 'age',
  'pr.age_hours': 'age-hours',
  'repo.open_prs': 'open-prs',
  'billing.mtd': 'spend',
  'billing.projected': 'projected-spend',
};

const OPERATOR_PREFIXES: Record<string, string> = {
  lte: 'max',
  lt: 'under',
  gte: 'min',
  gt: 'over',
  eq: 'exact',
  contains: 'with',
  not_contains: 'without',
  any_match: 'require',
  none_match: 'no',
  is_empty: 'no',
  is_not_empty: 'has',
  matches: 'match',
};

export const NAME_REGEX = /^[a-zA-Z0-9][a-zA-Z0-9 _-]*$/;

export function generatePolicyName(
  conditions: NameableCondition[],
  logic: 'and' | 'or',
): string {
  const valid = conditions.filter(c => c.provider && c.check && c.operator);
  if (valid.length === 0) return '';

  const first = buildSlugForCondition(valid[0]);
  if (!first) return '';

  let slug: string;
  if (valid.length === 1) {
    slug = truncateSlug(first);
  } else if (valid.length === 2) {
    const second = buildSlugForCondition(valid[1]);
    const combined = `${first}-${logic}-${second}`;
    slug = combined.length <= 40 ? truncateSlug(combined) : truncateSlug(`${first}-and-1-more`);
  } else {
    slug = truncateSlug(`${first}-and-${valid.length - 1}-more`);
  }

  if (!slug || !NAME_REGEX.test(slug)) return '';
  return slug;
}

function buildSlugForCondition(c: NameableCondition): string {
  const checkName = CHECK_SHORT_NAMES[c.check] || c.check.split('.').pop() || 'check';
  const prefix = OPERATOR_PREFIXES[c.operator] || '';

  if (c.value && !isNaN(Number(c.value))) {
    return `${prefix}-${c.value}-${checkName}`;
  }

  if (['any_match', 'none_match'].includes(c.operator) && c.value) {
    const valueSlug = c.value
      .replace(/\*\./g, '')
      .replace(/\.\*/g, '')
      .replace(/[^a-zA-Z0-9-]/g, '-')
      .replace(/-+/g, '-')
      .replace(/^-|-$/g, '');
    return `${prefix}-${valueSlug}`;
  }

  if (['is_empty', 'is_not_empty'].includes(c.operator)) {
    return `${prefix}-${checkName}`;
  }

  if (c.value) {
    const valueSlug = c.value
      .toLowerCase()
      .replace(/[^a-z0-9-]/g, '-')
      .replace(/-+/g, '-')
      .replace(/^-|-$/g, '')
      .slice(0, 20);
    return `${prefix}-${valueSlug}-${checkName}`;
  }

  return `${prefix}-${checkName}`;
}

function truncateSlug(slug: string): string {
  const cleaned = slug
    .toLowerCase()
    .replace(/[^a-z0-9-]/g, '-')
    .replace(/-+/g, '-')
    .replace(/^-|-$/g, '');

  if (cleaned.length <= 64) return cleaned;

  const truncated = cleaned.slice(0, 64);
  const lastHyphen = truncated.lastIndexOf('-');
  return lastHyphen > 10 ? truncated.slice(0, lastHyphen) : truncated;
}
