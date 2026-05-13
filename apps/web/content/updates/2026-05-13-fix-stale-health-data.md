---
title: "Fix stale health data and remove synthetic sparklines"
slug: fix-stale-health-data
date: 2026-05-13
category: fix
summary: "Integration health dashboard now updates instantly on connect/disconnect, with honest empty states replacing previously fake data."
highlight: false
featureUrl: /integrations?tab=health
image: null
---

The integration health dashboard now reflects real-time status changes. Previously, health data could remain stale for up to 60 seconds after connecting or disconnecting an integration. Now, all health widgets update immediately when integration state changes.

- **Removed synthetic sparkline data** that was generating fake health trends using mathematical formulas instead of real metrics. Cards now show an honest "Awaiting data" state until real health history is available.
- **Fixed PR scan cancel** targeting the wrong endpoint, which could have inadvertently cancelled an unrelated organization scan.
- **Removed hardcoded mock events** from the health detail modal, which displayed a "Sample data" badge over fabricated webhook events.
- **Added premium animations** including sparkline draw-in effects, smooth status dot transitions, and a revalidation progress indicator.
