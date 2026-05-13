---
title: "Backend hardening: safer data handling and clearer notifications"
slug: backend-hardening
date: 2026-05-13
category: security
summary: "Fixed silent infrastructure failures, added data validation to stored configurations, and improved unsubscribe link security."
highlight: true
featureUrl: /deploy-safety
image: null
---

We shipped a set of backend reliability and security improvements that make TinyOps more resilient and transparent when things go wrong.

- **Configuration validation** — Stored settings for policies, approval workflows, and PR health rules are now validated at read time. Corrupted data is auto-repaired to safe defaults, and admins are notified when a repair occurs.
- **Health check visibility** — If a post-deploy health check fails to run, you now see a clear "Health: not checked" indicator on the Deploy Safety dashboard with guidance on what to do next.
- **Unsubscribe link improvements** — Links now expire after 30 days (down from 1 year) and show only the email category that triggered them. Expired links offer a one-click "Send me a new link" recovery flow.
- **Template guardrails** — The rule editor now warns you in real time if a template variable path could cause issues, while the backend blocks prototype-traversal attempts.
- **Logging upgrades** — Infrastructure failures that were previously invisible (R2 upload errors, health check enqueue failures, Slack notification failures) now log at error level and trigger admin notifications.

No action is required. Existing configurations continue to work normally.
