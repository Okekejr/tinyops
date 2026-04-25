---
name: loop
description: "Enable autonomous task completion through self-reinforcing loops. Use when the user wants Claude to work independently until a task is fully complete, continuously iterating based on success criteria. Common scenarios: fixing CI issues on PRs, completing scripts until they run successfully, working on websites until they meet requirements, or any task that requires repeated attempts and verification until success. Triggers include phrases like 'keep going until done,' 'fix until it passes,' 'work on this autonomously,' or explicit requests to enter a loop."
---

# Loop

This skill enables autonomous task completion by entering a self-reinforcing loop that continues iterating until success criteria are met. Use when tasks require repeated attempts, verification, and persistence until fully complete.

## How to Use

Read the complete step-by-step guide in **[references/loop-guide.md](references/loop-guide.md)** which contains:

- What is a self-reinforcing loop and how it works
- Common use cases (fixing CI, completing scripts, website development)
- Three-step workflow:
  1. Determine task and success criteria
  2. Enter the self-reinforcing loop
  3. Apply critical considerations (persistence, verification, communication)
- Example loop session with real interaction patterns
- Key principles (autonomy, persistence, verification, transparency, completion)

**Start by reading that reference file**, then apply the workflow to work autonomously until the task is complete.
