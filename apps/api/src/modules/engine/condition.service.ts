import { Injectable } from '@nestjs/common';
import { createGlobMatcher } from '@tinyops/shared';
import type { ConditionConfig, Operator, ConditionResult, PolicyConditionGroup, ConditionEvalResult, DataUnavailableBehavior } from '@tinyops/shared';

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

  evaluateGroup(
    group: PolicyConditionGroup,
    dataMap: Map<string, unknown>,
    fetchMetadata?: Map<string, { attempts: number; error: string }>,
  ): { passed: boolean; results: ConditionEvalResult[] } {
    const results: ConditionEvalResult[] = [];
    let groupPassed = group.logic === 'and';
    const behavior: DataUnavailableBehavior = group.dataUnavailableBehavior ?? 'fail_open';

    for (const condition of group.conditions) {
      const key = `${condition.provider}||${condition.check}`;
      const data = dataMap.get(key);

      if (data === undefined || data === null) {
        const retryInfo = fetchMetadata?.get(key);
        const attempts = retryInfo?.attempts ?? 1;

        if (behavior === 'skip') {
          const result: ConditionEvalResult = {
            condition,
            passed: true,
            actualValue: null,
            message: `Data unavailable after ${attempts} attempt${attempts > 1 ? 's' : ''} — condition skipped per policy settings`,
            dataUnavailable: true,
            skipped: true,
            retryAttempts: attempts,
          };
          results.push(result);
          continue;
        }

        const passed = behavior === 'fail_open';
        const result: ConditionEvalResult = {
          condition,
          passed,
          actualValue: null,
          message: passed
            ? `Data unavailable after ${attempts} attempt${attempts > 1 ? 's' : ''} — allowed per policy settings`
            : `Data unavailable after ${attempts} attempt${attempts > 1 ? 's' : ''} — blocked per policy settings (${condition.provider} unreachable)`,
          dataUnavailable: true,
          retryAttempts: attempts,
        };
        results.push(result);

        if (behavior === 'fail_open') {
          if (group.logic === 'or') { groupPassed = true; break; }
          continue;
        }

        // fail_closed: treat as failure
        if (group.logic === 'and') {
          groupPassed = false;
          break;
        }
        // For OR logic with fail_closed: continue checking other conditions
        continue;
      }

      // Handle "data not configured" (provider returned { skipped: true })
      if (typeof data === 'object' && data !== null && 'skipped' in data && (data as Record<string, unknown>).skipped === true) {
        const result: ConditionEvalResult = {
          condition,
          passed: false,
          actualValue: null,
          message: `${condition.check} not configured for this repo — condition skipped`,
          dataUnavailable: true,
          dataNotConfigured: true,
        };
        results.push(result);
        continue;
      }

      const evalResult = this.evaluate(condition, data);
      const message = evalResult.passed
        ? `Check passed: ${condition.check} ${condition.operator} ${condition.value ?? ''}`
        : `Check failed: ${condition.check} is ${JSON.stringify(evalResult.actualValue)}, expected ${condition.operator} ${condition.value ?? ''}`;

      const result: ConditionEvalResult = {
        condition,
        passed: evalResult.passed,
        actualValue: evalResult.actualValue,
        message,
      };
      results.push(result);

      if (group.logic === 'and' && !evalResult.passed) {
        groupPassed = false;
        break;
      }
      if (group.logic === 'or' && evalResult.passed) {
        groupPassed = true;
        break;
      }
    }

    // Handle "all conditions skipped" edge case
    const allSkipped = results.length > 0 && results.every((r) => r.dataUnavailable && r.skipped);
    if (allSkipped) {
      results.push({
        condition: group.conditions[0],
        passed: groupPassed,
        actualValue: null,
        message: groupPassed
          ? 'All conditions were skipped — no providers were reachable. Group passed vacuously (AND logic).'
          : 'All conditions were skipped — no providers were reachable. Group failed (OR logic requires at least one pass).',
        dataUnavailable: true,
        skipped: true,
      });
    }

    return { passed: groupPassed, results };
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
      case 'none_match': {
        const noMatcher = createGlobMatcher(String(expected));
        return this.asArray(actual).every((item) => !noMatcher(String(item)));
      }
      case 'any_match': {
        const anyMatcher = createGlobMatcher(String(expected));
        return this.asArray(actual).some((item) => anyMatcher(String(item)));
      }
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
  return createGlobMatcher(pattern)(value);
}
