import { z } from 'zod';

const SLUG_REGEX = /^[a-z0-9][a-z0-9-]*[a-z0-9]$/;

const ianaTimezones = new Set(Intl.supportedValuesOf('timeZone'));

export const updateOrgSchema = z.object({
  name: z
    .string()
    .min(2, 'Name must be at least 2 characters')
    .max(100, 'Name must be 100 characters or fewer')
    .transform((v) => v.trim())
    .optional(),
  slug: z
    .string()
    .min(3, 'Slug must be at least 3 characters')
    .max(60, 'Slug must be 60 characters or fewer')
    .regex(SLUG_REGEX, 'Slug must be lowercase letters, numbers, and hyphens (no leading/trailing hyphens)')
    .optional(),
  timezone: z
    .string()
    .refine((tz) => ianaTimezones.has(tz), 'Invalid timezone')
    .optional(),
});

export type UpdateOrgDto = z.infer<typeof updateOrgSchema>;
