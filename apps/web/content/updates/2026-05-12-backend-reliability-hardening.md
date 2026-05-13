---
title: "Hardened backend reliability: fail-fast config, batched cleanup, state-store resilience"
slug: backend-reliability-hardening
date: 2026-05-12
category: fix
summary: "Fixed 9 architectural gaps that could cause billing failures, lost scan progress, and inflated analytics."
highlight: false
featureUrl: /health
image: null
---

Several backend reliability issues have been fixed that could affect billing, PR Health scans, and rule execution analytics:

- **Billing graceful degradation**: If Stripe keys are missing, billing endpoints now return a clear "temporarily unavailable" message instead of crashing. Admins can see configuration health in System Health.
- **Scan state resilience**: During brief Redis connection interruptions, PR Health scan progress is preserved instead of being silently lost.
- **Accurate rule analytics**: Scheduled rules blocked by business-hours guards no longer create phantom execution rows, giving you accurate run counts.
- **Faster cleanup**: Old webhook deliveries are now purged in safe batches instead of a single unbounded delete that could stall the worker.
- **Clean shutdowns**: The background worker now closes Redis connections properly on deploy, preventing stale connections from accumulating.
