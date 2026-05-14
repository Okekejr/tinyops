import { describe, it, expect } from 'vitest';
import { userNotificationPreferenceSchema } from './notification-preferences-schema';

describe('userNotificationPreferenceSchema', () => {
  it('accepts empty object', () => {
    const result = userNotificationPreferenceSchema.safeParse({});
    expect(result.success).toBe(true);
    if (result.success) expect(result.data).toEqual({});
  });

  it('accepts emailEnabled only', () => {
    const result = userNotificationPreferenceSchema.safeParse({ emailEnabled: false });
    expect(result.success).toBe(true);
    if (result.success) expect(result.data).toEqual({ emailEnabled: false });
  });

  it('accepts immediate frequency', () => {
    const result = userNotificationPreferenceSchema.safeParse({ emailFrequency: 'immediate' });
    expect(result.success).toBe(true);
    if (result.success) expect(result.data.emailFrequency).toBe('immediate');
  });

  it('accepts daily_digest frequency', () => {
    const result = userNotificationPreferenceSchema.safeParse({ emailFrequency: 'daily_digest' });
    expect(result.success).toBe(true);
    if (result.success) expect(result.data.emailFrequency).toBe('daily_digest');
  });

  it('rejects off as emailFrequency', () => {
    expect(userNotificationPreferenceSchema.safeParse({ emailFrequency: 'off' }).success).toBe(false);
  });

  it('rejects weekly as emailFrequency', () => {
    expect(userNotificationPreferenceSchema.safeParse({ emailFrequency: 'weekly' }).success).toBe(false);
  });

  it('rejects unknown string as emailFrequency', () => {
    expect(userNotificationPreferenceSchema.safeParse({ emailFrequency: 'every_5_minutes' }).success).toBe(false);
  });

  it('strips unknown fields silently', () => {
    const result = userNotificationPreferenceSchema.safeParse({ inAppEnabled: false });
    expect(result.success).toBe(true);
    if (result.success) expect(result.data).toEqual({});
  });
});
