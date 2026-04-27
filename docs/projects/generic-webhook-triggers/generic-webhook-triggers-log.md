# Generic Webhook Triggers Implementation Log

## Session: 2026-04-26

### Phase 1: Database Schema & Shared Types — COMPLETE
- Created `webhook_deliveries` table, shared types, trigger schema with `source` field
- 4 new tests, all passing

### Phase 2: Core Webhook Endpoint & Infrastructure Fixes — COMPLETE
- Patched worker-main.ts for triggerData passthrough
- Created RedisModule, WebhookDeliveriesService, WebhookRateLimiter, WebhookService, WebhookController, WebhookModule
- Wired up queue access via setQueue() pattern

### Phase 3: Frontend — Trigger Picker & Webhook URL Display — COMPLETE
- API client methods, CopyButton component, trigger picker redesign (GitHub/Generic sub-selector)
- Webhook URL display with secret reveal + cURL command
- Post-save redirect to ?tab=activity for generic webhook rules

### Phase 4: Frontend — Delivery Logs & Health Indicators — COMPLETE
- Tabs component (WAI-ARIA), delivery log, payload explorer, condition editor webhook_payload provider
- Health dots on rules list page

### Phase 5: Testing & Debugging UX — COMPLETE

#### Work Completed
- Created: `apps/web/src/components/rules/webhook-listening-indicator.tsx`:
  - Pulsing dot animation (scale 1→1.3→1, 1.5s repeat)
  - Polls `getRuleDeliveries` every 3 seconds
  - Transitions to "Webhook received!" with green checkmark + payload preview on first delivery
  - cURL command with copy button
- Created: `apps/web/src/components/rules/webhook-empty-states.tsx`:
  - Three variants: `never_received` (waiting + quick start steps), `never_fired` (conditions not matching), `stopped_receiving` (24h idle warning)
  - Copy buttons for URL and cURL in appropriate states
- Modified: `apps/web/src/app/(dashboard)/rules/[id]/page.tsx`:
  - Added "Send Test Webhook" button in Activity tab header (proxied through `testWebhook` API)
  - Success/error feedback messages after test
  - Listening indicator shown when deliveryCount === 0
  - `onFirstDelivery` callback updates latest delivery + delivery count

---

### Phase 6: Security Hardening — COMPLETE

#### Work Completed
- Modified: `packages/db/src/schema/rules.ts` — added three columns:
  - `hmacSecret` (varchar 255, nullable)
  - `previousWebhookSecret` (varchar 64, nullable)
  - `previousSecretExpiresAt` (timestamp, nullable)
- Modified: `apps/api/src/modules/webhooks/webhook.service.ts`:
  - Dual-secret grace period: accepts both current AND previous secret if not expired
  - HMAC-SHA256 verification: checks `X-Signature-256`, `X-Hub-Signature-256`, or `Stripe-Signature` headers
  - Handles `sha256=` prefix normalization
  - Delivery logging for all HMAC failures
- Modified: `apps/api/src/modules/rules/rules.service.ts`:
  - `rotateWebhookSecret()`: generates new secret, stores old with 24h expiry
  - `setHmacSecret()`: enables/disables HMAC with generated secret
- Modified: `apps/api/src/modules/rules/rules.controller.ts`:
  - `POST :id/rotate-secret` endpoint
  - `POST :id/hmac` endpoint (enable/disable)
- Modified: `apps/api/src/worker-main.ts`:
  - Added 7-day delivery retention cleanup to existing cleanup worker
  - Imports `webhookDeliveries` from @tinyops/db
- Modified: `apps/web/src/lib/api-client.ts`:
  - `rotateWebhookSecret()` and `setHmac()` methods
- Modified: `apps/web/src/components/rules/webhook-url-display.tsx` — full redesign:
  - Secret rotation with confirmation dialog (24h grace period messaging)
  - HMAC toggle (enable/disable) with hidden secret + copy
  - Supported headers listed (X-Signature-256, X-Hub-Signature-256, Stripe-Signature)
- Modified: `apps/web/src/app/(dashboard)/rules/[id]/page.tsx`:
  - `hmacSecret` in RuleDetail interface
  - Passes hmacSecret + onSecretRotated to WebhookUrlDisplay
- All packages compile clean (shared, db, api, web)
- 210 API tests + 31 shared tests pass — zero regressions

---

## Implementation Summary

All 6 phases complete. Files created/modified:

### New Files (12)
- `packages/db/src/schema/webhook-deliveries.ts`
- `packages/shared/src/types/webhook-delivery.ts`
- `apps/api/src/redis.module.ts`
- `apps/api/src/modules/webhooks/webhook.service.ts`
- `apps/api/src/modules/webhooks/webhook.controller.ts`
- `apps/api/src/modules/webhooks/webhook.module.ts`
- `apps/api/src/modules/webhooks/webhook-deliveries.service.ts`
- `apps/api/src/modules/webhooks/webhook-rate-limiter.ts`
- `apps/web/src/components/ui/copy-button.tsx`
- `apps/web/src/components/ui/tabs.tsx`
- `apps/web/src/components/rules/webhook-delivery-log.tsx`
- `apps/web/src/components/rules/webhook-payload-explorer.tsx`
- `apps/web/src/components/rules/webhook-listening-indicator.tsx`
- `apps/web/src/components/rules/webhook-empty-states.tsx`
- `apps/web/src/components/rules/webhook-url-display.tsx`

### Modified Files (12)
- `packages/db/src/schema/index.ts`
- `packages/db/src/schema/rules.ts`
- `packages/shared/src/validation/rule-schema.ts`
- `packages/shared/src/types/rule.ts`
- `packages/shared/src/index.ts`
- `packages/shared/src/validation/rule-schema.test.ts`
- `apps/api/src/app.module.ts`
- `apps/api/src/main.ts`
- `apps/api/src/worker-main.ts`
- `apps/api/src/modules/rules/rules.service.ts`
- `apps/api/src/modules/rules/rules.module.ts`
- `apps/api/src/modules/rules/rules.controller.ts`
- `apps/web/src/lib/api-client.ts`
- `apps/web/src/components/rule-builder/trigger-picker.tsx`
- `apps/web/src/components/rule-builder/condition-editor.tsx`
- `apps/web/src/app/(dashboard)/rules/new/page.tsx`
- `apps/web/src/app/(dashboard)/rules/[id]/page.tsx`
- `apps/web/src/app/(dashboard)/rules/page.tsx`

### Pending
- Database migrations require DATABASE_URL (Railway) — schema files are ready
- Manual testing requires running dev server with database
