export const COST_GUARD_PACK_ID = 'cost-guard';

export const COST_GUARD_RULES = {
  vercelBudgetAlert: {
    name: 'Vercel Budget Alert',
    description: 'Alert when Vercel monthly spend exceeds threshold',
    status: 'live' as const,
    optional: false,
    requiresIntegration: 'vercel' as const,
    defaultThreshold: 50,
    unit: 'USD',
    yaml: (config: { threshold: number; channel: string }) =>
      `name: Vercel Budget Alert
trigger:
  type: schedule
  cron: "0 9 * * *"
condition:
  provider: vercel
  check: billing.mtd
  operator: gt
  value: ${config.threshold}
action:
  provider: slack
  method: send_message
  params:
    channel: "${config.channel}"
    message: "Vercel spend alert: MTD spend has exceeded $${config.threshold}. Current: \$\${billing.mtd}"`,
  },
  supabaseRowLimit: {
    name: 'Supabase Row Limit',
    description: 'Alert when a table exceeds row count threshold',
    status: 'live' as const,
    optional: true,
    requiresIntegration: 'supabase' as const,
    defaultThreshold: 10000,
    unit: 'rows',
    yaml: (config: { threshold: number; tableName: string }) =>
      `name: Supabase Row Limit Alert
trigger:
  type: poll
  interval: "1h"
condition:
  provider: supabase
  check: table.${config.tableName}.count
  operator: gt
  value: ${config.threshold}
action:
  provider: email
  method: send
  params:
    to: "{{org.owner_email}}"
    subject: "Supabase row limit alert"
    body: "Table ${config.tableName} has exceeded ${config.threshold} rows (current: \${table.${config.tableName}.count})"`,
  },
  dailyCostDigest: {
    name: 'Daily Cost Digest',
    description: 'Daily summary of spend across all connected services',
    status: 'coming_soon' as const,
    optional: false,
    requiresIntegration: null,
    defaultThreshold: null as number | null,
    unit: null as string | null,
    yaml: () => '',
  },
} as const;

export type CostGuardRuleKey = keyof typeof COST_GUARD_RULES;
