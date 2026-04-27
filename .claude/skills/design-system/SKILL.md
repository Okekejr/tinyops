---
name: design-system
description: >
  Build, maintain, and enforce a design system — tokens, typography, spacing, component APIs, and variant standards.
  Use when: (1) Defining or updating design tokens (colors, fonts, spacing, radii, shadows),
  (2) Creating or refactoring shared UI components with consistent APIs,
  (3) Auditing components against the token system for consistency violations,
  (4) Generating component variants from the design system,
  (5) Migrating from ad-hoc styles to a token-based system,
  (6) Reviewing a PR that adds or modifies UI components,
  (7) Onboarding someone to the design system conventions.
  Produces token definitions, component specs, consistency audit reports, and migration guides.
---

# Design System

This skill builds, maintains, and enforces a token-based design system. It ensures every color, font size, spacing value, radius, and shadow in the codebase comes from a defined set of tokens — and that every component follows consistent API patterns.

## CRITICAL: Tokens Are the Source of Truth

**Every visual value in the codebase MUST trace back to a design token.** This is NON-NEGOTIABLE.

**DO NOT**:
- Approve raw hex values, pixel sizes, or arbitrary Tailwind values that bypass tokens
- Create tokens without verifying they don't duplicate existing ones
- Rename tokens without grep-confirming every usage across the codebase
- Define a component API that conflicts with existing component patterns

**EVERY action must**:
- Reference the actual token files (CSS variables, Tailwind config, theme files)
- Verify changes against the full codebase — not just the file being edited
- Preserve backward compatibility or explicitly list every file that needs updating

## How to Use

Read the complete step-by-step guide in **[references/design-system-guide.md](references/design-system-guide.md)** which contains:

- Token taxonomy (color, typography, spacing, elevation, motion)
- Token definition and naming conventions
- Component API standards and variant patterns
- Consistency audit process
- Migration workflow for converting ad-hoc styles to tokens
- Token change protocol (safe renaming, deprecation, removal)

**Start by reading that reference file**, then follow the steps outlined there.
