import { z } from 'zod';

export const gapQuerySchema = z.object({
  from: z.string().datetime(),
  to: z.string().datetime(),
  policyId: z.string().uuid().optional(),
  cause: z
    .enum([
      'circuit_breaker',
      'timeout_cluster',
      'error_cluster',
      'api_failure',
      'policy_paused_by_system',
    ])
    .optional(),
  limit: z.coerce.number().int().min(1).max(100).default(20),
  offset: z.coerce.number().int().min(0).default(0),
});

export const gapExportBodySchema = z.object({
  from: z.string().datetime(),
  to: z.string().datetime(),
  policyId: z.string().uuid().optional(),
  cause: z
    .enum([
      'circuit_breaker',
      'timeout_cluster',
      'error_cluster',
      'api_failure',
      'policy_paused_by_system',
    ])
    .optional(),
  format: z.literal('csv'),
});

export const gapRecheckSchema = z.object({
  from: z.string().datetime(),
  to: z.string().datetime(),
});
