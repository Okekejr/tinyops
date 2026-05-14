import { describe, it, expect } from 'vitest';
import {
  analyticsPeriodSchema,
  billingCheckoutSchema,
  quietHoursSchema,
  bulkPolicyActionSchema,
  markReadSchema,
  snoozeFindingSchema,
  updateThresholdSchema,
  rotateSecretSchema,
  alertConfigSchema,
  prioritizeRulesSchema,
} from './controller-schemas';

describe('analyticsPeriodSchema', () => {
  it('accepts valid periods', () => {
    expect(analyticsPeriodSchema.safeParse({ period: '7d' }).success).toBe(true);
    expect(analyticsPeriodSchema.safeParse({ period: '24h' }).success).toBe(true);
    expect(analyticsPeriodSchema.safeParse({ period: '30d' }).success).toBe(true);
  });

  it('rejects invalid period', () => {
    expect(analyticsPeriodSchema.safeParse({ period: '1y' }).success).toBe(false);
  });

  it('defaults to 7d when period omitted', () => {
    const result = analyticsPeriodSchema.safeParse({});
    expect(result.success).toBe(true);
    if (result.success) expect(result.data.period).toBe('7d');
  });
});

describe('billingCheckoutSchema', () => {
  it('accepts valid priceId', () => {
    expect(billingCheckoutSchema.safeParse({ priceId: 'price_abc' }).success).toBe(true);
  });

  it('rejects empty priceId', () => {
    expect(billingCheckoutSchema.safeParse({ priceId: '' }).success).toBe(false);
  });

  it('rejects missing priceId', () => {
    expect(billingCheckoutSchema.safeParse({}).success).toBe(false);
  });
});

describe('quietHoursSchema', () => {
  it('accepts valid quiet hours', () => {
    const result = quietHoursSchema.safeParse({
      enabled: true,
      start: '22',
      end: '7',
      timezone: 'America/New_York',
    });
    expect(result.success).toBe(true);
  });

  it('rejects hour 25', () => {
    expect(quietHoursSchema.safeParse({ enabled: true, start: '25', end: '7', timezone: 'UTC' }).success).toBe(false);
  });

  it('rejects non-numeric start', () => {
    expect(quietHoursSchema.safeParse({ enabled: true, start: '3abc', end: '7', timezone: 'UTC' }).success).toBe(false);
  });

  it('rejects invalid timezone', () => {
    expect(quietHoursSchema.safeParse({ enabled: true, start: '22', end: '7', timezone: 'Bad/TZ' }).success).toBe(false);
  });
});

describe('bulkPolicyActionSchema', () => {
  it('accepts valid bulk action', () => {
    const result = bulkPolicyActionSchema.safeParse({
      policyIds: ['550e8400-e29b-41d4-a716-446655440000'],
      action: 'activate',
    });
    expect(result.success).toBe(true);
  });

  it('rejects empty array', () => {
    expect(bulkPolicyActionSchema.safeParse({ policyIds: [], action: 'activate' }).success).toBe(false);
  });

  it('rejects more than 50 IDs', () => {
    const ids = Array.from({ length: 51 }, (_, i) => `550e8400-e29b-41d4-a716-44665544${String(i).padStart(4, '0')}`);
    expect(bulkPolicyActionSchema.safeParse({ policyIds: ids, action: 'activate' }).success).toBe(false);
  });

  it('rejects non-UUID strings', () => {
    expect(bulkPolicyActionSchema.safeParse({ policyIds: ['not-a-uuid'], action: 'activate' }).success).toBe(false);
  });
});

describe('markReadSchema', () => {
  it('accepts array of IDs', () => {
    expect(markReadSchema.safeParse({ ids: ['a', 'b'] }).success).toBe(true);
  });

  it('defaults to empty array', () => {
    const result = markReadSchema.safeParse({});
    expect(result.success).toBe(true);
    if (result.success) expect(result.data.ids).toEqual([]);
  });

  it('rejects more than 100 IDs', () => {
    const ids = Array.from({ length: 101 }, (_, i) => String(i));
    expect(markReadSchema.safeParse({ ids }).success).toBe(false);
  });
});

