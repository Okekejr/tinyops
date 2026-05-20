---
title: "Strengthened admin session and billing authorization"
slug: admin-session-authorization
date: 2026-05-19
category: security
summary: "Added role freshness checks to admin session endpoints, org-scoped reconciliation status, and immediate cache invalidation on role changes."
highlight: false
featureUrl: null
image: null
---

Admin session management endpoints now enforce role freshness checks on every request. When an admin's role is revoked, they are immediately blocked from managing other users' sessions — no more waiting for the 5-minute cache window.

- Role changes and member removals now take effect instantly across all protected endpoints
- Reconciliation status is now org-scoped, preventing cross-tenant data access
- Path parameters are validated as UUIDs before reaching the database
- Demoted admins receive an in-app notification explaining the change
