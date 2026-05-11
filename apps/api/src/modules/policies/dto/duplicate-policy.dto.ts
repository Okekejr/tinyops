import { z } from 'zod';

export const duplicatePolicySchema = z.object({
  name: z
    .string()
    .transform((v) => v.trim())
    .pipe(z.string().min(1, 'Policy name cannot be empty').max(200, 'Policy name must be 200 characters or fewer'))
    .optional(),
});

export type DuplicatePolicyDto = z.infer<typeof duplicatePolicySchema>;
