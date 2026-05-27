import { Injectable } from '@nestjs/common';
import { createGlobMatcher } from '@tinyops/shared';
import type { ConditionConfig, Operator, ConditionResult, PolicyConditionGroup, ConditionEvalResult, DataUnavailableBehavior } from '@tinyops/shared';
import { compare, getNestedValue, detectTypeMismatch, asArray } from '../../worker-conditions';

@Injectable()
export class ConditionService {
  evaluate(condition: ConditionConfig, data: unknown): ConditionResult {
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
    return { passed, actualValue: value, ...(typeMismatch && { typeMismatch }) };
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
      const message = evalResult.typeMismatch
        ? `Type mismatch: ${evalResult.typeMismatch.message}`
        : evalResult.passed
          ? `Check passed: ${condition.check} ${condition.operator} ${condition.value ?? ''}`
          : `Check failed: ${condition.check} is ${JSON.stringify(evalResult.actualValue)}, expected ${condition.operator} ${condition.value ?? ''}`;

      const result: ConditionEvalResult = {
        condition,
        passed: evalResult.passed,
        actualValue: evalResult.actualValue,
        message,
        ...(evalResult.typeMismatch && { typeMismatch: evalResult.typeMismatch }),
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

  evaluateWithDetails(condition: ConditionConfig, data: unknown): ConditionResult & { matchedItems?: string[] } {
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
    const details = this.compareWithDetails(value, condition.operator, condition.value);
    const typeMismatch = !details.passed
      ? detectTypeMismatch(value, condition.operator, condition.value)
      : undefined;
    return {
      passed: details.passed,
      actualValue: value,
      ...(typeMismatch && { typeMismatch }),
      ...(details.matchedItems && { matchedItems: details.matchedItems }),
    };
  }

  private compareWithDetails(actual: unknown, operator: Operator, expected: unknown): { passed: boolean; matchedItems?: string[] } {
    const passed = compare(actual, operator, expected);

    if (operator === 'any_match' || operator === 'none_match') {
      const arr = asArray(actual);
      const matcher = createGlobMatcher(String(expected));
      const matched = arr.filter(item => matcher(String(item))).map(String).slice(0, 50);
      return { passed, matchedItems: matched };
    }

    if (operator === 'matches') {
      return { passed, matchedItems: passed ? [String(actual)] : [] };
    }

    return { passed };
  }
}

export { getNestedValue, unwrapConditionData } from '../../worker-conditions';
