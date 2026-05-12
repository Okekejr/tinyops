import { z } from 'zod';

const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const SHA_REGEX = /^[0-9a-f]{40}$/i;

export const overrideRequestSchema = z.object({
  evaluationId: z
    .string()
    .regex(UUID_REGEX, 'evaluationId must be a valid UUID'),
  repo: z
    .string()
    .min(1, 'repo is required')
    .max(255, 'repo must be 255 characters or fewer'),
  prNumber: z
    .number()
    .int('prNumber must be an integer')
    .min(1, 'prNumber must be a positive integer'),
  sha: z
    .string()
    .regex(SHA_REGEX, 'sha must be a 40-character hex string'),
  reason: z
    .string()
    .min(10, 'reason must be at least 10 characters')
    .max(500, 'reason must be 500 characters or fewer'),
});

export type OverrideRequestInput = z.infer<typeof overrideRequestSchema>;

export const overrideDecisionSchema = z.object({
  reason: z
    .string()
    .max(500, 'Reason must be 500 characters or fewer')
    .transform((s) => s.trim() || undefined)
    .optional(),
});

export type OverrideDecisionInput = z.infer<typeof overrideDecisionSchema>;
