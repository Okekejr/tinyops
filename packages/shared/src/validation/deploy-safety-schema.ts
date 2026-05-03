import { z } from 'zod';

export const testHealthSchema = z.object({
  url: z.string().url('Must be a valid URL').refine(
    (u) => {
      try {
        return new URL(u).protocol === 'https:';
      } catch {
        return false;
      }
    },
    { message: 'Health check URL must use HTTPS' },
  ),
});

export const deploySafetyConfigSchema = z.object({
  healthUrl: z.preprocess(
    (v) => (v === '' ? undefined : v),
    z.string().url().refine((u) => { try { return new URL(u).protocol === 'https:'; } catch { return false; } }, { message: 'Health URL must use HTTPS' }).optional(),
  ),
  checkDelayMinutes: z.coerce.number().int().min(1).max(30).optional(),
  deployBranch: z.string().max(255).optional(),
  vercelProjectName: z.string().max(255).optional(),
});

export const triggerRollbackSchema = z.object({
  project: z.string().regex(
    /^[a-z0-9][a-z0-9-]{0,98}[a-z0-9]$/i,
    'Invalid project name. Use alphanumeric characters and hyphens only.',
  ),
});
