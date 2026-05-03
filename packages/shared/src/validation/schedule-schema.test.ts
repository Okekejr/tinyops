import { describe, it, expect } from 'vitest';
import {
  createFreezeWindowSchema,
  updateFreezeWindowSchema,
  quickFreezeSchema,
  setTimezoneSchema,
  businessHoursSchema,
  VALID_TIMEZONES,
} from './schedule-schema';

describe('createFreezeWindowSchema', () => {
  const valid = {
    name: 'Holiday freeze',
    startsAt: '2026-12-24T00:00:00Z',
    endsAt: '2026-12-26T00:00:00Z',
  };

  it('accepts valid freeze window', () => {
    expect(createFreezeWindowSchema.safeParse(valid).success).toBe(true);
  });

  it('rejects missing name', () => {
    const { name, ...rest } = valid;
    expect(createFreezeWindowSchema.safeParse(rest).success).toBe(false);
  });

  it('rejects invalid ISO datetime', () => {
    expect(createFreezeWindowSchema.safeParse({ ...valid, startsAt: 'not-a-date' }).success).toBe(false);
  });

  it('rejects endsAt before startsAt', () => {
    const result = createFreezeWindowSchema.safeParse({
      ...valid,
      startsAt: '2026-12-26T00:00:00Z',
      endsAt: '2026-12-24T00:00:00Z',
    });
    expect(result.success).toBe(false);
  });
});

describe('updateFreezeWindowSchema', () => {
  it('accepts partial update with only name', () => {
    expect(updateFreezeWindowSchema.safeParse({ name: 'Updated' }).success).toBe(true);
  });

  it('accepts empty update', () => {
    expect(updateFreezeWindowSchema.safeParse({}).success).toBe(true);
  });

  it('rejects invalid date order when both dates present', () => {
    const result = updateFreezeWindowSchema.safeParse({
      startsAt: '2026-12-26T00:00:00Z',
      endsAt: '2026-12-24T00:00:00Z',
    });
    expect(result.success).toBe(false);
  });

  it('allows startsAt only (no cross-field check)', () => {
    expect(updateFreezeWindowSchema.safeParse({ startsAt: '2026-12-24T00:00:00Z' }).success).toBe(true);
  });
});

describe('quickFreezeSchema', () => {
  it('accepts positive duration', () => {
    expect(quickFreezeSchema.safeParse({ durationMinutes: 60 }).success).toBe(true);
  });

  it('rejects zero', () => {
    expect(quickFreezeSchema.safeParse({ durationMinutes: 0 }).success).toBe(false);
  });

  it('rejects negative', () => {
    expect(quickFreezeSchema.safeParse({ durationMinutes: -10 }).success).toBe(false);
  });

  it('coerces string to number', () => {
    const result = quickFreezeSchema.safeParse({ durationMinutes: '30' });
    expect(result.success).toBe(true);
    if (result.success) expect(result.data.durationMinutes).toBe(30);
  });
});

describe('setTimezoneSchema', () => {
  it('accepts standard IANA timezone', () => {
    expect(setTimezoneSchema.safeParse({ timezone: 'America/New_York' }).success).toBe(true);
  });

  it('accepts UTC alias', () => {
    expect(setTimezoneSchema.safeParse({ timezone: 'UTC' }).success).toBe(true);
  });

  it('rejects invalid timezone', () => {
    expect(setTimezoneSchema.safeParse({ timezone: 'NotATimezone' }).success).toBe(false);
  });
});

describe('businessHoursSchema', () => {
  it('accepts non-empty schedule', () => {
    expect(businessHoursSchema.safeParse({ schedule: { monday: { start: '09:00', end: '17:00' } } }).success).toBe(true);
  });

  it('rejects empty schedule object', () => {
    expect(businessHoursSchema.safeParse({ schedule: {} }).success).toBe(false);
  });
});

describe('VALID_TIMEZONES', () => {
  it('includes standard timezones', () => {
    expect(VALID_TIMEZONES.has('America/New_York')).toBe(true);
    expect(VALID_TIMEZONES.has('Europe/London')).toBe(true);
  });

  it('includes common aliases', () => {
    expect(VALID_TIMEZONES.has('UTC')).toBe(true);
    expect(VALID_TIMEZONES.has('GMT')).toBe(true);
    expect(VALID_TIMEZONES.has('Etc/UTC')).toBe(true);
  });
});
