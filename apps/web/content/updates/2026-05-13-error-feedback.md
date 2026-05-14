---
title: "Proper error feedback across dashboard and settings"
slug: error-feedback
date: 2026-05-13
category: fix
summary: "Fixed 15 locations where errors were silently swallowed, added error toasts with retry actions, success confirmations, and full-page error states so you always know when actions fail."
highlight: false
featureUrl: null
image: null
---

Actions that fail now tell you about it. Previously, saving Cost Guard thresholds, exporting CSV reports, deactivating packs, and loading settings pages could all fail silently — leaving you unaware that nothing happened.

- **Save failures** show an error toast with a Retry button, and partial saves warn you which rules persisted
- **Page load failures** show a full-page error with a Retry button and reassurance that your existing configuration is still running
- **Export failures** show an error toast instead of silently doing nothing
- **Success confirmations** now appear for saves and exports so you know the action completed

Error toasts are now color-coded (red border for errors, green for success, amber for warnings) and include a close button for keyboard accessibility.
