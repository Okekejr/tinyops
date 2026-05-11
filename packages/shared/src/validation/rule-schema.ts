import { z } from 'zod';
import { parseIntervalMinutes } from '../constants/limits';
import { GLOB_PATTERN_MAX_LENGTH, GLOB_OPERATORS } from '../constants/glob';

export const triggerSchema = z.discriminatedUnion('type', [
  z.object({ type: z.literal('schedule'), cron: z.string().min(1) }),
  z.object({
    type: z.literal('webhook'),
    event: z.string().min(1),
    source: z.enum(['github', 'generic']).optional().default('github'),
  }),
  z.object({
    type: z.literal('poll'),
    interval: z
      .string()
      .regex(/^\d+[mhd]$/, 'Interval must be like "5m", "1h", or "1d"')
      .refine(
        (val) => {
          try {
            return parseIntervalMinutes(val) >= 1;
          } catch {
            return false;
          }
        },
        { message: 'Poll interval must be at least 1 minute' },
      ),
  }),
]);

export const operatorEnum = z.enum([
  'gt',
  'lt',
  'eq',
  'gte',
  'lte',
  'contains',
  'not_contains',
  'matches',
  'none_match',
  'any_match',
  'is_empty',
  'is_not_empty',
]);

export const conditionSchema = z.object({
  provider: z.string().min(1),
  check: z.string().min(1),
  operator: operatorEnum,
  value: z.union([z.string(), z.number(), z.boolean()]).optional(),
  repo: z.string().min(1).optional(),
}).refine(
  (data) => {
    if (!GLOB_OPERATORS.includes(data.operator as (typeof GLOB_OPERATORS)[number])) {
      return true;
    }
    if (typeof data.value !== 'string') {
      return false;
    }
    return data.value.length <= GLOB_PATTERN_MAX_LENGTH;
  },
  {
    message: `Glob patterns require a value and must be ${GLOB_PATTERN_MAX_LENGTH} characters or fewer.`,
    path: ['value'],
  },
);

export const actionSchema = z.object({
  provider: z.string().min(1),
  method: z.string().min(1),
  params: z.record(z.unknown()),
  repo: z.string().min(1).optional(),
});

export const scheduleGuardSchema = z
  .object({
    during_business_hours: z.boolean().optional(),
    exclude_freeze_windows: z.boolean().optional(),
    days_of_week: z.array(z.number().int().min(0).max(6)).optional(),
  })
  .optional();

export const ruleSchema = z.object({
  name: z.string().min(1).max(255),
  description: z.string().optional(),
  schedule_guard: scheduleGuardSchema,
  trigger: triggerSchema,
  condition: conditionSchema.optional(),
  action: actionSchema,
});

export type RuleInput = z.infer<typeof ruleSchema>;
