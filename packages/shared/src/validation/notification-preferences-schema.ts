import { z } from 'zod';

export const packNotificationPreferencesSchema = z.object({
  slackEnabled: z.boolean().optional(),
  slackChannel: z.string().max(100).optional(),
  emailEnabled: z.boolean().optional(),
  emailRecipients: z.array(z.string().email()).max(20).optional(),
  dashboardOnly: z.boolean().optional(),
  threshold: z.enum(['all', 'warnings', 'critical']).optional(),
});

/** @deprecated Use packNotificationPreferencesSchema */
export const notificationPreferencesSchema = packNotificationPreferencesSchema;

export type NotificationPreferencesInput = z.infer<typeof packNotificationPreferencesSchema>;

export const userNotificationPreferenceSchema = z.object({
  emailEnabled: z.boolean().optional(),
  emailFrequency: z.enum(['immediate', 'daily_digest', 'weekly', 'off']).optional(),
  inAppEnabled: z.boolean().optional(),
});
