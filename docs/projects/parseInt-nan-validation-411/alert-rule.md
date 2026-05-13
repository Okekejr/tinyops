## Redis Data Integrity Alert

**Log pattern to match:**
- Level: `warn`
- Message contains: `Redis returned non-numeric value`
- Fields present: `key`, `raw`

**Recommended alert configuration:**
- Trigger: >= 3 occurrences in 5 minutes
- Severity: warning
- Action: notify #ops-alerts channel
- Runbook: Check the Redis key reported in `key` field, inspect raw value, flush if corrupted
