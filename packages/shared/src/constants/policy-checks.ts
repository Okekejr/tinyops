export type CheckCategory = 'numeric' | 'string' | 'list' | 'boolean';

export const CHECK_CATEGORIES: Record<string, CheckCategory> = {
  'pr.lines_changed': 'numeric',
  'pr.age': 'numeric',
  'pr.age_hours': 'numeric',
  'repo.open_prs': 'numeric',
  'billing.mtd': 'numeric',
  'billing.projected': 'numeric',
  'pr.files': 'list',
  'pr.labels': 'list',
  'pr.review_status': 'string',
};

export const OPERATORS_BY_CATEGORY: Record<CheckCategory, string[]> = {
  numeric: ['gt', 'lt', 'eq', 'gte', 'lte'],
  string: ['eq', 'contains', 'not_contains', 'matches', 'is_empty', 'is_not_empty'],
  list: ['any_match', 'none_match', 'contains', 'not_contains', 'matches', 'is_empty', 'is_not_empty'],
  boolean: ['eq', 'is_empty', 'is_not_empty'],
};

export const ALL_OPERATORS = [
  'gt', 'lt', 'eq', 'gte', 'lte',
  'contains', 'not_contains', 'matches',
  'any_match', 'none_match',
  'is_empty', 'is_not_empty',
];

export const VALUE_HINTS: Record<string, string> = {
  'pr.lines_changed': '500',
  'pr.age': '3',
  'pr.age_hours': '24',
  'repo.open_prs': '10',
  'billing.mtd': '500',
  'billing.projected': '1000',
  'pr.files': '*.test.* (glob)',
  'pr.labels': 'bug',
  'pr.review_status': 'approved',
};

export function getOperatorsForCheck(check: string): string[] {
  const category = CHECK_CATEGORIES[check];
  return category ? OPERATORS_BY_CATEGORY[category] : ALL_OPERATORS;
}
