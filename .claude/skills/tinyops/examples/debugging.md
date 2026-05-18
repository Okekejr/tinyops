# Debugging Examples

## Example 1: Rule Not Firing (Condition False)

User: why hasn't my stale PR rule fired today?

Skill:
━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
 DIAGNOSIS: Stale PR Alert
━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━

The rule IS running — 8 evaluations today. Every time, the condition was false:

  09:00  pr_age_days = 2  (threshold: 7)  SKIPPED
  10:00  pr_age_days = 2  (threshold: 7)  SKIPPED
  11:00  pr_age_days = 3  (threshold: 7)  SKIPPED
  ...

Verdict: Working correctly. No PRs are older than 7 days right now.

If you expected a stale PR to exist:
  - The PR may be in a different repo than the one connected
  - Recent activity (comments, pushes) resets the age clock
  - Draft PRs may be excluded depending on integration config

Want me to test it against current data, or lower the threshold?

## Example 2: Permission Error

User: debug my deploy safety rule

Skill:
━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
 DIAGNOSIS: Friday Deploy Block
━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━

  Last run     Friday 16:45 (2 days ago)
  Status       FAILED

What happened:
  1. Trigger fired       webhook: deployment event      ✓
  2. Condition checked   deploy_day == 5 (Friday)       ✓ TRUE
  3. Action attempted    github > create_comment        ✗ FAILED

Error: "403: Resource not accessible by integration"

Fix: The GitHub App needs "Pull requests: Write" permission on the target repo.
Update at: https://tinyops.cc/settings/integrations > GitHub > Permissions

After fixing, say '/tinyops test friday-deploy' to verify.

## Example 3: Emergency Stop

User: STOP my rules are spamming slack

Skill:
✓ Emergency stop: 3 rules disabled.

  Stale PR Alert      Live → Off
  Large PR Warning    Live → Off  
  Deploy Failure      Live → Off

No more messages will fire. To investigate:
  '/tinyops debug' — check what triggered the spam
  '/tinyops list' — see all rules

When ready to restore safely:
  '/tinyops enable [name]' — re-enables in Watch mode (won't act until promoted)
