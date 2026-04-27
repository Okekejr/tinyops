export const DEPLOY_SAFETY_PACK_ID = 'deploy-safety';

export const DEPLOY_SAFETY_RULES = {
  deployNotification: {
    name: 'Deploy Notification',
    description: 'Notify team on every push to main',
    status: 'live' as const,
    optional: false,
    requiresIntegration: 'github' as const,
    defaultThreshold: null as number | null,
    unit: null as string | null,
    yaml: (config: { repo: string; channel: string }) =>
      `name: Deploy Notification
trigger:
  type: webhook
  event: push
condition:
  provider: github
  check: ref
  operator: eq
  value: "refs/heads/main"
action:
  provider: slack
  method: send_message
  params:
    channel: "${config.channel}"
    message: "Deploy: \${head_commit.author.name} pushed to main in ${config.repo}"`,
  },
  fridayDeployWarning: {
    name: 'Friday Deploy Warning',
    description: 'Warn when deploys happen after Friday 4pm',
    status: 'coming_soon' as const,
    optional: false,
    requiresIntegration: 'github' as const,
    defaultThreshold: null as number | null,
    unit: null as string | null,
    yaml: () => '',
  },
  postDeployHealthCheck: {
    name: 'Post-Deploy Health Check',
    description: 'Check service health 5 minutes after deploy',
    status: 'coming_soon' as const,
    optional: false,
    requiresIntegration: 'github' as const,
    defaultThreshold: null as number | null,
    unit: null as string | null,
    yaml: () => '',
  },
} as const;

export type DeploySafetyRuleKey = keyof typeof DEPLOY_SAFETY_RULES;
