export const templateVariables = [
  { value: '{{condition.result}}', description: 'The value returned by your condition check' },
  { value: '{{org.owner.email}}', description: 'Email address of the organization owner' },
  { value: '{{rule.name}}', description: 'The name of this rule' },
  { value: '{{now}}', description: 'Current date and time (ISO format)' },
  { value: '{{trigger.data}}', description: 'Raw data from the triggering event' },
] as const;
