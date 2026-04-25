# Research Docs

You are tasked with conducting comprehensive research on external documentation (tools, frameworks, libraries, APIs, platforms) to answer user questions by fetching relevant documentation and synthesizing findings.

## CRITICAL: Documentation Persistence is MANDATORY

**YOU MUST ALWAYS persist research findings as a markdown document in `docs/context/research/`.** This is NOT optional.

## Initial Setup:

**Check the conversation context first:**
- If the user has already mentioned the tool/framework to research AND their research question, proceed directly to step 1
- If either is unclear, ask for clarification:
  ```
  I'm ready to research documentation. Please provide:
  1. The tool/framework/library you want to research
  2. Your specific research question or area of interest

  I'll analyze the official documentation and provide comprehensive findings.
  ```
  Then wait for the user's response before proceeding.

## Steps to follow after receiving the research query:

1. **Clarify the documentation source:**
   - Identify the tool/framework/library being researched
   - Determine the official documentation URL (ask user if unclear)

2. **Analyze and decompose the research question:**
   - Break down the user's query into specific documentation areas to investigate
   - Identify specific features, APIs, or concepts to investigate
   - Consider what examples or patterns the user is seeking

3. **Spawn parallel sub-agent tasks for comprehensive documentation research:**
   - Create multiple agents to research different aspects concurrently
   - Each agent will use WebFetch to retrieve documentation pages
   - Focus areas: Getting Started guides, API references, Configuration, Best practices, Examples, Troubleshooting

4. **Wait for all sub-agents to complete and synthesize findings:**
   - IMPORTANT: Wait for ALL sub-agent tasks to complete before proceeding
   - Compile all documentation findings
   - Extract key information relevant to the user's question
   - Note version-specific information if applicable

5. **Gather metadata for the research document:**
   - Filename: `docs/context/research/YYYY-MM-DD-[tool-name]-[description].md`

6. **Generate research document (MANDATORY):**
   - Structure the document:

   ```markdown
   ## AI Context Summary

   **Purpose**: [One-sentence description]
   **Use When**: [When to reference this document]
   **Key Components**: [Components/features studied]
   **Critical Dependencies**: [Dependencies]
   **Common Patterns**: [Patterns identified]
   **Related Files**: [Related docs and research]

   ---
   date: [ISO format]
   researcher: [Researcher name]
   git_commit: [Current commit hash]
   branch: [Current branch name]
   topic: "[Tool/Framework]: [Question/Topic]"
   tool: [Tool/framework name]
   documentation_version: [Version if available]
   tags: [research, docs, tool-name, relevant-topics]
   status: complete
   ---

   # Research: [Tool/Framework] - [Question/Topic]

   ## Research Question
   [Original user query]

   ## Summary
   [High-level findings]

   ## Documentation Findings

   ### [Topic Area 1]
   - Key information from docs
   - Configuration options
   - Usage examples

   ## Configuration Examples
   ```yaml
   # Example configuration
   ```

   ## Code Examples
   ```
   # Example code from documentation
   ```

   ## Best Practices
   [Recommendations from documentation]

   ## Common Pitfalls
   [Known issues or gotchas]

   ## Documentation References
   - [Official docs link 1] - Description
   - [Official docs link 2] - Description

   ## Implementation Recommendations
   [How to apply these findings to the project]

   ## Open Questions
   [Areas needing further investigation]
   ```

7. **Present findings:**
   - Present a concise summary to the user
   - Include key documentation links
   - Ask if they have follow-up questions

8. **Handle follow-up questions:**
   - Append to the same research document
   - Update frontmatter
   - Fetch additional documentation as needed

## Important notes:
- Always use parallel agents for efficiency
- Focus on official documentation as the primary source of truth
- Include version information when relevant
- Extract concrete examples and configuration snippets
- NEVER complete research without creating the document