describe('snoozeFindingSchema', () => {
  it('accepts valid days', () => {
    const result = snoozeFindingSchema.safeParse({ days: 3 });
    expect(result.success).toBe(true);
    if (result.success) expect(result.data.days).toBe(3);
  });

  it('coerces string to number', () => {
    const result = snoozeFindingSchema.safeParse({ days: '7' });
    expect(result.success).toBe(true);
    if (result.success) expect(result.data.days).toBe(7);
  });

  it('rejects zero', () => {
    expect(snoozeFindingSchema.safeParse({ days: 0 }).success).toBe(false);
  });

  it('rejects negative', () => {
    expect(snoozeFindingSchema.safeParse({ days: -1 }).success).toBe(false);
  });

  it('rejects floats', () => {
    expect(snoozeFindingSchema.safeParse({ days: 1.5 }).success).toBe(false);
  });

  it('rejects > 365', () => {
    expect(snoozeFindingSchema.safeParse({ days: 400 }).success).toBe(false);
  });

  it('rejects missing days field', () => {
    expect(snoozeFindingSchema.safeParse({}).success).toBe(false);
  });

  it('rejects null', () => {
    expect(snoozeFindingSchema.safeParse({ days: null }).success).toBe(false);
  });

  it('rejects empty string', () => {
    expect(snoozeFindingSchema.safeParse({ days: '' }).success).toBe(false);
  });
});

describe('updateThresholdSchema', () => {
  it('accepts valid value', () => {
    const result = updateThresholdSchema.safeParse({ value: 5 });
    expect(result.success).toBe(true);
    if (result.success) expect(result.data.value).toBe(5);
  });

  it('accepts zero', () => {
    const result = updateThresholdSchema.safeParse({ value: 0 });
    expect(result.success).toBe(true);
  });

  it('coerces string to number', () => {
    const result = updateThresholdSchema.safeParse({ value: '10' });
    expect(result.success).toBe(true);
    if (result.success) expect(result.data.value).toBe(10);
  });

  it('rejects negative', () => {
    expect(updateThresholdSchema.safeParse({ value: -1 }).success).toBe(false);
  });

  it('rejects values above 10000', () => {
    expect(updateThresholdSchema.safeParse({ value: 10001 }).success).toBe(false);
  });

  it('rejects missing value field', () => {
    expect(updateThresholdSchema.safeParse({}).success).toBe(false);
  });

  it('coerces null to 0 (Number(null) === 0)', () => {
    const result = updateThresholdSchema.safeParse({ value: null });
    expect(result.success).toBe(true);
    if (result.success) expect(result.data.value).toBe(0);
  });
});

describe('rotateSecretSchema', () => {
  it('accepts valid hours', () => {
    const result = rotateSecretSchema.safeParse({ gracePeriodHours: 48 });
    expect(result.success).toBe(true);
    if (result.success) expect(result.data.gracePeriodHours).toBe(48);
  });

  it('defaults to 24 when omitted', () => {
    const result = rotateSecretSchema.safeParse({});
    expect(result.success).toBe(true);
    if (result.success) expect(result.data.gracePeriodHours).toBe(24);
  });

  it('rejects out-of-range values', () => {
    expect(rotateSecretSchema.safeParse({ gracePeriodHours: 500 }).success).toBe(false);
    expect(rotateSecretSchema.safeParse({ gracePeriodHours: 0 }).success).toBe(false);
  });

  it('rejects null (coerces to 0, fails min)', () => {
    expect(rotateSecretSchema.safeParse({ gracePeriodHours: null }).success).toBe(false);
  });

  it('rejects non-numeric string', () => {
    expect(rotateSecretSchema.safeParse({ gracePeriodHours: 'abc' }).success).toBe(false);
  });
});

describe('alertConfigSchema', () => {
  it('accepts valid config', () => {
    expect(alertConfigSchema.safeParse({ failureThreshold: 5, commitStatusOnFailure: true }).success).toBe(true);
  });

  it('accepts empty config (all optional)', () => {
    expect(alertConfigSchema.safeParse({}).success).toBe(true);
  });
});

describe('prioritizeRulesSchema', () => {
  const validUuid = '550e8400-e29b-41d4-a716-446655440000';

  it('accepts array of valid UUIDs', () => {
    const result = prioritizeRulesSchema.safeParse({ keepIds: [validUuid] });
    expect(result.success).toBe(true);
    if (result.success) expect(result.data.keepIds).toEqual([validUuid]);
  });

  it('rejects empty array', () => {
    expect(prioritizeRulesSchema.safeParse({ keepIds: [] }).success).toBe(false);
  });

  it('rejects non-UUID strings in array', () => {
    const result = prioritizeRulesSchema.safeParse({ keepIds: ['not-a-uuid'] });
    expect(result.success).toBe(false);
    if (!result.success) {
      expect(result.error.issues[0].message).toContain('Invalid rule selection');
    }
  });

  it('rejects more than 500 IDs', () => {
    const ids = Array.from({ length: 501 }, () => validUuid);
    expect(prioritizeRulesSchema.safeParse({ keepIds: ids }).success).toBe(false);
  });

  it('rejects missing keepIds', () => {
    expect(prioritizeRulesSchema.safeParse({}).success).toBe(false);
  });
});
