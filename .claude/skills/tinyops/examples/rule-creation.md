# Rule Creation Examples

## Example 1: Simple Slack Alert

User: create a rule that alerts #backend when any PR in our repo is open for more than 5 days

Skill:
━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
 RULE BUILDER
━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━

  Trigger    poll (every 1 hour)
  Condition  github > pr_age_days > 5
  Action     slack > send_message to #backend
  Timing     none

```yaml
name: Stale PR Alert
trigger:
  type: poll
  interval: 1h
condition:
  provider: github
  check: pr_age_days
  operator: gt
  value: 5
action:
  provider: slack-notifications
  method: send_message
  params:
    channel: "#backend"
    message: "PR '{{pr_title}}' has been open for {{pr_age_days}} days."
```

Want me to add a weekday-only guard to avoid weekend noise? (optional)

Impact: ~24 executions/day ({percentage}% of your {plan_limit}/day quota)

Ready to validate and deploy? Say "go" or tell me what to change.

---

User: go

Skill:
Validating... passed.
Creating in Watch mode...

✓ Rule created: Stale PR Alert
  ID       a1b2c3...
  Mode     Watch (evaluating, not acting)

Running first check against current data...
  Checked: pr_age_days > 5
  Current value: 12
  Would fire: yes
  If promoted to Live, this would send a message to #backend.

The rule will evaluate hourly but won't send messages until promoted.

  Check progress: /tinyops status a1b2
  Go live: /tinyops promote a1b2

## Example 2: Template-Based Creation

User: set up PR quality checks for my repo

Skill:
━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
 PR QUALITY TEMPLATES
━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━

  1  Stale PR Alert — flag PRs with no activity for 7+ days
  2  Large PR Warning — comment on PRs with 500+ lines
  3  Missing Description — flag PRs with empty descriptions
  *  All three (recommended)

Pick one (1/2/3/*) or describe something custom.

---

User: all three, use #engineering channel

Skill:
Validating... 3/3 passed.
Creating 3 rules with Slack notifications to #engineering...

  ✓ Stale PR Alert (Watch) — polls hourly
  ✓ Large PR Warning (Watch) — fires on PR open
  ✓ Missing Description Alert (Watch) — fires on PR open

All created in Watch mode. They'll evaluate but won't act yet.
Total impact: ~24 executions/day from polling + webhook-triggered checks.

Run '/tinyops test [name]' on any rule to see what it would match.
Say '/tinyops list' to see them, or '/tinyops promote all' when ready.
