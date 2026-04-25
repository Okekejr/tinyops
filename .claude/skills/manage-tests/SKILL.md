---
name: manage-tests
description: |
  Comprehensive test management skill for planning and implementing tests. Use when:
  (1) Planning tests for features - creating test plans with specifications, priorities, and coverage strategies following testing pyramid principles
  (2) Implementing tests - writing unit and integration tests according to approved test plans with quality standards enforcement
  (3) Working with any test type - unit tests, integration tests across the codebase
  (4) Need testing standards - accessing naming conventions, quality standards, and implementation patterns.

  Covers complete test lifecycle from planning through implementation with test pyramid principles (majority unit, some integration), quality verification, and standards compliance.
---

# Manage Tests Skill

Test planning and implementation for the project. Load this skill before writing, editing, or planning ANY test.

## Operating Modes

This skill is invoked in different scenarios. How you use it depends on your context:

### Mode 1: Spontaneous Test Writing
**When**: User asks to write tests without an existing plan (e.g., "write tests for the user service")

**Approach**:
1. Identify what you're testing (service, module, utility, component)
2. Follow the patterns in the reference guides
3. Apply [universal-standards.md](references/universal-standards.md) for naming and linting

### Mode 2: Test Planning (Part of Implementation Plan)
**When**: Creating a testing strategy as part of a larger implementation plan (e.g., via create-plan workflow)

**Approach**:
1. Load [planning/testing-philosophy.md](references/planning/testing-philosophy.md) for decision frameworks (unit vs integration)
2. Output a **testing strategy section** within the larger plan document
3. Focus on test distribution (70/25/5), priority order, and what to test

### Mode 3: Test Implementation (From Existing Plan)
**When**: Implementing tests from an approved test plan document

**Approach**:
1. **Read the test plan document first** - it contains the specifications you should follow
2. Follow the plan's specifications for test cases, priorities, and coverage
3. Ensure all quality gates are met before marking complete
4. Apply [universal-standards.md](references/universal-standards.md) for final linting and naming checks

### Quick Reference: Which Files to Load

**Always load for ANY test work:**
- [testing-philosophy.md](references/planning/testing-philosophy.md) - Core principles, testing pyramid, mocking philosophy
- [universal-standards.md](references/universal-standards.md) - Naming, AAA pattern, linting

## Critical Reminders

### Integration Test Philosophy

- **Happy path = 80% of tests** - Prove core logic works, not edge case coverage
- **Tests are documentation** - A developer should understand the feature by reading the tests
- **2-3 core failure modes max** - Only test real production failures
- **Mock external APIs only** - Mock third-party APIs and external services at the HTTP boundary
- **Test async code properly** - Use appropriate async test support for your framework

### All Tests (Unit + Integration)

- **Test contracts, not internals** - Mock dependencies, test YOUR code's behavior
- **Specific matchers only** - Use actual values, not generic matchers unless truly dynamic
- **No hardcoded timeouts** - Use polling patterns for async operations

### Testing Pyramid

- **~70% Unit tests** - Fast, isolated, mock dependencies
- **~25% Integration tests** - Real service interactions, mocked external APIs
- **~5% E2E tests** - Only the most critical flows

## Quality Gates (Before Marking Complete)

1. Linting passes with ZERO errors
2. Type checking passes (if applicable)
3. Test runs AND fails appropriately when code breaks
4. No "should" in test names - use imperative verbs
5. Clear AAA sections (Arrange, Act, Assert)
