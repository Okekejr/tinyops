import { z } from 'zod';

export const notificationPreferencesSchema = z.object({
  slackEnabled: z.boolean().optional(),
  slackChannel: z.string().max(100).optional(),
  emailEnabled: z.boolean().optional(),
  emailRecipients: z.array(z.string().email()).max(20).optional(),
  dashboardOnly: z.boolean().optional(),
  threshold: z.enum(['all', 'warnings', 'critical']).optional(),
});

export type NotificationPreferencesInput = z.infer<typeof notificationPreferencesSchema>;
