import { z } from 'zod';

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export const uuidParamSchema = z.string().regex(UUID_PATTERN, 'Must be a valid UUID');

export const mcpSetModeBodySchema = z.object({
  mode: z.enum(['disabled', 'shadow', 'live'], {
    errorMap: () => ({ message: 'mode must be one of: disabled, shadow, live' }),
  }),
});

export const mcpDeleteConfirmBodySchema = z.object({
  ruleId: z.string({ required_error: 'ruleId is required' })
    .regex(UUID_PATTERN, 'ruleId must be a valid UUID'),
});

export const mcpDeleteRuleBodySchema = z.object({
  ruleId: z.string({ required_error: 'ruleId is required' })
    .regex(UUID_PATTERN, 'ruleId must be a valid UUID'),
  confirmationToken: z.string({ required_error: 'confirmationToken is required' })
    .min(1, 'confirmationToken cannot be empty'),
});
