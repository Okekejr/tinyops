import { z } from 'zod';

export const VALID_TIMEZONES = new Set([
  ...Intl.supportedValuesOf('timeZone'),
  'UTC', 'GMT', 'Etc/UTC', 'Etc/GMT',
]);

const ianaTimezone = z.string().refine(
  (tz) => VALID_TIMEZONES.has(tz),
  { message: 'Invalid timezone' },
);

export const setTimezoneSchema = z.object({
  timezone: ianaTimezone,
});

const freezeWindowFields = z.object({
  name: z.string().min(1, 'Name is required').max(100),
  description: z.string().max(500).optional(),
  startsAt: z.string().datetime({ message: 'Start time must be a valid date and time' }),
  endsAt: z.string().datetime({ message: 'End time must be a valid date and time' }),
  isRecurring: z.boolean().optional().default(false),
  recurrenceRule: z.record(z.unknown()).optional(),
});

export const createFreezeWindowSchema = freezeWindowFields.refine(
  (d) => new Date(d.endsAt) > new Date(d.startsAt),
  { message: 'End time must be after start time', path: ['endsAt'] },
);

export const updateFreezeWindowSchema = freezeWindowFields
  .omit({ isRecurring: true })
  .extend({ isRecurring: z.boolean().optional() })
  .partial()
  .refine(
  (d) => !d.startsAt || !d.endsAt || new Date(d.endsAt) > new Date(d.startsAt),
  { message: 'End time must be after start time', path: ['endsAt'] },
);

export const quickFreezeSchema = z.object({
  durationMinutes: z.coerce.number().positive('durationMinutes must be a positive number').max(43200),
  reason: z.string().max(500).optional(),
});

export const businessHoursSchema = z.object({
  schedule: z.record(z.unknown()).refine(
    (s) => Object.keys(s).length > 0,
    { message: 'Schedule must have at least one day configured' },
  ),
});

export const simulateBusinessHoursSchema = z.object({
  time: z.string()
    .regex(/^\d{2}:\d{2}$/, 'Time must be HH:MM format')
    .refine((t) => {
      const [h, m] = t.split(':').map(Number);
      return h >= 0 && h <= 23 && m >= 0 && m <= 59;
    }, 'Time must be a valid hour (00-23) and minute (00-59)'),
  day: z.coerce.number().int().min(0).max(6),
});

export const endFreezeEarlySchema = z.object({
  reason: z.string().max(500).optional(),
});
