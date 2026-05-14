---
title: "Waitlist signup reliability improvements"
slug: waitlist-signup-reliability
date: 2026-05-14
category: fix
summary: "Fixed an issue where password managers could interfere with waitlist signups, and improved storage resilience across all dashboard pages."
highlight: false
featureUrl: /waitlist
image: null
---

Password managers (1Password, Bitwarden, Chrome autofill) could silently block waitlist signups by filling our anti-spam field. You'd see a success message but never receive a confirmation email.

- **Signup form** no longer triggers password manager autofill on the spam-prevention field. If you previously signed up and never got a confirmation, a retry link now appears after a few seconds.
- **Dashboard pages** (policies, rules, approvals, notifications, onboarding) now handle storage errors gracefully instead of crashing in private browsing or when storage is full.
- **Attribution tracking** now captures full UTM parameters (source, medium, campaign) and persists first-touch attribution across sessions.
