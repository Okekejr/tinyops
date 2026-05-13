---
title: "Frontend performance and trust fixes"
slug: frontend-performance-trust-fixes
date: 2026-05-13
category: fix
summary: "Removed misleading API key generator, fixed incorrect billing limits, optimized homepage loading, and added webhook timeout handling."
highlight: false
featureUrl: null
image: null
---

A round of fixes addressing frontend trust issues and performance gaps.

- **API Key Manager** — The placeholder key generator that produced non-functional `sk_live_` strings has been replaced with a clear "Coming Soon" preview. No fake keys can be copied or confused with real credentials.
- **Billing modal accuracy** — The downgrade warning now shows correct plan limits pulled from a single source of truth, instead of hardcoded numbers that had drifted out of date.
- **Homepage performance** — The marketing page now renders its shell server-side for faster initial paint, with interactive sections loading as optimized client islands.
- **Webhook indicator** — The connection listener now automatically pauses after 5 minutes with progressive feedback (reassuring messages, troubleshooting tips, skip/resume options) instead of polling indefinitely in silence.
- **Plan limits consistency** — All UI surfaces displaying plan limits (pricing tables, upgrade modals, billing settings) now reference shared constants, preventing future drift.
