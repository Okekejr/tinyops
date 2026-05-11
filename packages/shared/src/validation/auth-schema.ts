import { z } from 'zod';

export const updateProfileSchema = z.object({
  name: z.string().trim().min(2, 'Name must be between 2 and 50 characters').max(50, 'Name must be between 2 and 50 characters').optional(),
  currentPassword: z.string().optional(),
  newPassword: z.string().min(8, 'New password must be at least 8 characters').max(72, 'Password must be 72 characters or fewer').optional(),
});
