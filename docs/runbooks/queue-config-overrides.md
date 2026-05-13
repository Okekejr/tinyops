# Queue & Scheduler Configuration Overrides

All values below can be set as environment variables. Changes require a restart.

## Timeouts

| Env Var | Default | Unit | What It Controls |
|---------|---------|------|------------------|
| `DIGEST_PER_ORG_TIMEOUT_MS` | 60000 | ms | Max time to process one org's PR Health digest |
| `SCAN_TIMEOUT_MS` | 60000 | ms | Max time for one scan phase (per-repo analysis) |
| `SCAN_HARD_TIMEOUT_MS` | 90000 | ms | Absolute hard limit on entire org scan |
| `CLEANUP_TIMEOUT_MS` | 30000 | ms | Max time for failed-operations cleanup batch |
| `READ_IN_APP_DELAY_MS` | 60000 | ms | Delay before sending email if user read in-app |

## Cron Schedules

| Env Var | Default | Description |
|---------|---------|-------------|
| `CRON_PR_HEALTH_DIGEST` | `0 9 * * *` | Daily PR Health digest (9 AM UTC) |
| `CRON_FAILED_OPS_CLEANUP` | `0 3 * * *` | Cleanup resolved failed operations (3 AM UTC) |
| `CRON_SESSION_CLEANUP` | `0 3 * * *` | Purge expired sessions (3 AM UTC) |
| `CRON_DELETION_PURGE` | `0 4 * * *` | Purge soft-deleted accounts (4 AM UTC) |
| `CRON_POLICY_WEBHOOK_RETENTION` | `30 4 * * *` | Purge old policy webhook deliveries (4:30 AM UTC) |
| `CRON_INVITATION_REMINDERS` | `0 10 * * *` | Send expiring invitation reminders (10 AM UTC) |
| `CRON_DIGEST` | `0 * * * *` | Process notification digests (hourly) |
| `CRON_USAGE_LIMIT` | `0 * * * *` | Check usage limits (hourly) |
| `PR_HEALTH_RECOVERY_INTERVAL_MS` | 900000 | PR Health recovery check interval (15 min) |

## Validation

- Cron patterns are validated at startup with a regex check
- Invalid patterns log an ERROR and fall back to the default
- Numeric overrides that parse to NaN fall back to the default (no crash)

## When to tune

- **Large enterprise org (500+ repos)**: Increase `SCAN_TIMEOUT_MS` and `SCAN_HARD_TIMEOUT_MS`
- **Digest emails timing out**: Increase `DIGEST_PER_ORG_TIMEOUT_MS`
- **Digest arriving too early for US teams**: Change `CRON_PR_HEALTH_DIGEST` to `0 14 * * *` (2 PM UTC / 9 AM ET)
