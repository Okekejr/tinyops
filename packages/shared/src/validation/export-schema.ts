import { z } from 'zod';

export const requestExportSchema = z.object({
  includes: z
    .array(
      z.enum([
        'rules',
        'audit_logs',
        'executions',
        'team',
        'integrations',
        'settings',
        'policies',
        'approvals',
        'findings',
        'freeze_windows',
        'pack_settings',
        'webhook_deliveries',
      ]),
    )
    .min(1, 'At least one data type must be selected'),
});

export type RequestExportInput = z.infer<typeof requestExportSchema>;
