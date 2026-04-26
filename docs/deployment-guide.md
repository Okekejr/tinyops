# TinyOps Deployment & Launch Guide

Everything needed to go from local development to production.

---

## 1. Infrastructure Setup (Railway)

### PostgreSQL
- [ ] Run `railway login` (opens browser for GitHub auth)
- [ ] Create a new project: `railway init` or via dashboard
- [ ] Add PostgreSQL plugin (v16)
- [ ] Copy the `DATABASE_URL` from Railway's Variables tab

### Redis
- [ ] Add Redis plugin (v7) to the same Railway project
- [ ] Copy the `REDIS_URL` from Railway's Variables tab

### Run Database Migration
Once PostgreSQL is provisioned:
```bash
DATABASE_URL=postgres://... pnpm --filter @tinyops/db db:migrate
```
Migration file is already generated at `packages/db/src/migrations/0000_special_sway.sql` — creates all 6 tables, indexes, and foreign keys.

---

## 2. Generate Secrets

### Encryption Key (for credential storage)
```bash
openssl rand -hex 32
```
Produces a 64-character hex string. Set as `ENCRYPTION_KEY`.

### NextAuth Secret (for JWT signing)
```bash
openssl rand -base64 32
```
Set as `NEXTAUTH_SECRET` on **both** the API and Web apps.

---

## 3. External Service Accounts

### Stripe (Billing)
- [ ] Create Stripe account at stripe.com
- [ ] In Stripe Dashboard, create 3 Products (Pro, Team, Business) each with Monthly and Annual prices:

| Product | Monthly Price | Annual Price |
|---------|-------------|-------------|
| Pro | $19/mo | $190/yr |
| Team | $49/mo | $490/yr |
| Business | $99/mo | $990/yr |

- [ ] Copy the 6 Price IDs → set as env vars (see section 4)
- [ ] Go to Developers → Webhooks → Add endpoint:
  - URL: `https://your-api-domain.railway.app/api/billing/webhooks/stripe`
  - Events: `checkout.session.completed`, `customer.subscription.updated`, `customer.subscription.deleted`, `invoice.payment_failed`
- [ ] Copy the Webhook Signing Secret → set as `STRIPE_WEBHOOK_SECRET`

### GitHub OAuth (Login)
- [ ] Go to GitHub → Settings → Developer Settings → OAuth Apps → New
- [ ] Homepage URL: `https://your-frontend-domain.vercel.app`
- [ ] Callback URL: `https://your-frontend-domain.vercel.app/api/auth/callback/github`
- [ ] Copy Client ID → `GITHUB_CLIENT_ID`
- [ ] Copy Client Secret → `GITHUB_CLIENT_SECRET`

