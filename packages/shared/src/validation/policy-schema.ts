import { z } from 'zod';
import { operatorEnum } from './rule-schema';

export const policyConditionSchema = z.object({
  provider: z.string().min(1),
  check: z.string().min(1),
  operator: operatorEnum,
  value: z.union([z.string(), z.number(), z.boolean()]).optional(),
  repo: z.string().min(1).optional(),
  channel: z.string().min(1).optional(),
});

export const policyTypeEnum = z.enum(['pr', 'deploy', 'org']);
export const enforcementLevelEnum = z.enum(['advisory', 'warn', 'block']);
export const errorBehaviorEnum = z.enum(['auto_pass', 'require_manual', 'block']);

export const policyConditionGroupSchema = z.object({
  logic: z.enum(['and', 'or']),
  conditions: z
    .array(policyConditionSchema)
    .min(1, 'At least one condition is required').max(50, 'Maximum 50 conditions per group'),
});

export const createPolicySchema = z.object({
  name: z
    .string()
    .min(2, 'Policy name must be at least 2 characters')
    .max(64, 'Policy name must be 64 characters or fewer')
    .regex(
      /^[a-zA-Z0-9][a-zA-Z0-9 _-]*$/,
      'Policy name must start with a letter or number and contain only letters, numbers, spaces, hyphens, or underscores',
    ),
  description: z.string().max(500).optional(),
  type: policyTypeEnum,
  enforcementLevel: enforcementLevelEnum.default('advisory'),
  errorBehavior: errorBehaviorEnum.default('auto_pass'),
  conditions: policyConditionGroupSchema,
  repos: z
    .array(
      z
        .string()
        .regex(/^[^/\s]+\/[^/\s]+$/, 'Repository must be in owner/repo format'),
    )
    .optional()
    .default([]),
  message: z
    .string()
    .max(500, 'Violation message must be 500 characters or fewer')
    .optional(),
  templateId: z.string().optional(),
});

export const updatePolicySchema = z.object({
  name: z
    .string()
    .min(2, 'Policy name must be at least 2 characters')
    .max(64, 'Policy name must be 64 characters or fewer')
    .regex(
      /^[a-zA-Z0-9][a-zA-Z0-9 _-]*$/,
      'Policy name must start with a letter or number',
    )
    .optional(),
  description: z.string().max(500).optional(),
  enforcementLevel: enforcementLevelEnum.optional(),
  errorBehavior: errorBehaviorEnum.optional(),
  conditions: policyConditionGroupSchema.optional(),
  repos: z
    .array(
      z
        .string()
        .regex(/^[^/\s]+\/[^/\s]+$/, 'Repository must be in owner/repo format'),
    )
    .optional(),
  message: z.string().max(500).optional(),
});

export type CreatePolicyInput = z.infer<typeof createPolicySchema>;
export type UpdatePolicyInput = z.infer<typeof updatePolicySchema>;
