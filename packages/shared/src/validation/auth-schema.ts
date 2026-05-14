import { z } from 'zod';

export const updateProfileSchema = z.object({
  name: z.string().trim().min(2, 'Name must be between 2 and 50 characters').max(50, 'Name must be between 2 and 50 characters').optional(),
  currentPassword: z.string().optional(),
  newPassword: z.string().min(8, 'New password must be at least 8 characters').max(72, 'Password must be 72 characters or fewer').optional(),
});

export const securityConfigSchema = z.object({
  enabled: z.boolean().optional(),
  tokenRejectionThreshold: z
    .number({ message: 'Threshold must be a number' })
    .int({ message: 'Threshold must be a whole number' })
    .min(1, { message: 'Minimum threshold is 1' })
    .max(100, { message: 'Maximum threshold is 100' })
    .optional(),
  notifyRoles: z
    .array(z.enum(['owner', 'admin']))
    .min(1, { message: 'At least one role must be selected' })
    .optional(),
  alertCooldownHours: z
    .number({ message: 'Cooldown must be a number' })
    .int({ message: 'Cooldown must be a whole number' })
    .min(1, { message: 'Minimum cooldown is 1 hour' })
    .max(24, { message: 'Maximum cooldown is 24 hours' })
    .optional(),
}).strict();
