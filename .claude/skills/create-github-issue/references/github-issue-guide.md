# Create GitHub Issue Guide

You are tasked with creating a GitHub issue using the `gh` CLI tool. The issue should be concise and focused, with the core information in the issue body and detailed context provided through references to supporting documents.

## Initial Setup

When this command is invoked:

1. **Check if required information was provided:**
   - Basic description of the issue
   - Links to supporting documentation or PRs (optional but recommended)

2. **If required information is missing**, respond with:
```
I'm ready to create a GitHub issue. Please provide:

1. **Basic Description**: What is the issue? What needs to be fixed or implemented?
2. **Supporting Documentation** (optional but recommended):
   - Links to related PRs
   - Links to investigation reports
   - Any other references
```

Then wait for the user's input.

3. **After gathering information, fetch and suggest appropriate labels:**

```bash
gh label list --json name,description --limit 100
```

Then analyze the issue description against available labels and suggest 3-5 relevant ones.

## Issue Creation Process

### Step 1: Analyze the Issue

1. **Extract key information:**
   - Core problem or requirement
   - Related components or systems
   - User or business impact

2. **Identify supporting resources:**
   - Investigation reports
   - Related PRs
   - Context documentation

### Step 2: Draft the Issue

**Issue Title Format:**
- Clear, concise summary
- Use action-oriented language when possible
- Keep under 80 characters

**Issue Body Structure:**

```markdown
## Problem

[Concise 2-4 sentence description of the issue. Focus on WHAT is happening and WHY it matters.]

## Core Issue

[Explain what the core problem is and any understood mechanics or underlying reasons.]

## Impact

[Brief statement of user or business impact]

## Affected Components

- **Component**: [affected component or module]

## Supporting Documentation

[List all references with clickable links]
- Investigation Report: [link]
- Related PR: [link]
```

### Step 3: Create the Issue

Use the `gh` CLI:

```bash
gh issue create --title "Issue Title" --body "$(cat <<'EOF'
## Problem

[Description]

## Core Issue

[Technical explanation]

## Impact

[Impact statement]

## Affected Components

- **Component**: [which components]

## Supporting Documentation

- [links]

EOF
)"
```

**Important:**
- Use HEREDOC format for the body
- Always include the issue URL in your response
- Assign labels if appropriate (use `--label` flag)

### Step 4: Confirm Creation

Provide the user with:
- GitHub issue number and URL
- A summary of what was created
- Any additional actions they might want to take

## Guidelines

### What to Include in Issue Body

**DO include:**
- Clear, concise problem statement
- Technical explanation of the underlying issue
- User or business impact
- Links to supporting documentation
- Affected components

**DO NOT include:**
- Lengthy investigation details (link instead)
- Large code blocks (link to PRs or files)
- Implementation details (unless essential)

### Writing Style

- **Be concise**: 3-5 sentences for the problem description
- **Be specific**: Include component names, error types, affected flows
- **Be actionable**: Make it clear what needs to be done
- **Focus on "what" and "why"**: What is broken? Why does it matter?

### Example Issue

```
Title: Fix webhook signature verification for payment processing

## Problem

Webhook events for payments are failing signature verification, causing payment confirmations to be missed. This affects transactions and prevents automatic order status updates.

## Core Issue

The webhook signature validation is using an outdated signing key. The key needs to be rotated after the provider dashboard update.

## Impact

- Payment confirmations delayed
- Users don't see payment status updates
- Manual intervention required for order completion

## Affected Components

- **Module**: payments (webhook handler)
- **Service**: API (payment webhooks)

## Supporting Documentation

- Provider Webhook Docs: [link]
- Related PR: #45
```

## Error Handling

If issue creation fails:
- Check repository permissions
- Verify `gh` CLI is authenticated (`gh auth status`)
- Report the error to the user with suggested fixes
