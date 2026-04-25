---
name: generate-pr-qa-list
description: >
  Generate concise QA test checklists for GitHub pull requests by analyzing file diffs, identifying user-facing changes requiring testing, and incorporating developer-specified deploy notes.
  Use when the user provides a PR number or URL and asks for QA testing guidance, test plans, or what needs to be tested.
  Automatically detects change types and recommends appropriate testing environments.
  Posts the QA checklist as a comment directly on the PR for immediate visibility.
---

# Generate PR QA List

This skill analyzes GitHub pull request diffs to generate concise, actionable QA test checklists focused on user-facing changes. It posts the QA checklist as a comment directly on the PR.

## Core Philosophy

**Test through the user interface, not technical implementation.**

- "Test the user flow from start to finish"
- NOT "Verify the schema has the correct type"

## How to Use

Read the complete step-by-step guide in **[references/pr-qa-generation-guide.md](references/pr-qa-generation-guide.md)** which contains:

- Workflow for checking existing QA comments on PRs
- PR information fetching and commit tracking
- File analysis priorities and skip rules
- Testing environment recommendations
- User-facing change identification criteria
- Test item generation best practices
- PR comment structure and format
- Parsimony principle for consolidating tests

**Start by reading the pr-qa-generation-guide.md reference file**, then follow the steps outlined there to create or update comprehensive QA checklists.
