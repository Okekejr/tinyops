# PR QA Generation Guide

Complete step-by-step guide for analyzing GitHub pull requests and generating user-facing QA test checklists as PR comments.

## Workflow

### 1. Check for Existing QA Comment

Before creating a new comment, check if a QA checklist already exists:

```bash
gh pr view <PR_NUMBER> --json comments --jq '.comments[] | select(.body | contains("# QA Testing Checklist")) | {id: .id, body: .body}'
```

If a QA comment exists:
1. Extract the current commit hash from metadata
2. Compare with latest commit
3. If identical: Comment is up-to-date, inform user
4. If different: Edit the existing comment with new content

### 2. Fetch PR Information

```bash
gh pr view <PR_NUMBER> --json title,body,files,headRefOid,url,baseRefName
```

### 3. Analyze Changed Files - CRITICAL: Only Analyze Diffs

**You MUST fetch and analyze the actual DIFF/PATCH for each file, NOT the full file content.**

```bash
gh api repos/{owner}/{repo}/pulls/<PR_NUMBER>/files --paginate | jq -r '.[] | select(.filename == "<file_path>") | .patch'
```

**Only generate test items for lines that were ADDED or MODIFIED.**

Focus analysis on these file types:

**High Priority - User-Facing Code:**
- Frontend components and pages
- API route handlers
- Localization files

**Analyze but test through UI:**
- Backend services (identify user-facing impact only)

**Skip These File Types:**
- All `.md` files (documentation)
- Test files (`*.spec.*`, `*.test.*`)
- Generated files
- Build configuration files
- CI/CD workflows (unless they affect deployment)
- Database migrations (test the feature that uses the new schema)

### 4. Identify User-Facing Changes

For each relevant file change, ask: **"How does this change what the user sees or experiences?"**

Focus on:
1. **New Features**: New pages, components, or user flows
2. **Behavior Changes**: Modified user interactions, validation rules
3. **UI/UX Changes**: Visual updates, layout changes
4. **Localization**: New text strings
5. **Navigation**: New routes
6. **Error Handling**: New error messages visible to users

**For Backend Changes:**
- Identify which UI pages/flows use the changed API
- Test those pages end-to-end
- Don't test the API directly

### 5. Generate Test Items

**Structure each test item with:**

```markdown
- [ ] **[Brief test objective]**: [Specific user action and expected outcome]
  - Files: `path/to/file1`, `path/to/file2`
```

**Best Practices:**
- **User-centric**: Describe what the user does and sees
- **End-to-end**: Test complete flows, not individual API calls
- **Action-oriented**: Start with verbs (Test, Verify, Confirm, Check)
- **Observable**: Focus on what can be seen/experienced in the UI

### 6. Create or Update QA Comment

**Create a new comment:**

```bash
gh pr comment <PR_NUMBER> --body "$(cat <<'EOF'
<!-- qa-metadata
commit_hash: <LATEST_COMMIT_SHA>
created: <YYYY-MM-DD>
-->

# QA Testing Checklist

**Commit:** `<SHORT_COMMIT_HASH>`
**Generated:** <YYYY-MM-DD>

## Overview

<1-2 sentence summary of main user-facing changes>

## Testing Environment

**Recommended environment for this PR:**
<Environment recommendation>

## Frontend Testing

### <Feature/Area Name>

- [ ] **<Test objective>**: <User action and expected outcome>
  - Files: `path/to/file`

### Backend Changes Summary

<Brief note about backend changes and how they're tested through the UI flows above>
EOF
)"
```

### 7. Apply Parsimony Principle

**Aim for 10-25 test items maximum.** Consolidate related tests:

**Too Granular** (5 separate items):
- Test page loads
- Test card component shows
- Test price formatting
- Test image display
- Test action button

**Consolidated** (1-2 items):
- [ ] **Test product listing page**: View page, verify items display with correct data and images, interact with action buttons
  - Files: `src/app/products/page.tsx`

## Red Flags to Avoid

Never create test items like these:
- "Verify schema has new fields"
- "Test database migration"
- "Test API endpoint directly"
- "Verify mutation works"
- "Test graceful API failure handling"

Instead, always frame tests as:
- "Test [user action] and verify [user outcome]"
- "Complete [user flow] and confirm [user experience]"
- "Verify user can [action] successfully"

## Key Principles

1. **User-facing only**: Test what users see and do
2. **End-to-end flows**: Test complete user journeys
3. **Concise over comprehensive**: 20 thoughtful tests > 100 granular tests
4. **Actionable**: Each item should be clear enough for QA to execute
5. **Observable**: Focus on what can be seen/experienced in the UI
6. **PR-native**: QA checklists live as PR comments for immediate visibility
7. **Smart updates**: Detect when PRs have changed and update accordingly
8. **Preserve manual edits**: When updating, err on the side of NOT removing items
