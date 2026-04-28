---
name: audit-codebase
description: >
  Deep codebase auditor + QA tester that finds broken implementations, missing features, dead code,
  best practice violations, security issues, UX logic bugs, and performance problems —
  then cross-references GitHub issues to create new ones or update existing ones with findings.
  Use when: (1) Wanting a full health check of the project, (2) Finding broken or incomplete implementations,
  (3) Detecting gaps between what's built and what's tracked in issues, (4) Before a release to catch loose ends,
  (5) After a big feature merge to verify nothing was missed, (6) Periodic project hygiene check,
  (7) Checking forms, validation, error handling, and data flow for best practices,
  (8) Security audit of auth, input handling, and secrets,
  (9) Thinking like a QA tester — tracing user flows and edge cases through the code.
  (10) Tracing async flows across process boundaries — blocking HTTP handlers, progress state races, polling mismatches.
  Produces a severity-classified audit report across 13 dimensions and syncs all findings to GitHub issues.
---

# Audit Codebase

This skill performs a comprehensive, evidence-based audit of the entire codebase — combining the eye of a staff engineer with the mindset of a QA tester. It scans for broken implementations, missing features, dead code, best practice violations, security issues, UX logic bugs, and performance problems — then cross-references every finding against GitHub issues and either creates new issues or updates existing ones.

## CRITICAL: Evidence-Based Findings Only

**Every finding MUST cite a specific file:line or concrete evidence.** This is NON-NEGOTIABLE.

**DO NOT**:
- Report vague findings ("error handling could be better")
- Guess or assume something is broken without reading the code
- Flag something as missing without verifying it doesn't exist elsewhere
- Create duplicate GitHub issues without checking existing ones first

**EVERY finding must be**:
- Verified by reading the actual code (not inferred from names or structure)
- Classified by severity with a clear justification
- Cross-referenced against existing GitHub issues before creating new ones

## How to Use

Read the complete step-by-step guide in **[references/audit-guide.md](references/audit-guide.md)** which contains:

- Depth levels (quick / standard / deep) and what each covers
- 12 audit dimensions with specific checks for each (including best practices, security, UX logic, performance)
- Parallel sub-agent spawning strategy for efficient scanning
- Evidence verification protocol (the "trust but verify" rules)
- GitHub issue sync process (match, create, update)
- Mandatory audit report structure and template
- False positive prevention rules

**Start by reading that reference file**, then follow the steps outlined there.
