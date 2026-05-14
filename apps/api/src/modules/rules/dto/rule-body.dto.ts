import { z } from 'zod';

export const ruleBodySchema = z.object({
  yaml: z
    .string({ required_error: 'Rule definition is required' })
    .min(1, 'Rule definition cannot be empty')
    .max(50_000, 'Rule definition exceeds maximum length of 50,000 characters'),
});

export type RuleBodyDto = z.infer<typeof ruleBodySchema>;

export const hmacToggleSchema = z.object({
  enabled: z.boolean({ required_error: 'enabled field is required', invalid_type_error: 'enabled must be a boolean' }),
});

export type HmacToggleDto = z.infer<typeof hmacToggleSchema>;

export const webhookRateLimitSchema = z.object({
  webhookRateLimit: z
    .number({ message: 'Rate limit must be a number' })
    .int({ message: 'Rate limit must be a whole number' })
    .min(1, { message: 'Rate limit must be at least 1' })
    .max(100_000, { message: 'Maximum rate limit is 100,000 requests/min' })
    .nullable(),
});
