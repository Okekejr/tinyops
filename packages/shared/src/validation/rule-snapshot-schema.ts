import { z } from 'zod';

export const ruleSnapshotSchema = z.object({
  name: z.string().min(1),
  mode: z.string().optional(),
  yamlSource: z.string().optional(),
  executionError: z.string().optional(),
});

export type RuleSnapshot = z.infer<typeof ruleSnapshotSchema>;
