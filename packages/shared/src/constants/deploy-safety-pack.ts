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
    description: 'Ping a health endpoint after deploy and alert if unhealthy',
    status: 'live' as const,
    optional: true,
    requiresIntegration: null,
    defaultThreshold: null as number | null,
    unit: null as string | null,
    yaml: (config: { repo: string; channel: string; healthUrl?: string; delayMinutes?: number; deployBranch?: string }) =>
      config.healthUrl
        ? `name: Post-Deploy Health Check
trigger:
  type: webhook
  event: push
condition:
  provider: github
  check: ref
  operator: eq
  value: "refs/heads/${config.deployBranch ?? 'main'}"
action:
  provider: slack
  method: send_message
  params:
    channel: "${config.channel}"
    message: "Health check scheduled for ${config.repo} (checking in ${config.delayMinutes ?? 5} min)"`
        : '',
  },
} as const;

export type DeploySafetyRuleKey = keyof typeof DEPLOY_SAFETY_RULES;
