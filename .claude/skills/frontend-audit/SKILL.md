---
name: frontend-audit
description: >
  Frontend-specific audit that checks every page and component for UI quality, accessibility,
  responsiveness, and consistency issues. Not a code review — a UI quality gate.
  Use when: (1) Checking all pages for missing loading, error, and empty states,
  (2) Auditing accessibility (aria labels, contrast, keyboard nav, screen reader),
  (3) Finding mobile responsiveness gaps,
  (4) Detecting inconsistent spacing, sizing, or color usage across pages,
  (5) Checking animation performance and reduced-motion support,
  (6) Before a release to verify UI polish across the whole app,
  (7) After a redesign to catch regressions.
  Produces a page-by-page UI quality report with severity-classified findings.
---

# Frontend Audit

This skill audits every page and component in the frontend for UI quality issues — missing states, accessibility gaps, responsiveness failures, and visual inconsistencies. It reads actual component code to verify, not just skim file names.

## CRITICAL: Page-by-Page, Not Guesswork

**Every finding MUST identify the specific page/component and the exact code location.** This is NON-NEGOTIABLE.

**DO NOT**:
- Report "some pages might be missing loading states" — name which pages
- Flag accessibility issues without checking the actual JSX/HTML
- Claim mobile responsiveness is broken without reading the responsive classes
- Assume a state is missing without verifying the component renders nothing for that case

**EVERY finding must**:
- Name the page route and component file with line number
- Describe what's missing or broken with specifics
- Be verified by reading the actual render logic, not inferred from file names
- Note whether it's visible to users or only in edge cases

## How to Use

Read the complete step-by-step guide in **[references/frontend-audit-guide.md](references/frontend-audit-guide.md)** which contains:

- 8 audit dimensions with per-page checklists
- Parallel agent strategy for scanning all pages efficiently
- State completeness matrix (loading, error, empty, success, partial)
- Accessibility checklist (WCAG 2.1 AA)
- Responsive breakpoint verification method
- Visual consistency checks against design tokens
- Severity classification and report template

**Start by reading that reference file**, then follow the steps outlined there.
