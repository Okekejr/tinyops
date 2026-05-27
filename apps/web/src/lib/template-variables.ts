export interface TemplateVariable {
  value: string;
  description: string;
  example: string;
  availableWhen?: {
    checks?: string[];
    triggerTypes?: string[];
  };
}

export const templateVariables: TemplateVariable[] = [
  // '*' = available for any condition check (but hidden when no condition is set)
  { value: '{{condition.result}}', description: 'The value returned by your condition check', example: '72', availableWhen: { checks: ['*'] } },
  { value: '{{condition.pr.title}}', description: 'Title of the PR that triggered the condition', example: 'feat: add user auth', availableWhen: { checks: ['pr.age', 'pr.age_hours', 'pr.lines_changed'] } },
  { value: '{{condition.pr.number}}', description: 'PR number that triggered the condition', example: '42', availableWhen: { checks: ['pr.age', 'pr.age_hours', 'pr.lines_changed'] } },
  { value: '{{condition.pr.url}}', description: 'Link to the PR on GitHub', example: 'https://github.com/org/repo/pull/42', availableWhen: { checks: ['pr.age', 'pr.age_hours', 'pr.lines_changed'] } },
  { value: '{{org.owner.email}}', description: 'Email address of the organization owner', example: 'admin@acme.com' },
  { value: '{{rule.name}}', description: 'The name of this rule', example: 'cost-alert' },
  { value: '{{now}}', description: 'Current date and time (ISO format)', example: '2026-04-28T09:00:00Z' },
  { value: '{{trigger.data}}', description: 'Raw data from the triggering event (webhook only)', example: '{"action":"opened","number":42}', availableWhen: { triggerTypes: ['webhook'] } },
];

export function getAvailableTemplateVariables(conditionCheck?: string, triggerType?: string): TemplateVariable[] {
  return templateVariables.filter((v) => {
    if (!v.availableWhen) return true;
    const { checks, triggerTypes } = v.availableWhen;
    if (checks) {
      if (!conditionCheck) return false;
      if (!checks.includes('*') && !checks.includes(conditionCheck)) return false;
    }
    if (triggerTypes) {
      if (!triggerType || !triggerTypes.includes(triggerType)) return false;
    }
    return true;
  });
}
