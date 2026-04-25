# Codebase Research Guide

This guide provides comprehensive instructions for conducting codebase research using parallel sub-agents and synthesizing findings into detailed documentation.

## CRITICAL: You MUST Produce a Research Document

**READ THIS FIRST**: Every research session using this skill **MUST** produce a complete research document in `docs/context/research/`. This is **MANDATORY** and **NON-NEGOTIABLE**.

**DO NOT**:
- Skip creating the document
- Provide only verbal responses
- Create incomplete documentation
- Use placeholder values in the document

**YOU MUST**:
- Complete ALL 9 steps in this guide
- Create a fully structured research document
- Include all metadata (date, commit, researcher, etc.)
- Follow the exact template provided in Step 6

## Initial Setup

When this command is invoked, respond with:

```
I'm ready to research the codebase. Please provide your research question or area of interest, and I'll analyze it thoroughly by exploring relevant components and connections.

Note: I'll create a comprehensive research document with my findings for future reference.
```

Then wait for the user's research query.

## Steps to Follow After Receiving the Research Query

### Step 1: Read Any Directly Mentioned Files First

- If the user mentions specific files (tickets, docs, JSON), read them FULLY first
- **IMPORTANT**: Use the Read tool WITHOUT limit/offset parameters to read entire files
- **CRITICAL**: Read these files yourself in the main context before spawning any sub-tasks
- This ensures you have full context before decomposing the research

### Step 2: Analyze and Decompose the Research Question

- Break down the user's query into composable research areas
- Identify specific components, patterns, or concepts to investigate
- Consider which directories, files, or architectural patterns are relevant

### Step 3: Spawn Parallel Sub-Agent Tasks for Comprehensive Research

Create multiple agents to research different aspects concurrently.

The key is to use these agents intelligently:
- Start with locator agents to find what exists
- Then use analyzer agents on the most promising findings
- Run multiple agents in parallel when they're searching for different things
- Each agent knows its job - just tell it what you're looking for

### Step 4: Wait for All Sub-Agents to Complete and Synthesize Findings

- **IMPORTANT**: Wait for ALL sub-agent tasks to complete before proceeding
- Compile all sub-agent results from the codebase
- Connect findings across different components
- Include specific file paths and line numbers for reference
- Highlight patterns, connections, and architectural decisions
- Answer the user's specific questions with concrete evidence
- **Identify flow-based logic**: If the research reveals sequential logic flow, prepare to include:
  - A detailed logic flow breakdown
  - Any missing or unclear steps in the flow (flag these explicitly)
  - A mermaid diagram visualizing the flow

### Step 5: Gather Metadata for the Research Document

Generate all relevant metadata:

**Filename**: `docs/context/research/YYYY-MM-DD-description.md`
- Format: `YYYY-MM-DD-description.md` where:
  - YYYY-MM-DD is today's date
  - description is a brief kebab-case description of the research topic

### Step 6: Generate Research Document (MANDATORY - DO NOT SKIP)

**THIS STEP IS CRITICAL AND MANDATORY**. You MUST create the complete research document.

Use the metadata gathered in step 5. Structure the document:

```markdown
## AI Context Summary

**Purpose**: [One-sentence description of what this research covers]
**Use When**: [When to reference this document]
**Key Components**: [Comma-separated list of main components/modules studied]
**Critical Dependencies**: [What the researched system depends on]
**Common Patterns**: [Architectural or code patterns identified]
**Related Files**: [Related documentation and research files]

---
date: [Current date and time with timezone in ISO format]
researcher: [Researcher name]
git_commit: [Current commit hash]
branch: [Current branch name]
topic: "[User's Question/Topic]"
tags: [research, codebase, relevant-component-names]
status: complete
last_updated: [Current date in YYYY-MM-DD format]
last_updated_by: [Researcher name]
---

# Research: [User's Question/Topic]

**Date**: [Current date and time]
**Researcher**: [Researcher name]
**Git Commit**: [Current commit hash]
**Branch**: [Current branch name]

## Research Question

[Original user query]

## Summary

[High-level findings answering the user's question]

## Detailed Findings

### [Component/Area 1]

- Finding with reference ([file.ext:line](link))
- Connection to other components
- Implementation details

### [Component/Area 2]

...

## Logic Flow Breakdown

[Include this section when explaining how specific logic works]

## Flow Diagram

[Include this section ONLY if the research reveals sequential logic flow]

```mermaid
graph TD
    A[Function Name<br/>file.ts:123] -->|Trigger Type| B[Next Function<br/>other-file.ts:456]
```

## Code References

- `path/to/file.ts:123` - Description of what's there

## Architecture Insights

[Patterns, conventions, and design decisions discovered]

## Open Questions

[Any areas that need further investigation]
```

### Step 7: Add GitHub Permalinks (If Applicable)

- If on a pushed branch, generate GitHub permalinks for code references
- Replace local file references with permalinks in the document

### Step 8: Present Findings to User

**BEFORE presenting to the user, verify that you have completed Step 6.**

- Present a concise summary of findings to the user
- Include the path to the research document you created
- Ask if they have follow-up questions or need clarification

### Step 9: Handle Follow-Up Questions

- If the user has follow-up questions, append to the same research document
- Update the frontmatter fields `last_updated` and `last_updated_by`
- Add a new section: `## Follow-up Research [timestamp]`
- Spawn new sub-agents as needed for additional investigation

## Important Notes

### Document Creation is MANDATORY

- NEVER skip Step 6 (Generate Research Document)
- NEVER provide only verbal responses without creating the document
- ALWAYS create a complete, properly formatted document in `docs/context/research/`

### General Guidelines

- Always use parallel agents to maximize efficiency
- Focus on finding concrete file paths and line numbers
- Research documents should be self-contained with all necessary context
- Follow the numbered steps exactly
- ALWAYS create the document BEFORE presenting findings to the user
