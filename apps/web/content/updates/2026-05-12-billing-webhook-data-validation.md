---
title: "Fixed silent data corruption in billing webhooks"
slug: billing-webhook-data-validation
date: 2026-05-12
category: fix
summary: "Added runtime validation for Redis-sourced values to prevent duplicate event processing and invalid retry timestamps."
highlight: false
featureUrl: null
image: null
---

Stripe webhook dedup tracking and approval notification suppression now validate data read from Redis before using it. Previously, corrupted Redis values could silently produce NaN in counter logic and invalid timestamps in API responses. The system now falls back to safe defaults and logs a structured warning for ops visibility.
