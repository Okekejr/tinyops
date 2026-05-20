---
title: "Suggestions: data integrity fixes and AI budget visibility"
slug: suggestions-data-integrity
date: 2026-05-19
category: fix
summary: "Fixes repeated suggestions, lost rule name customization, budget counter issues, and adds AI scan budget visibility."
highlight: false
featureUrl: /suggestions
image: null
---

Four data integrity issues in the suggestions module have been resolved, and you can now see your AI scan budget at a glance.

- **No more repeated suggestions.** Previously, accepting a suggestion could still show it again on the next scan. Deduplication now correctly tracks which templates you have already accepted.
- **Custom rule names are preserved.** When you edit a rule name in the "Customize and create" sheet, your chosen name is now used. The success toast confirms the exact name that was saved.
- **AI budget counter fixed.** A race condition could permanently block AI-generated suggestions with no visible error. The counter now self-heals and resets reliably each month.
- **Plan limits enforced correctly.** Rapid concurrent accepts can no longer bypass your plan's rule limit. If you hit the limit, you see a clear upgrade prompt.
- **Budget visibility.** Paid plans now see remaining AI scan count near the scan button, and a clear message when the monthly limit is reached with the reset date.
