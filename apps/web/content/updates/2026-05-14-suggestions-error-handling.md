---
title: "Suggestions: error handling and action feedback"
slug: suggestions-error-handling
date: 2026-05-14
category: fix
summary: "Accept, dismiss, and snooze actions now show success/error toasts, rollback on failure, and prevent double-clicks."
highlight: false
featureUrl: /suggestions
image: null
---

Actions on the suggestions page now give you clear feedback and protect against silent data loss.

- **Accept** waits for confirmation before removing the card. If the API fails (plan limit, network error), the card stays put and you see an error toast with a retry option. On success, a toast links directly to the new rule.
- **Dismiss and Snooze** remove the card immediately but roll it back into place with a visual flash if the server rejects the action. Both show an Undo button for 7 seconds so you can reverse the action.
- **Double-clicks** are blocked — each card shows an inline spinner during its action, and concurrent actions on different cards work independently.
- **Dashboard widget** now shows error toasts and rolls back cards on failure instead of failing silently.
