import { z } from 'zod';

export const providerEnum = z.enum(['github', 'vercel', 'supabase', 'slack', 'email']);

export const connectIntegrationSchema = z.object({
  token: z.string().min(1, 'Token cannot be empty').optional(),
  botToken: z.string().min(1, 'Bot token cannot be empty').optional(),
  projectUrl: z.string().url('Must be a valid URL').optional(),
  serviceRoleKey: z.string().min(1).optional(),
  repo: z.string().optional(),
}).passthrough().refine(
  (data) => Object.values(data).some((v) => v !== undefined && v !== ''),
  { message: 'At least one credential field is required' },
);

export const listReposQuerySchema = z.object({
  page: z.coerce.number().int().positive().catch(1),
  perPage: z.coerce.number().int().positive().max(100).catch(30),
  search: z.string().optional(),
});
