export interface RuleTemplate {
  id: string;
  name: string;
  description: string;
  provider: string;
  yaml: string;
}

export const ruleTemplates: RuleTemplate[] = [
  {
    id: 'vercel-cost-guard',
    name: 'Vercel Cost Guard',
    description: 'Alert when your Vercel bill exceeds a threshold',
    provider: 'vercel',
    yaml: `name: vercel-cost-guard
trigger:
  type: schedule
  cron: "0 9 * * *"
condition:
  provider: vercel
  check: billing.mtd
  operator: gt
  value: 50
action:
  provider: slack
  method: send_message
  params:
    channel: "#alerts"
    message: "Vercel bill hit \${{condition.result}}"`,
  },
  {
    id: 'pr-without-tests',
    name: 'PR Without Tests',
    description: 'Comment on PRs that don\'t include test files',
    provider: 'github',
    yaml: `name: pr-without-tests
trigger:
  type: webhook
  event: github.pull_request.opened
condition:
  provider: github
  check: pr.files
  operator: none_match
  value: "*.test.*"
action:
  provider: github
  method: pr_comment
  params:
    body: "This PR has no test files. Please add tests."`,
  },
  {
    id: 'supabase-row-limit',
    name: 'Supabase Row Limit',
    description: 'Alert when a table exceeds a row count threshold',
    provider: 'supabase',
    yaml: `name: supabase-row-limit
trigger:
  type: poll
  interval: "1h"
condition:
  provider: supabase
  check: table.users.count
  operator: gt
  value: 10000
action:
  provider: email
  method: send
  params:
    to: "{{org.owner.email}}"
    subject: "Supabase scaling alert"
    body: "Users table has {{condition.result}} rows"`,
  },
  {
    id: 'deploy-notification',
    name: 'Deploy Notification',
    description: 'Slack message when code is pushed to main',
    provider: 'github',
    yaml: `name: deploy-notification
trigger:
  type: webhook
  event: github.push
action:
  provider: slack
  method: send_message
  params:
    channel: "#deploys"
    message: "New push to main by {{trigger.data.pusher.name}}"`,
  },
  {
    id: 'daily-digest',
    name: 'Daily Digest',
    description: 'Email summary of yesterday\'s rule executions',
    provider: 'email',
    yaml: `name: daily-digest
trigger:
  type: schedule
  cron: "0 8 * * *"
action:
  provider: email
  method: send
  params:
    to: "{{org.owner.email}}"
    subject: "TinyOps Daily Digest - {{now}}"
    body: "Your rules ran successfully yesterday. Check your dashboard for details."`,
  },
];
