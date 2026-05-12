import { z } from 'zod';

export interface ConfigParseFailure {
  field: string;
  ruleId?: string;
  ruleName?: string;
  orgId?: string;
  raw: unknown;
  zodErrors: z.ZodIssue[];
}

export interface ParseResult<T> {
  success: true;
  data: T;
}

export interface ParseFailureResult {
  success: false;
  failure: ConfigParseFailure;
}

export type ConfigResult<T> = ParseResult<T> | ParseFailureResult;

const operatorValues = [
  'gt', 'lt', 'eq', 'gte', 'lte',
  'contains', 'not_contains', 'matches',
  'none_match', 'any_match', 'is_empty', 'is_not_empty',
] as const;

const runtimeConditionSchema = z.object({
  provider: z.string().min(1),
  check: z.string().min(1),
  operator: z.enum(operatorValues),
  value: z.union([z.string(), z.number(), z.boolean()]).optional(),
  repo: z.string().optional(),
  channel: z.string().optional(),
});

const runtimeActionSchema = z.object({
  provider: z.string().min(1),
  method: z.string().min(1),
  params: z.preprocess(v => v ?? {}, z.record(z.unknown())),
  repo: z.string().optional(),
});

const actionResultSchema = z.object({
  summary: z.string().optional(),
  status: z.string().optional(),
}).passthrough();

export type ParsedConditionConfig = z.infer<typeof runtimeConditionSchema>;
export type ParsedActionConfig = z.infer<typeof runtimeActionSchema>;
export type ParsedActionResult = z.infer<typeof actionResultSchema>;

export function parseConditionConfig(
  raw: unknown,
  context?: { ruleId?: string; ruleName?: string; orgId?: string },
): ConfigResult<ParsedConditionConfig> {
  if (raw === null || raw === undefined) {
    return {
      success: false,
      failure: {
        field: 'conditionConfig',
        raw,
        zodErrors: [{ code: 'custom', message: 'Value is null or undefined', path: [] }],
        ...context,
      },
    };
  }
  const result = runtimeConditionSchema.safeParse(raw);
  if (result.success) {
    return { success: true, data: result.data };
  }
  return {
    success: false,
    failure: {
      field: 'conditionConfig',
      raw,
      zodErrors: result.error.issues,
      ...context,
    },
  };
}

export function parseActionConfig(
  raw: unknown,
  context?: { ruleId?: string; ruleName?: string; orgId?: string },
): ConfigResult<ParsedActionConfig> {
  if (raw === null || raw === undefined) {
    return {
      success: false,
      failure: {
        field: 'actionConfig',
        raw,
        zodErrors: [{ code: 'custom', message: 'Value is null or undefined', path: [] }],
        ...context,
      },
    };
  }
  const result = runtimeActionSchema.safeParse(raw);
  if (result.success) {
    return { success: true, data: result.data };
  }
  return {
    success: false,
    failure: {
      field: 'actionConfig',
      raw,
      zodErrors: result.error.issues,
      ...context,
    },
  };
}

export function parseActionResult(
  raw: unknown,
): ParsedActionResult | null {
  if (raw === null || raw === undefined) return null;
  if (typeof raw !== 'object') return null;
  const result = actionResultSchema.safeParse(raw);
  if (result.success) return result.data;
  return null;
}
