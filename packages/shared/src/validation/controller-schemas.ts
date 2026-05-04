import { z } from 'zod';
import { VALID_TIMEZONES } from './schedule-schema';

export const analyticsPeriodSchema = z.object({
  period: z.enum(['24h', '7d', '30d']).default('7d'),
  repo: z.string().optional(),
});

export const billingCheckoutSchema = z.object({
  priceId: z.string().min(1, 'priceId is required'),
});

export const quietHoursSchema = z.object({
  enabled: z.boolean(),
  start: z.string().regex(/^\d{1,2}$/, 'start must be a number').refine(
    (s) => { const n = Number(s); return n >= 0 && n <= 23; },
    { message: 'start must be 0-23' },
  ),
  end: z.string().regex(/^\d{1,2}$/, 'end must be a number').refine(
    (s) => { const n = Number(s); return n >= 0 && n <= 23; },
    { message: 'end must be 0-23' },
  ),
  timezone: z.string().max(64).refine(
    (tz) => VALID_TIMEZONES.has(tz),
    { message: 'Invalid timezone' },
  ),
});

export const markReadSchema = z.object({
  ids: z.array(z.string()).max(100).default([]),
});

export const bulkPolicyActionSchema = z.object({
  policyIds: z.array(z.string().uuid()).min(1).max(50, 'Provide between 1 and 50 policy IDs'),
  action: z.enum(['activate', 'deactivate', 'delete']),
});

export const duplicatePolicySchema = z.object({
  name: z.string().max(64).optional(),
});

export const avatarPresignSchema = z.object({
  contentType: z.enum(['image/png', 'image/jpeg', 'image/webp'], {
    errorMap: () => ({ message: 'Content type must be image/png, image/jpeg, or image/webp' }),
  }),
});

export const confirmAvatarSchema = z.object({
  key: z.string().regex(
    /^avatars\/[a-f0-9-]+\/\d+\.(webp|jpg|png)$/,
    'Invalid avatar key',
  ),
});

export const snoozeFindingSchema = z.object({
  days: z.coerce.number({ invalid_type_error: 'Snooze duration must be a number' }).int('Snooze duration must be a whole number').min(1, 'Snooze duration must be at least 1 day').max(365, 'Snooze duration cannot exceed 1 year'),
});

export const updateThresholdSchema = z.object({
  value: z.coerce.number({ invalid_type_error: 'Threshold must be a number' }).min(0, 'Threshold cannot be negative').max(10000, 'Threshold cannot exceed 10,000'),
});

export const rotateSecretSchema = z.object({
  gracePeriodHours: z.coerce.number({ invalid_type_error: 'Grace period must be a number' }).min(1, 'Grace period must be at least 1 hour').max(168, 'Grace period cannot exceed 168 hours (7 days)').default(24),
});

export const reEvaluateSchema = z.object({
  repo: z.string().optional(),
  prNumber: z.coerce.number().int().positive().optional(),
});

export const alertConfigSchema = z.object({
  failureThreshold: z.number().int().positive().optional(),
  commitStatusOnFailure: z.boolean().optional(),
  escalationThreshold: z.number().int().positive().optional(),
});
