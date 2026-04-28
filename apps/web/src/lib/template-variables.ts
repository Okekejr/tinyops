export const templateVariables = [
  { value: '{{condition.result}}', description: 'The value returned by your condition check', example: '72' },
  { value: '{{org.owner.email}}', description: 'Email address of the organization owner', example: 'admin@acme.com' },
  { value: '{{rule.name}}', description: 'The name of this rule', example: 'cost-alert' },
  { value: '{{now}}', description: 'Current date and time (ISO format)', example: '2026-04-28T09:00:00Z' },
  { value: '{{trigger.data}}', description: 'Raw data from the triggering event', example: '{event: "push", repo: "..."}' },
] as const;
