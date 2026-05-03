import { z } from 'zod';

export const updateProfileSchema = z.object({
  name: z.string().trim().min(2, 'Name must be at least 2 characters').max(50, 'Name must be 50 characters or fewer').optional(),
  currentPassword: z.string().optional(),
  newPassword: z.string().min(8, 'New password must be at least 8 characters').max(72, 'Password must be 72 characters or fewer').optional(),
}).refine(
  (data) => !data.newPassword || data.currentPassword,
  { message: 'Current password is required to set a new one', path: ['currentPassword'] },
);
