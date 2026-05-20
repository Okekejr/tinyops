---
title: "Faster pack operations"
slug: faster-pack-operations
date: 2026-05-19
category: improvement
summary: "Pack deactivation and rule restoration now run in parallel, completing in seconds instead of minutes for large packs."
highlight: false
featureUrl: /dashboard/pr-health/settings
image: null
---

Pack operations are now significantly faster. Deactivating a pack with 200 rules previously took up to 2 minutes — it now completes in under 3 seconds.

- **Parallel processing** for all pack deactivation, rule restoration, and cleanup operations
- **Confirmation dialog** before disabling a pack, with clear impact summary and reassurance that you can re-enable anytime
- **Success feedback** showing exactly how many rules were removed
- **MCP timeout protection** preventing AI assistant conversations from hanging indefinitely when the API is slow
