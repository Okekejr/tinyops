import { z } from 'zod';

export const activatePackSchema = z
  .object({
    repo: z.string().min(1, 'Repository name is required').optional(),
  })
  .passthrough();

export const activatePrHealthSchema = z.object({
  repo: z.string({ required_error: 'Repository is required for PR Health pack' }).min(1, 'Repository name cannot be empty'),
}).passthrough();

export const activateDeploySafetySchema = z.object({
  repo: z.string({ required_error: 'Repository is required for Deploy Safety pack' }).min(1, 'Repository name cannot be empty'),
}).passthrough();
