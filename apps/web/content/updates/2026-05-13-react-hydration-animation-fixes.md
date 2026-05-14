---
title: "Fix React hydration mismatches and animation bugs"
slug: react-hydration-animation-fixes
date: 2026-05-13
category: fix
summary: "Resolved 8 frontend issues including layout shifts on mobile, broken sparkline gradients, a stuck countdown timer, and janky dismiss animations."
highlight: false
featureUrl: null
image: null
---

A sweep of correctness fixes across the dashboard, addressing hydration mismatches, visual collisions, and animation bugs.

- **Transfer countdown** — The undo-transfer timer now ticks reliably regardless of parent re-renders, shows seconds in the final minute, and recovers correctly after tab sleep/wake.
- **Sparkline gradients** — Multiple PR health sparklines on the same page now each render their own gradient fill instead of all sharing one (which caused wrong colors).
- **Mobile layout stability** — Policy pages no longer shift on mobile after load. Responsive sizing is now handled via CSS rather than JavaScript viewport checks.
- **Suspense boundaries** — Rules detail and Approvals pages no longer bail out of server-side rendering. Page loads are faster and console warnings are gone.
- **Dismiss animations** — Team invite prompt and upgrade banner now animate out smoothly when dismissed instead of vanishing instantly.
- **Reduced motion** — The repo switcher now reacts immediately to OS accessibility preference changes without requiring a page reload.
