import { Injectable } from '@nestjs/common';
import type { ConditionConfig, Operator, ConditionResult } from '@tinyops/shared';

@Injectable()
export class ConditionService {
  evaluate(condition: ConditionConfig, data: unknown): ConditionResult {
    // If data is a plain object, try nested path lookup. If lookup fails, fall
    // back to data itself (provider may have already resolved the value).
    // Primitives and arrays are used directly — the provider already resolved them.
    let value: unknown;
    if (data != null && typeof data === 'object' && !Array.isArray(data)) {
      const nested = getNestedValue(data, condition.check);
      value = nested !== undefined ? nested : data;
    } else {
      value = data;
    }
    const passed = this.compare(value, condition.operator, condition.value);
    return { passed, actualValue: value };
  }

  private compare(actual: unknown, operator: Operator, expected: unknown): boolean {
    switch (operator) {
      case 'gt':
        return Number(actual) > Number(expected);
      case 'lt':
        return Number(actual) < Number(expected);
      case 'eq':
        return this.looseEqual(actual, expected);
      case 'gte':
        return Number(actual) >= Number(expected);
      case 'lte':
        return Number(actual) <= Number(expected);
      case 'contains':
        return String(actual).includes(String(expected));
      case 'not_contains':
        return !String(actual).includes(String(expected));
      case 'matches':
        return globMatch(String(actual), String(expected));
      case 'none_match':
        return this.asArray(actual).every((item) => !globMatch(String(item), String(expected)));
      case 'any_match':
        return this.asArray(actual).some((item) => globMatch(String(item), String(expected)));
      case 'is_empty':
        return this.isEmpty(actual);
      case 'is_not_empty':
        return !this.isEmpty(actual);
      default:
        return false;
    }
  }

  private looseEqual(a: unknown, b: unknown): boolean {
    if (a === b) return true;
    if (typeof a === 'number' || typeof b === 'number') {
      return Number(a) === Number(b);
    }
    return String(a) === String(b);
  }

  private isEmpty(value: unknown): boolean {
    if (value == null) return true;
    if (typeof value === 'string') return value.length === 0;
    if (Array.isArray(value)) return value.length === 0;
    return false;
  }

  private asArray(value: unknown): unknown[] {
    if (Array.isArray(value)) return value;
    if (value == null) return [];
    return [value];
  }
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

function globMatch(value: string, pattern: string): boolean {
  const regex = new RegExp(
    '^' +
      pattern
        .replace(/[.+^${}()|[\]\\]/g, '\\$&')
        .replace(/\*/g, '.*')
        .replace(/\?/g, '.') +
      '$',
  );
  return regex.test(value);
}
