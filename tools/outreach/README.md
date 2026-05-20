# TinyOps Design Partner Outreach Toolkit

Local Node + TypeScript toolkit that mines GitHub stargazers from competitor repos, scores them against the TinyOps ICP, generates personalized outreach copy via Claude on AWS Bedrock, and tracks the full outreach funnel in a local SQLite database.

## Quick start

```bash
pnpm install
cp .env.example .env
# Edit .env with your GitHub PAT and AWS credentials
pnpm mine          # ~5-10 min, outputs data/candidates.csv
pnpm openers       # ~3-5 min, outputs data/outreach.csv
pnpm tracker import data/outreach.csv
pnpm tracker queue # Shows next 20 candidates to contact
```

## Setup

### GitHub PAT

1. Go to https://github.com/settings/tokens
2. Generate a classic token with `read:user` scope
3. Add to `.env` as `GITHUB_TOKEN`

### AWS Bedrock (Claude)

The opener generator uses Claude via AWS Bedrock. Auth options:

**Option 1: Default credential chain (recommended)**
If you have `~/.aws/credentials` configured or an IAM role attached, just set the region:
```
AWS_REGION=us-east-1
```

**Option 2: Explicit keys**
```
AWS_REGION=us-east-1
AWS_ACCESS_KEY_ID=AKIA...
AWS_SECRET_ACCESS_KEY=...
```

Required IAM permissions: `bedrock:InvokeModel` on `us.anthropic.claude-sonnet-4-6-v1` and `us.anthropic.claude-opus-4-7-v1`.

## Estimated costs per run

- GitHub API: free (within rate limits)
- AWS Bedrock (Claude Sonnet): ~$2-5 per 300 candidates
- AWS Bedrock (Claude Opus): ~$15-25 per 300 candidates

## Weekly workflow

1. Run `pnpm mine` to refresh candidate list
2. Run `pnpm openers` to generate personalized messages for new candidates
3. Import into tracker: `pnpm tracker import data/outreach.csv`
4. View queue: `pnpm tracker queue --limit=20`
5. Send connection requests manually on LinkedIn
6. Mark sent: `pnpm tracker mark <id> connection_sent`
7. When accepted: `pnpm tracker mark <id> connected`
8. Send follow-up DM, then: `pnpm tracker mark <id> dm_sent`
9. Track replies/bookings/conversions as they come in
10. Check `pnpm tracker stats` for funnel metrics

## CLI flags

### Miner
- `--limit <n>` — Override `MAX_STARGAZERS_PER_REPO` for a quick test run (e.g., `pnpm mine -- --limit 50`)

### Tracker
Run `pnpm tracker --help` for all available commands.

## Troubleshooting

- **Rate limit errors:** The miner auto-waits on rate limits. If it's too slow, reduce `MAX_STARGAZERS_PER_REPO` or use `--limit`.
- **Empty results:** Ensure your `GITHUB_TOKEN` has `read:user` scope and hasn't expired.
- **Opener failures:** Check your AWS credentials have `bedrock:InvokeModel` permission and the region has Claude model access enabled.
- **Stale data:** Delete `data/cache/` to force a fresh fetch from GitHub.
- **Re-generate openers for one candidate:** Delete the matching cache file in `data/cache/` and re-run `pnpm openers`.
