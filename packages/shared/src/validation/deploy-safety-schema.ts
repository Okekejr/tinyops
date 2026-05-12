import { z } from 'zod';

export const YAML_UNSAFE_PATTERN = /[\n"#]|:\s/;

export const SLACK_CHANNEL_PATTERN = /^[a-z0-9][a-z0-9._-]{0,78}$/;

export function normalizeSlackChannel(value: string): string {
  return value.trim().replace(/^#+/, '').toLowerCase();
}

export const DEPLOY_SAFETY_DEFAULTS = {
  delayMinutes: 5,
  deployBranch: 'main',
} as const;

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
  delayMinutes: z.coerce.number().int().min(1).max(30).optional(),
  deployBranch: z.string().max(255).optional(),
  vercelProject: z.string().max(255).optional(),
  slackChannel: z.string().max(255).optional(),
}).strict();

export type DeploySafetyConfigInput = z.infer<typeof deploySafetyConfigSchema>;

export const triggerRollbackSchema = z.object({
  project: z.string().regex(
    /^[a-z0-9][a-z0-9-]{0,98}[a-z0-9]$/i,
    'Invalid project name. Use alphanumeric characters and hyphens only.',
  ),
});
