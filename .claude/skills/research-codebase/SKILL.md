---
name: research-codebase
description: >
  Conduct comprehensive codebase research by spawning parallel sub-agents and synthesizing findings.
  Use when: (1) Answering architectural questions, (2) Understanding component interactions, (3) Tracing logic flows,
  (4) Investigating patterns and conventions, (5) Preparing for feature implementation, (6) Debugging complex issues,
  (7) Creating research documentation. Creates detailed research documents with code references, flow diagrams,
  architecture insights, and temporal context for future reference.
---

# Research Codebase

This skill conducts comprehensive research across the codebase by spawning parallel sub-agents to investigate different aspects and synthesizing their findings into detailed documentation.

## CRITICAL: Documentation is MANDATORY

**YOU MUST ALWAYS produce a comprehensive research document** following the structure outlined in the guide below. This is **NON-NEGOTIABLE**.

**DO NOT**:
- Simply respond to the user verbally without creating the document
- Skip document creation because the research "seems simple"
- Assume the user doesn't want documentation
- Create incomplete or placeholder documentation

**WHY THIS IS CRITICAL**:
- Research findings are lost without documentation
- Future work requires reference to past investigations
- Team members need access to architectural insights
- Temporal context (commit, date, researcher) is essential for understanding when findings were valid

**EVERY research session MUST produce a complete document** in `docs/context/research/` following the full template.

## How to Use

Read the complete step-by-step guide in **[references/codebase-research-guide.md](references/codebase-research-guide.md)** which contains:

- Initial setup and user interaction patterns
- 9 detailed steps for conducting research
- Parallel sub-agent spawning strategies
- **MANDATORY research document structure and templates**
- Metadata gathering for documentation freshness
- Flow diagram creation guidelines
- GitHub permalink integration
- Follow-up question handling

**Start by reading that reference file**, then follow the steps outlined there to create comprehensive codebase research documentation.
