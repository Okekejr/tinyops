---
title: "Auth security hardening and validation fixes"
slug: auth-security-hardening
date: 2026-05-13
category: security
summary: "Fixed credential autofill prevention, aligned password validation rules, added session caching for faster page loads, and hardened callback URL sanitization."
highlight: false
featureUrl: /settings
image: null
---

Your credentials and tokens are now better protected across TinyOps:

- **Token inputs no longer trigger browser autofill** — GitHub PATs and API keys won't be suggested or cached by password managers (1Password, LastPass, Dashlane, and browser built-in managers)
- **Password rules are consistent everywhere** — the profile settings page now shows the same 4-rule checklist as signup (8-72 characters, uppercase, number, special character), so you always know exactly what's required
- **Pages load faster** — session checks are now cached and deduplicated, eliminating 3-5 redundant network calls on every page load
- **Callback URLs are sanitized** — login redirects are protected against open-redirect attacks
- **Invite link tokens are no longer leaked** via referrer headers to external sites
