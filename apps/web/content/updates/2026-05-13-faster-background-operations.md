---
title: "Faster background operations with bounded parallelism"
slug: faster-background-operations
date: 2026-05-13
category: improvement
summary: "Background operations now run up to 10x faster with parallelism and deadline guards, preventing stalls at scale."
highlight: false
featureUrl: null
image: null
---

All background operations — policy checks, rule activation, account deletion, billing verification, and export cleanup — now run with bounded parallelism instead of sequentially. Operations that previously took minutes at scale now complete in seconds, with automatic deadline guards that prevent any single operation from stalling the system.

- **Rule activation** now processes rules in parallel and reports exactly how many succeeded, failed, or are retrying. You'll see honest progress during activation and clear feedback afterward.
- **Policy enforcement** posts GitHub commit statuses concurrently with automatic backoff when rate-limited, instead of waiting for each one sequentially.
- **Operations Health panel** now shows active operations in real-time with progress bars, so you can see what's running at a glance.
- Rules that fail to activate now show a "Retrying" badge that auto-refreshes and disappears once resolved.