### Resend (Email)
- [ ] Create account at resend.com
- [ ] Generate API key → set as `EMAIL_API_KEY`
- [ ] Verify your sending domain (or use Resend's sandbox for testing)
- [ ] Optionally set `EMAIL_FROM` (defaults to `noreply@tinyops.dev`)

### Slack OAuth (for user integrations — optional for launch)
- [ ] Create Slack App at api.slack.com
- [ ] OAuth scopes: `chat:write`, `channels:read`, `files:write`
- [ ] Users connect their own workspaces from the Integrations page

---

## 4. Environment Variables

### API (Railway — `apps/api`)

**Required:**
| Variable | Example | Notes |
|----------|---------|-------|
| `DATABASE_URL` | `postgres://user:pass@host:5432/tinyops` | From Railway PostgreSQL plugin |
| `REDIS_URL` | `redis://default:pass@host:6379` | From Railway Redis plugin |
| `NEXTAUTH_SECRET` | `K7x3...` (base64) | Same value on web and api |
| `ENCRYPTION_KEY` | `a1b2c3...` (64 hex chars) | For AES-256-GCM credential encryption |
| `STRIPE_SECRET_KEY` | `sk_live_...` | From Stripe Dashboard |
| `STRIPE_WEBHOOK_SECRET` | `whsec_...` | From Stripe webhook endpoint |
| `EMAIL_API_KEY` | `re_...` | From Resend |
| `FRONTEND_URL` | `https://tinyops.dev` | For CORS and Stripe redirect URLs |

**Stripe Price IDs:**
| Variable | Notes |
|----------|-------|
| `STRIPE_PRO_MONTHLY_PRICE_ID` | `price_...` from Stripe |
| `STRIPE_PRO_ANNUAL_PRICE_ID` | `price_...` from Stripe |
| `STRIPE_TEAM_MONTHLY_PRICE_ID` | `price_...` from Stripe |
| `STRIPE_TEAM_ANNUAL_PRICE_ID` | `price_...` from Stripe |
| `STRIPE_BUSINESS_MONTHLY_PRICE_ID` | `price_...` from Stripe |
| `STRIPE_BUSINESS_ANNUAL_PRICE_ID` | `price_...` from Stripe |

**Optional:**
| Variable | Default | Notes |
|----------|---------|-------|
| `PORT` | `3001` | Railway sets this automatically |
| `LOG_LEVEL` | `info` | Options: debug, info, warn, error |
| `EMAIL_FROM` | `noreply@tinyops.dev` | Sender address for emails |
| `NODE_ENV` | — | Set to `production` on Railway |

### Web Frontend (Vercel — `apps/web`)

| Variable | Example | Notes |
|----------|---------|-------|
| `NEXTAUTH_SECRET` | Same as API | Must match API secret |
| `NEXT_PUBLIC_API_URL` | `https://your-api.railway.app` | Public — visible in browser |
| `GITHUB_CLIENT_ID` | `Iv1.abc123...` | From GitHub OAuth App |
| `GITHUB_CLIENT_SECRET` | `ghp_...` | From GitHub OAuth App |

---

## 5. Deploy API to Railway

- [ ] Connect GitHub repo to Railway project
- [ ] Set root directory to `apps/api` (or use monorepo build)
- [ ] Build command: `cd ../.. && pnpm turbo build --filter=@tinyops/api`
- [ ] Start command: `node dist/main.js`
- [ ] Set all env vars from section 4
- [ ] Deploy

### Worker Process (same codebase, separate Railway service)
- [ ] Add another service in the same Railway project
- [ ] Same repo + build, but different start command:
  - `node dist/workers/rule-executor.worker.js`
- [ ] Shares the same `DATABASE_URL` and `REDIS_URL`

---

## 6. Deploy Frontend to Vercel

- [ ] Import GitHub repo in Vercel
- [ ] Root directory: `apps/web`
- [ ] Build command: `cd ../.. && pnpm turbo build --filter=@tinyops/web`
- [ ] Framework preset: Next.js
- [ ] Set all env vars from section 4
- [ ] Deploy

---

## 7. Domain Setup

- [ ] Register domain (tinyops.dev or tinyops.app)
- [ ] Point domain to Vercel (frontend)
- [ ] Set up API subdomain (e.g., `api.tinyops.dev`) pointing to Railway
- [ ] Update `FRONTEND_URL` on Railway to use the real domain
- [ ] Update `NEXT_PUBLIC_API_URL` on Vercel to use `api.tinyops.dev`
- [ ] Update GitHub OAuth callback URL to use real domain
- [ ] Update Stripe webhook URL to use `api.tinyops.dev`

---

## 8. Post-Deploy Verification

- [ ] `GET https://api.tinyops.dev/health` returns `{"status":"ok"}`
- [ ] Landing page loads at `https://tinyops.dev`
- [ ] Sign up with email/password works
- [ ] Sign up with GitHub OAuth works
- [ ] After signup, user has a default org and sees onboarding
- [ ] Can connect an integration (try Vercel with API token)
- [ ] Can create a rule via visual builder
- [ ] Can create a rule via YAML
- [ ] Scheduled rule fires on time
- [ ] Execution logs page shows the execution
- [ ] Upgrade to Pro via Stripe Checkout works
- [ ] Plan limits update after upgrade
- [ ] Stripe Customer Portal accessible

---

## 9. Monitoring Setup (Recommended)

- [ ] Set up error tracking (Sentry, LogRocket, or similar)
  - Add to both API and Web apps
  - Configure source maps for better stack traces
- [ ] Monitor Railway logs for API errors
- [ ] Set up uptime monitoring (e.g., Betterstack, UptimeRobot)
  - Monitor `https://api.tinyops.dev/health`
  - Alert if response time > 5s or status != 200

---

## 10. Launch Activities

- [ ] Record 60-second demo video showing: create rule → see it fire → view logs
- [ ] Write Show HN post (focus on the problem: "GitHub Actions for everything that isn't CI/CD")
- [ ] Prepare Product Hunt page (screenshots, tagline, description)
- [ ] Draft Twitter/X announcement thread (3-5 tweets)
- [ ] Post to relevant dev communities (r/selfhosted, r/devops, Indie Hackers, etc.)

---

## Quick Reference: Generate All Secrets at Once

```bash
echo "NEXTAUTH_SECRET=$(openssl rand -base64 32)"
echo "ENCRYPTION_KEY=$(openssl rand -hex 32)"
```
