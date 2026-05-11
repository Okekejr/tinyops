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
