---
title: "Better error feedback and loading states"
slug: error-feedback-loading-states
date: 2026-05-14
category: fix
summary: "Silent failures now show clear error messages with retry options, and loading states appear during transitions."
highlight: false
featureUrl: null
image: null
---

We fixed several places where errors were silently swallowed or transitions happened without any visual feedback.

**What changed:**

- Marking notifications as read now properly reverts if the server fails, with an error toast and retry button for batch operations
- PR Health exact count failures now show an actionable error toast instead of failing silently
- The policy builder is wrapped in an error boundary that catches runtime crashes and lets you retry without losing progress
- Changing the time period on Cost Guard now dims the content while data refreshes, so you know something is happening
- The unsubscribe page now distinguishes rate limits from network errors, showing a countdown with automatic retry instead of a generic error
- Team page approval settings show a skeleton layout while loading instead of blank space
