---
title: "Strengthened sign-in security"
slug: sign-in-security-hardening
date: 2026-05-05
category: security
summary: "Hardened authentication to protect against bypass techniques. Added session management for admins."
highlight: true
featureUrl: /settings
image: null
---

We strengthened sign-in security to protect against a class of authentication bypass techniques. No accounts were affected.

This update includes:

- **Token algorithm enforcement** — Sign-in tokens now strictly verify the expected cryptographic algorithm, blocking a known class of bypass attacks.
- **Session management** — Admins can now view active sessions across their organization and revoke individual sessions or sign out all devices at once.
- **Security audit logging** — Failed authentication attempts are logged with IP and device details, visible in the audit log under the "Authentication" filter.
- **Security alerts** — Configurable email alerts notify owners when suspicious sign-in activity is detected.

No action is required. All existing sessions continue to work normally.
