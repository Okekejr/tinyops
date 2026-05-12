import { z } from 'zod';

export const activatePackSchema = z.object({
  repo: z.string().min(1, { message: 'Repository name is required' }).optional(),
}).strict();

export const activatePrHealthSchema = z.object({
  repo: z.string({ required_error: 'Repository is required for PR Health pack' }).min(1, { message: 'Repository name cannot be empty' }),
}).strict();

export const activateDeploySafetySchema = z.object({
  repo: z.string({ required_error: 'Repository is required for Deploy Safety pack' }).min(1, { message: 'Repository name cannot be empty' }),
  channel: z.string().min(1).optional(),
  healthUrl: z.string().url({ message: 'Health URL must be a valid URL' }).optional(),
  delayMinutes: z.number().int().min(1).max(60).optional(),
  deployBranch: z.string().min(1).optional(),
}).strict();

export const activateCostGuardSchema = z.object({
  repo: z.string().min(1).optional(),
  threshold: z.number().int().min(1).max(100_000).optional(),
  channel: z.string().min(1).optional(),
  supabaseThreshold: z.number().int().min(1).optional(),
  tableName: z.string().min(1).optional(),
}).strict();
