---
title: "Better feedback for policy changes, rollbacks, and settings"
slug: mutation-feedback
date: 2026-05-13
category: improvement
summary: "Actions now show clear success/failure feedback, rollbacks display progress, and partial save failures tell you exactly which items need attention."
highlight: false
featureUrl: /policies
image: null
---

You no longer have to wonder whether your action worked. Policy toggles now shake and show an inline error when they fail to save, instead of silently reverting. The rollback button shows success or failure directly in the confirmation dialog, so you know the state of production without leaving the page.

When threshold saves partially fail, you now see exactly which ones succeeded and which need retrying, with persistent visual badges on affected rows. Deploy safety cards show per-source health indicators when any data feed is stale or unavailable. Rule test permission errors now explain what access you need instead of showing a generic message.

- Policy toggle: shake animation + contextual error on revert
- Rollback: in-modal result display (success with URL, failure with retry)
- Deploy safety: per-card staleness indicators with retry
- Thresholds: itemized partial failure toast + "Unsaved" badges
- Scheduler retry: spinner always resets, shows success/failure state
- Dry-run results: kept visible after save with "stale" warning banner
- Account deletion: smooth SPA transitions (no full-page reloads)
