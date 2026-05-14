import { z } from 'zod';

export const apiKeyScopeEnum = z.enum(['read', 'write', 'admin']);

export const createApiKeySchema = z.object({
  name: z.string().min(1).max(100),
  description: z.string().max(500).optional(),
  scope: apiKeyScopeEnum,
  expiresInDays: z.number().int().min(1).max(365).nullable().optional(),
  rateLimit: z.number().int().min(10).max(10000).nullable().optional(),
});

export const rotateApiKeySchema = z.object({
  gracePeriodHours: z.number().int().min(0).max(168).default(24),
});
