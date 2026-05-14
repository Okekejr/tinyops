---
title: "Fix broken interactions across invite, billing, and settings flows"
slug: broken-interactions-fix
date: 2026-05-13
category: fix
summary: "Fixed 7 broken user interactions including dead buttons, auto-firing actions, wrong routes, and state management issues."
highlight: true
featureUrl: null
image: null
---

Several user-facing interactions that weren't working correctly have been fixed:

- **Upgrade to Pro** button in the PR Health modal now redirects to Stripe checkout as expected.
- **Account deletion** no longer auto-fires on page load. You must now type "delete my account" to confirm, with a clear explanation of the 30-day grace period.
- **Team invitations** now show a preview of the team before you join, including who invited you, your role, and team size. You can accept or decline explicitly.
- **Create account** on the invite page now correctly routes to signup instead of login.
- **Deploy Safety rule toggles** now persist when saved. Previously they appeared interactive but did nothing.
- **Transfer undo retry** button works again when the connection drops.
- **Rule notification subscriptions** in PR Health now persist correctly across page navigation.
