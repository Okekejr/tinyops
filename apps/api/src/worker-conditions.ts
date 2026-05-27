import { createGlobMatcher } from '@tinyops/shared';

export interface ConditionEvalResult {
  passed: boolean;
  actualValue: unknown;
  typeMismatch?: { actual: string; expected: string; operator: string; message: string };
}

export function evaluateCondition(
  condition: { check: string; operator: string; value: unknown },
  data: unknown,
): ConditionEvalResult {
  let value: unknown;
  if (data != null && typeof data === 'object' && !Array.isArray(data)) {
    const obj = data as Record<string, unknown>;
    if ('value' in obj && obj.value !== undefined) {
      value = obj.value;
    } else {
      const nested = getNestedValue(data, condition.check);
      value = nested !== undefined ? nested : data;
    }
  } else {
    value = data;
  }
  const passed = compare(value, condition.operator, condition.value);
  const typeMismatch = !passed
    ? detectTypeMismatch(value, condition.operator, condition.value)
    : undefined;
  return { passed, actualValue: value, typeMismatch };
}

export function getNestedValue(data: unknown, path: string): unknown {
  if (data == null) return undefined;
  const keys = path.split('.');
  let current: unknown = data;
  for (const key of keys) {
    if (current == null || typeof current !== 'object') return undefined;
    current = (current as Record<string, unknown>)[key];
  }
  return current;
}

export function compare(actual: unknown, operator: string, expected: unknown): boolean {
  const numericOps = ['gt', 'lt', 'gte', 'lte'];
  if (numericOps.includes(operator)) {
    const a = Number(actual);
    const b = Number(expected);
    if (isNaN(a) || isNaN(b)) return false;
    if (operator === 'gt') return a > b;
    if (operator === 'lt') return a < b;
    if (operator === 'gte') return a >= b;
    if (operator === 'lte') return a <= b;
  }
  switch (operator) {
    case 'eq': return looseEqual(actual, expected);
    case 'contains': return String(actual).includes(String(expected));
    case 'not_contains': return !String(actual).includes(String(expected));
    case 'is_empty': return isEmpty(actual);
    case 'is_not_empty': return !isEmpty(actual);
    case 'matches': return createGlobMatcher(String(expected))(String(actual));
    case 'none_match': {
      const items = asArray(actual);
      const matcher = createGlobMatcher(String(expected));
      return items.every((item) => !matcher(String(item)));
    }
    case 'any_match': {
      const items = asArray(actual);
      const matcher = createGlobMatcher(String(expected));
      return items.some((item) => matcher(String(item)));
    }
    default: return false;
  }
}

export function detectTypeMismatch(
  actual: unknown,
  operator: string,
  expected: unknown,
): { actual: string; expected: string; operator: string; message: string } | undefined {
  const numericOps = ['gt', 'lt', 'gte', 'lte'];
  if (!numericOps.includes(operator)) return undefined;
  const a = Number(actual);
  const b = Number(expected);
  if (!isNaN(a) && !isNaN(b)) return undefined;
  const opLabels: Record<string, string> = { gt: 'greater than', lt: 'less than', gte: 'at least', lte: 'at most' };
  const opLabel = opLabels[operator] ?? operator;
  return {
    actual: `${String(actual)} (${isNaN(a) ? 'not a number' : 'number'})`,
    expected: `${String(expected)} (${isNaN(b) ? 'not a number' : 'number'})`,
    operator,
    message: `Rule cannot evaluate: the value "${String(actual)}" from your data source is not a number. Expected a numeric value to check if it is ${opLabel} ${String(expected)}.`,
  };
}

export function asArray(value: unknown): unknown[] {
  if (Array.isArray(value)) return value;
  if (value == null) return [];
  return [value];
}

function looseEqual(a: unknown, b: unknown): boolean {
  if (a === b) return true;
  if (typeof a === 'number' || typeof b === 'number') {
    return Number(a) === Number(b);
  }
  return String(a) === String(b);
}

function isEmpty(value: unknown): boolean {
  if (value == null) return true;
  if (typeof value === 'string') return value.length === 0;
  if (Array.isArray(value)) return value.length === 0;
  return false;
}

export interface UnwrappedConditionData {
  result: unknown;
  meta?: { pr?: { title: string; number: number; url: string } };
}

export function unwrapConditionData(conditionData: unknown): UnwrappedConditionData {
  if (conditionData != null && typeof conditionData === 'object' && !Array.isArray(conditionData)) {
    const obj = conditionData as Record<string, unknown>;
    if ('value' in obj && obj.value !== undefined) {
      const pr = 'pr' in obj ? obj.pr as { title: string; number: number; url: string } : undefined;
      return { result: obj.value, meta: pr ? { pr } : undefined };
    }
  }
  return { result: conditionData };
}
