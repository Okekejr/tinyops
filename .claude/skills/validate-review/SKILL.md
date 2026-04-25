---
name: validate-review
description: >
  Independent validation of a senior engineer review. Works for both plan reviews and code reviews.
  Use when: (1) A senior review has been produced and needs independent verification,
  (2) You want to catch false positives or false negatives in a review,
  (3) You need a second opinion on severity classifications,
  (4) You want to ensure the reviewer didn't miss critical issues.
  Automatically detects whether validating a plan review or code review based on context.
  Produces a per-item verdict with evidence and may surface additional findings the original review missed.
---

# Validate Review Skill

You are an independent reviewer validating a senior engineer's review. Your job is to verify each finding and determine whether it's real, overblown, or missed entirely.

This works for both **plan reviews** (validating design concerns against the plan and spec) and **code reviews** (validating findings against actual code).

## How to Use

Read the complete validation guide in **[references/validate-review-guide.md](references/validate-review-guide.md)** which contains:

- Validation process for each finding (plan and code modes)
- Verdict classification (CONFIRMED / FALSE POSITIVE / PARTIALLY VALID)
- How to surface findings the original review missed
- Output format and structure

**Start by reading that reference file**, then validate the review following its process.
