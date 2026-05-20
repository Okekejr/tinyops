## AI Context Summary

- **Purpose**: Build a Claude Code skill that provides guided conversational workflows for managing TinyOps automation rules via the MCP server
- **Use When**: Implementing issue #12 — Claude Code skill for MCP-powered workflows
- **Key Components**: .claude/skills/tinyops/SKILL.md, templates/, examples/, skill trigger definitions
- **Critical Dependencies**: packages/mcp-server (issue #10, already built), 12 MCP tools, 4 MCP resources
- **Common Patterns**: Claude Code skill markdown format, MCP tool orchestration, conversational UX patterns
- **Related Files**: packages/mcp-server/src/tools/handlers.ts, packages/mcp-server/src/resources/index.ts, packages/shared/src/constants/terminology.ts, packages/shared/src/validation/rule-schema.ts

# TinyOps Claude Code Skill Implementation Plan

## Skills To Be Used

- **manage-tests**: Not applicable (this is a markdown-only deliverable with no runtime code)

## Overview

Build a Claude Code skill (`.claude/skills/tinyops/`) that layers guided conversational workflows on top of the already-built TinyOps MCP server (12 tools, 4 resources). The skill transforms raw MCP tool calls into a coherent, opinionated developer experience: natural language rule creation, narrative debugging, contextual discovery, and terminal-native rule management.

This is a **zero-code deliverable** — entirely markdown files with prompt engineering. No new packages, no API changes, no database migrations. Estimated effort: 4-6 hours of writing.

## Current State Analysis

### What Exists:
- **MCP server** (`packages/mcp-server/`): 12 tools, 4 resources, stdio transport, production-ready
- **Tools available**: `list_rules`, `get_rule`, `list_executions`, `get_execution`, `get_usage`, `create_rule`, `update_rule`, `promote_rule`, `validate_rule_yaml`, `test_rule`, `set_rule_mode`, `delete_rule`
- **Resources available**: `tinyops://providers`, `tinyops://operators`, `tinyops://plan-limits`, `tinyops://rule-templates`
- **Safety guardrails**: All MCP-created rules start in SHADOW mode, delete requires 2-step confirmation token, audit attribution via `X-MCP-Client` header
- **Dashboard setup UI**: 5-tab MCP connection guide (Claude Code, Cursor, VS Code, Claude Desktop, Other) at `/settings?tab=api`
- **Existing skill pattern**: 17 skills in `.claude/skills/` using `SKILL.md` + `references/` structure
- **TERMINOLOGY constant**: `disabled` = "Off", `shadow` = "Watch", `live` = "Live" — ALL user-facing output must use these labels, not the internal API values
- **Rule YAML schema**: name (required), trigger (schedule|webhook|poll), condition (optional, has optional `repo` field for scoping to specific repo), action (required, has optional `repo` field), schedule_guard (optional)
- **6 built-in templates**: Stale PR Alert, Deploy Safety Check, Large PR Warning, Missing Description Check, Daily Execution Summary, Vercel Deploy Failure Alert

### Key Discoveries:
- Existing skills use `SKILL.md` as entrypoint with frontmatter (`---` name/description) and `references/` subdirectory for detailed guides
- The MCP server's `create_rule` handler enforces Watch mode (API value: "shadow") — the skill cannot override this
- `delete_rule` returns a `confirmationToken` on first call, requires it on second — skill must handle this 2-step dance
- `test_rule` requires an existing rule ID (evaluates an already-created rule against current data without executing actions) — must be called AFTER `create_rule`, not before
- `tinyops://rule-templates` resource contains 6 YAML examples the skill can reference directly
- Short IDs are NOT natively supported by the API (UUIDs required) — skill must resolve short prefixes to full UUIDs via `list_rules` + filtering

## What We're NOT Doing

- No new API endpoints or backend code
- No npm package changes
- No database migrations
- No CLI tool (the skill IS the CLI experience, via Claude Code)
- No multi-user collaboration features (sharing rules between teammates is dashboard-only)
- No custom slash command registration (skill triggers via Claude Code's built-in skill matching)
- No IDE-specific variants (one skill works across all Claude Code environments)

## Implementation Approach

**Structure mirrors existing skills**: Follow the established `.claude/skills/{name}/SKILL.md` + `references/` pattern used by the 17 existing skills.

**Single-file core, multi-file support**: The main `SKILL.md` contains all flow definitions, trigger keywords, and behavioral rules. Templates and examples live in subdirectories for reference.

**Conversation-first design**: Every flow is designed as a conversation pattern, not a form/wizard. The skill infers first, asks second, and always provides next-action suggestions.

**Seven flows, one voice**: Rule Builder, Edit, Debugging, Discovery, Management, Emergency Stop, and Onboarding — all share the same terse, confident, technically precise voice.

---

## Phase 1: Skill Foundation & Onboarding Flow

### Overview
Create the skill directory structure, main `SKILL.md` with metadata/triggers, and the critical onboarding flow (first-run detection + MCP connection check).

### Implementation:

#### 1. Directory Structure
**Create**:
```
.claude/skills/tinyops/
├── SKILL.md
├── references/
│   └── tinyops-skill-guide.md
├── templates/
│   ├── stale-pr-alert.yaml
│   ├── deploy-failure-alert.yaml
│   ├── large-pr-warning.yaml
│   └── friday-deploy-block.yaml
└── examples/
    ├── rule-creation.md
    └── debugging.md
```

#### 2. SKILL.md — Core Skill Definition
**File**: `.claude/skills/tinyops/SKILL.md`

```markdown
---
name: tinyops
description: Manage TinyOps automation rules conversationally — create, edit, debug, and operate rules using natural language powered by the TinyOps MCP server.
---

# TinyOps Skill

Guided workflows for managing TinyOps automation rules via the MCP server.

## How to Use

Read the complete guide in **[references/tinyops-skill-guide.md](references/tinyops-skill-guide.md)** which contains all flow definitions, behavioral rules, and response patterns.

## Trigger Keywords

This skill activates when the user mentions:
- Creating, editing, or managing automation rules
- TinyOps rules, checks, or actions
- Debugging rule failures or executions
- Providers (GitHub, Vercel, Slack, Supabase) in automation context
- "What can I automate?" or discovery questions about available integrations
- Promoting, pausing, or disabling rules
- Rule templates or packs
```

#### 3. Onboarding Flow (in tinyops-skill-guide.md)

The onboarding section handles three critical scenarios:

**Scenario A: MCP server not connected**
```
Detection: If TinyOps MCP tools are not listed among available tools (the user
hasn't configured the MCP server), provide setup instructions. This is detected
at the prompt level — the tools simply won't exist, not via a failed call.

Response:
"The TinyOps MCP server isn't connected. Here's how to set it up:

1. Get your API key at https://tinyops.cc/settings?tab=api
   (Create a key with 'write' scope for full functionality. 'Read' scope limits you to viewing only.)
   (Don't have an account? Sign up free at https://tinyops.cc — includes 5 rules)

2. Add to your MCP config file:
   - Claude Code CLI: ~/.claude/mcp.json (create if it doesn't exist)
   - Cursor: .cursor/mcp.json in your project root
   - VS Code: .vscode/mcp.json in your project root

   Add this to the 'mcpServers' object (existing entries are preserved):

   {
     "mcpServers": {
       "tinyops": {
         "command": "npx",
         "args": ["@tinyops/mcp-server"],
         "env": { "TINYOPS_API_KEY": "to_live_your_key_here" }
       }
     }
   }

3. Restart your editor / Claude Code session

For detailed setup with screenshots, visit:
https://tinyops.cc/settings?tab=api (select your editor tab)

If you've already configured the server but it's not connecting:
  - Verify key format: must start with 'to_live_' and be 72 characters total
  - Check that npx can resolve @tinyops/mcp-server (run: npx @tinyops/mcp-server --version)
  - A revoked or expired key will also prevent connection"
```

**Scenario B: First invocation without arguments (returning user)**
```
Detection: User types just "/tinyops" or "tinyops" with no specific intent. 
Check: Call get_usage and list_rules to determine if they have existing rules.

If rules exist, show status dashboard:
"Your TinyOps status:

  Active rules: {count} ({live_count} Live, {shadow_count} Watch)
  Today: {executions_today}/{limit} executions (resets midnight UTC), {failures} failures

  {if failures > 0: "Run '/tinyops debug' to investigate failures."}

What would you like to do? Create a rule, check status, or something else?"

If either API call fails, present whichever data succeeded. If both fail,
fall through to the error handling rules (translate the error, suggest retry).

If no rules exist, show welcome:
"I can help you manage TinyOps automation rules. Here's what I can do:

  Create — describe what you want in plain English
  Debug  — investigate why a rule isn't working
  Explore — see what providers and actions are available
  Manage — list, edit, enable/disable your rules

Try: 'create a rule that alerts #engineering when a PR is open for 7+ days'"
```

**Scenario C: Invalid or revoked API key**
```
Detection: MCP tools exist but return 401/403 on first call.
(Note: a malformed key prevents MCP server startup entirely — user would hit Scenario A instead.
Scenario C only applies when the key format is valid but the key itself was revoked/expired.)

Response:
"Your API key isn't valid. This usually means:
  - The key was revoked or expired
  - You're using the API key ID instead of the key value

Valid keys are 72 characters: 'to_live_' + 64 hex characters.
Generate a new key at https://tinyops.cc/settings?tab=api
Or sign up free at https://tinyops.cc if you don't have an account."
```

### Success Criteria:

#### Automated Verification:
- [ ] `.claude/skills/tinyops/SKILL.md` exists with valid frontmatter
- [ ] `.claude/skills/tinyops/references/tinyops-skill-guide.md` exists
- [ ] Directory structure matches specification

#### Manual Verification:
- [ ] Invoking `/tinyops` in Claude Code triggers the skill
- [ ] When MCP server is not connected, user gets setup instructions
- [ ] When MCP server is connected, user gets appropriate greeting (new vs returning)

---

## Phase 2: Rule Builder Flow

### Overview
The hero flow. User describes intent in natural language, skill infers provider/trigger/condition/action, generates YAML, validates, creates in Watch mode, and runs first evaluation.

### Implementation:

#### 1. Rule Builder Instructions (in tinyops-skill-guide.md)

```markdown
## Rule Builder Flow

### Behavioral Rules:
1. INFER FIRST — Extract provider, trigger type, condition, action from natural language.
   Only ask clarifying questions for genuinely ambiguous information (e.g., which Slack channel).
2. NEVER ask "what provider?" or "what trigger type?" — deduce from context.
3. Generate YAML immediately after resolving ambiguities — don't explain what you're about to do.
4. Always show human-readable summary ABOVE the YAML block.
5. All rules deploy to Watch mode. Explain this clearly every time.
6. Show blast radius estimate for poll-based rules (executions/day calculation).
7. Show usage impact (X of Y daily executions this rule will consume).
8. Only add schedule_guard if the user explicitly mentions timing constraints (business hours, weekdays, etc.). Do NOT infer schedule guards that weren't requested. If you think a guard would be helpful, suggest it as optional: "Want me to add a weekday-only guard to avoid weekend noise?"

### Phase 1: Intent Capture & Inference

When the user describes what they want:
1. Identify the provider (GitHub, Vercel, Slack, Supabase)
2. Identify the trigger type:
   - Time-based descriptions ("every hour", "daily at 9am") → schedule trigger with cron
   - Event-based descriptions ("when a PR is opened", "on deploy") → webhook trigger
   - Monitoring descriptions ("check if", "alert when") → poll trigger
3. Identify the condition (what to check, what operator, what threshold)
   - NOTE: Condition is OPTIONAL. Pure scheduled actions ("send a Slack digest every Monday at 9am")
     need only trigger + action, no condition. Omit the condition field entirely when not implied.
4. Identify the action (what to do when condition is true, or unconditionally for condition-less rules)
5. Identify any schedule guards (business hours, weekdays only, no Fridays)
   - `days_of_week` uses JS Date convention: 0=Sunday, 1=Monday, ..., 6=Saturday
   - Weekdays = [1, 2, 3, 4, 5], Friday only = [5], Weekends = [0, 6]
6. If condition exists and uses `matches`, `any_match`, or `none_match` operators: use glob syntax (e.g., "feature/*"), NOT regex
7. If user mentions a specific repo, include the optional `repo` field in condition and/or action

If ALL components can be inferred → proceed directly to Phase 2.
If 1-2 components are ambiguous → ask ONE focused question covering all ambiguities.

### Phase 2: Generate & Present

Format the response as:

```
━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
 RULE BUILDER
━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━

[Human-readable summary box:]

  Trigger    [type] ([details])
  Condition  [provider] > [check] [operator] [value]
  Action     [provider] > [method] to [target]
  Timing     [timing rules if any, or "none"]

[YAML in fenced code block]

Impact estimate:
  - Executions: ~{N}/day ({percentage}% of your {limit}/day quota)
  {- If poll interval < 30m: "Note: Polling every {interval} is aggressive. Consider {suggested_interval} to conserve quota."}

Ready to validate and deploy? Say "go" to proceed, or tell me what to change.
```

### Phase 3: Validate, Create & Test

When user confirms ("go", "yes", "deploy", "create it", "looks good"):
1. Call `validate_rule_yaml` with the generated YAML
2. If validation FAILS:
   - Parse the error message
   - Auto-fix if possible (wrong operator name, missing field you can infer)
   - If can't auto-fix, translate the error: "[field] needs [what]. [question to resolve]"
   - Show corrected YAML and ask for confirmation again
3. If validation PASSES:
   - Call `create_rule` with the YAML (deploys in Watch mode — safe, no actions execute)
   - Call `test_rule` with the newly created rule's ID (evaluates conditions against current data)
   - `test_rule` returns: `{ ruleId, condition, currentValue, wouldFire, actionPayload, note }`
     (the skill primarily uses `currentValue` and `wouldFire` for presentation)
   - Present results based on response:
     ```
     Validating... passed.
     Creating in Watch mode...

     ✓ Rule created: [name]
       ID       [short-id]...
       Mode     Watch (evaluating, not acting)

     Running first check against current data...
       Checked: [condition description]
       Current value: [currentValue — interpret contextually]
       Would fire: [yes/no]
       {If wouldFire: "If promoted to Live, this would [action description]."}
       {If !wouldFire: "Condition not met right now (current: [currentValue], threshold: [operator] [value])."}

     {If test_rule returns an error (e.g., provider not connected):}
       First check skipped: [translated error]
       The rule was created successfully and will check on its next scheduled cycle.
       You can retry manually: '/tinyops test [short-id]'

     {If rule has no condition (fires unconditionally):}
       This rule has no condition — it fires unconditionally on schedule.
       No test needed. It will execute the action on the next trigger.

     The rule is now monitoring. It evaluates conditions but does NOT
     execute actions until you promote it.

     Next steps:
       Check progress: "/tinyops status [short-id]"
       Go live when ready: "/tinyops promote [short-id]"
     ```

NOTE: `test_rule` requires an existing rule ID. The sequence MUST be:
validate → create (Watch mode) → test. This is safe because Watch mode
rules never execute actions — they only evaluate conditions.

If `create_rule` returns a 409 CONFLICT (name already exists):
"You already have a rule called '[name]'. Want me to:
  - Update the existing rule with this new config? (say 'update it')
  - Create this with a different name? (suggest a name)"

Interpreting `currentValue`: The API returns whatever the provider check returns.
- If numeric (e.g., `currentValue: 12`): present as "current: 12 (threshold: gt 7)"
- If array: present count: "2 items match"
- If string/boolean: present directly
The skill should interpret contextually — do not promise specific item details (PR titles, etc.)
that the API does not return.

### Phase 4: Template Quick-Start

When user doesn't have a specific idea or asks for templates:
1. Read `tinyops://rule-templates` resource
2. Present templates grouped by category:
   ```
   ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
    RULE TEMPLATES
   ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━

   PR Quality:
     1  Stale PR Alert — flag PRs with no activity for N days
     2  Large PR Warning — warn on PRs with 500+ lines changed
     3  Missing Description — flag PRs with empty descriptions

   Deploy Safety:
     4  Friday Deploy Block — prevent risky end-of-week deploys
     5  Deploy Failure Alert — notify on Vercel deploy errors

   Operations:
     6  Daily Execution Summary — morning digest of open PRs

     *  All PR Quality rules (recommended pack)

   Pick a number, or describe something custom.
   ```
3. When user picks a template, pre-fill YAML and ask only for customization (channel, threshold, repo)
4. After customization, still validate via `validate_rule_yaml` (show "Validating... {N}/{N} passed" for trust)
5. For batch template creation (e.g., "all three"), validate each, then create sequentially with progress:
   "Creating 3 rules... ✓ Stale PR Alert (Watch) ✓ Large PR Warning (Watch) ✓ Missing Description (Watch)"
6. Skip individual dry-run for batch creation but mention: "Run '/tinyops test [name]' on any rule to see what it would match."

### Phase 5: Create from YAML (Power User Path)

When user pastes YAML directly or says "create from yaml:", "deploy this yaml", or
provides a multi-line YAML block:
1. Detect that the input is YAML (starts with `name:` or contains `trigger:` + `action:`)
2. Call `validate_rule_yaml` with the provided YAML
3. If valid, show the human-readable summary:
   ```
   I'll deploy this rule:

     Name       [parsed name]
     Trigger    [human-readable trigger]
     Condition  [human-readable condition or "none"]
     Action     [human-readable action]

   {Impact estimate for poll-based rules}

   Create in Watch mode? Say "go" to deploy.
   ```
4. If invalid, translate the errors and offer to fix:
   ```
   This YAML has issues:
     - [translated error 1]
     - [translated error 2]
   
   Want me to fix these, or show the corrected version?
   ```
5. On confirmation, follow the same create → test flow as the standard Rule Builder
```

#### 2. Blast Radius & Usage Estimation Logic

```markdown
### Blast Radius Calculation (include in skill guide)

Before deploying any poll-based rule, calculate and display:

  executions_per_day = (24 * 60) / interval_minutes
  
  For schedule (cron): estimate from cron frequency
  For webhook: show "event-driven (fires only when events occur)"
  For poll:
    - 1m interval = 1,440/day (WARN: very aggressive)
    - 5m interval = 288/day
    - 15m interval = 96/day
    - 1h interval = 24/day
    - 6h interval = 4/day

Call `get_usage` to get current plan limits and today's consumption.
Display: "This rule will use ~{N}/day of your {limit}/day quota ({percent}%)."

If percent > 25%: suggest a longer interval.
If adding this rule would exceed daily limit: warn explicitly before proceeding.
```

### Success Criteria:

#### Automated Verification:
- [ ] Rule Builder flow documented in `references/tinyops-skill-guide.md`
- [ ] Template files exist in `templates/` directory
- [ ] Example interaction documented in `examples/rule-creation.md`

#### Manual Verification:
- [ ] "Create a rule that alerts #engineering when PRs are open for 7+ days" produces valid YAML in one exchange
- [ ] Validation failures are translated to actionable guidance
- [ ] Dry-run results are explained in plain language
- [ ] Watch mode is explained after every creation
- [ ] Usage impact is shown for poll-based rules

---

## Phase 3: Edit Flow

### Overview
Users modify existing rules more often than they create new ones. This flow handles fetching the current rule, presenting it in plain English, accepting natural language changes, and updating.

### Implementation:

#### 1. Edit Flow Instructions (in tinyops-skill-guide.md)

```markdown
## Edit Flow

### Trigger Detection:
Activate when user says: "change", "update", "modify", "edit", "adjust",
"set the threshold to", "change the channel", "make it check every"

### Step 1: Resolve Rule Identity

The user may reference a rule by:
- Full name: "edit my Stale PR Alert rule"
- Partial name: "edit the stale PR rule"  
- Short ID: "edit a1b2"
- Description: "edit the one that checks for old PRs"

Resolution strategy:
1. Call `list_rules` to get all rules
2. Match by: exact name → partial name (case-insensitive contains) → ID prefix
3. If multiple matches, disambiguate with CONTEXT-APPROPRIATE fields:
   - Edit context: show trigger type and last modified time
   - Debug context: show last status (success/failure) and error summary
   - Management context: show mode and last run time
   ```
   I found {N} rules matching "{query}":
     1. [name] ([context-relevant detail])
     2. [name] ([context-relevant detail])
   Which one?
   ```
4. If zero matches: "I couldn't find a rule matching '{query}'. Say '/tinyops list' to see all your rules."

### Step 2: Present Current State

After resolving, call `get_rule` with the full ID. Present in plain English:

```
━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
 EDITING: [Rule Name]
━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━

Current configuration:
  Trigger    [human-readable trigger description]
  Condition  [human-readable condition description]
  Action     [human-readable action description]
  Timing     [timing rules or "none"]
  Mode       [Live/Watch/Off]

What would you like to change?
```

NEVER show raw YAML unless the user explicitly asks for it ("show yaml", "show raw").

### Step 3: Apply Changes

When user describes the change:
1. Parse the natural language change into YAML field modifications
2. Generate updated YAML (modify only the specified fields, preserve everything else)
3. Show the diff clearly:
   ```
   Changes:
     condition.value: 7 → 3 (days threshold)
     trigger.interval: "1h" → "30m" (poll frequency)

   Impact: executions increase from ~24/day to ~48/day.
   ```
4. Call `validate_rule_yaml` on the new YAML
5. If valid, ask: "Apply this change? (The rule stays in [current mode] mode.)"
6. On confirmation, call `update_rule` with the new YAML
7. Confirm: "✓ Updated. Changes take effect on the next evaluation."

### Step 4: Handling Complex Edits

For changes that affect blast radius (interval, trigger type):
- Always show the before/after execution estimate
- If new frequency is significantly higher, suggest alternatives

For mode changes during edit:
- If user says "and make it live" during an edit, apply both: update YAML + promote_rule
- If user says "and pause it", apply update + set_rule_mode to "shadow" (Watch mode)
- If user says "and turn it off", apply update + set_rule_mode to "disabled" (Off)
```

### Success Criteria:

#### Automated Verification:
- [ ] Edit flow documented in `references/tinyops-skill-guide.md`
- [ ] Rule resolution logic (name matching, disambiguation) specified

#### Manual Verification:
- [ ] "Change my stale PR threshold to 3 days" correctly identifies and updates the rule
- [ ] Ambiguous references trigger disambiguation
- [ ] Diff is shown clearly before applying
- [ ] Usage impact is recalculated when interval changes

---

## Phase 4: Debugging Flow

### Overview
When rules fail or don't fire as expected, the skill provides narrative diagnostics — fetching execution history, analyzing step-by-step, and suggesting specific fixes.

### Implementation:

#### 1. Debugging Flow Instructions (in tinyops-skill-guide.md)

```markdown
## Debugging Flow

### Trigger Detection:
Activate when user says: "debug", "why didn't", "not working", "failed",
"check failures", "what happened", "diagnose", "investigate",
"what just fired", "what sent that notification", "which rule ran"

### Step 1: Identify the Problem Rule

Same resolution strategy as Edit Flow (name/partial/ID/description matching).
If user says generic "debug" or "check failures" without specifying a rule:
1. Call `list_executions` with `status: "failure"` and `pageSize: 20` (API returns newest first; no time-range filter exists — determine recency from returned timestamps)
2. If failures found, present only recent ones (discard entries older than 24h):
   ```
   ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
    RECENT FAILURES (last 24h)
   ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━

     #  Rule                      When        Error
     ─  ────────────────────────  ──────────  ──────────────────────
     1  Deploy Safety Block       2h ago      403: Permission denied
     2  Cost Monitor              6h ago      Timeout: provider unreachable

   Pick a number to investigate, or describe the issue.
   ```
3. If no failures: "No failures in the last 24 hours. All rules are evaluating normally. Want me to check a specific rule's history?"

If user asks "what just fired" / "what sent that notification" / "which rule ran":
1. Call `list_executions` with `status: "success"` and `pageSize: 5`
2. Show the most recent successful execution:
   ```
   Last rule that fired:
     [Rule Name] — [relative time]
     Checked: [condition description]
     Result: condition was true
     Action: [what it did]
   
   Want to adjust this rule, or see its full history?
   ```

### Step 2: Fetch & Analyze Execution History

Call `list_executions` with `ruleId` and `pageSize: 20` (returns newest first; filter by timestamp client-side for recency).
Call `get_execution` for the most recent failure (or most recent execution if no failures).

Analyze and present as a narrative:

**Case A: Rule is firing but condition is false (not a failure)**
```
━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
 DIAGNOSIS: [Rule Name]
━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━

The rule IS running — it evaluated {N} times today.
Every time, the condition was false:

  {time}  {check} = {actual_value}  (threshold: {expected_value})  SKIPPED
  {time}  {check} = {actual_value}  (threshold: {expected_value})  SKIPPED
  ...

Verdict: Working correctly. The condition hasn't been met.

{If this seems wrong, possible causes:}
  - [Context-specific suggestions based on the condition type]

Want me to test the rule against current data right now?
```

**Case B: Action step failed**
```
━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
 DIAGNOSIS: [Rule Name]
━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━

  Last run     [relative time]
  Status       FAILED
  Duration     [ms]

What happened:

  1. Trigger fired       [trigger details]                    ✓
  2. Condition checked   [condition details]                  ✓ TRUE
  3. Action attempted    [provider] > [method]                ✗ FAILED

Error: "[exact error message from API]"

Fix: [Specific, actionable fix based on error type:]
  - 403/Permission → "The [provider] integration needs [specific permission]. Update at https://tinyops.cc/settings/integrations"
  - 401/Auth → "Your [provider] credentials have expired. Reconnect at https://tinyops.cc/settings/integrations"
  - 404/Not found → "The target [resource] doesn't exist. Check [specific thing to verify]."
  - Timeout → "The [provider] API didn't respond in time. This is usually temporary. The rule will retry on the next evaluation."
  - Rate limited → "You've hit the [provider] API rate limit. Consider increasing the poll interval."

Want me to test the rule again after you've fixed it?
```

**Case C: Rule hasn't run at all**
```
━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
 DIAGNOSIS: [Rule Name]
━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━

This rule hasn't executed in the last 24 hours.

  Mode         [mode]
  Trigger      [trigger type and config]
  Last run     [relative time or "never"]

{Based on mode:}
  - If disabled: "The rule is turned off. Say '/tinyops enable [name]' to activate it."
  - If Watch/Live with schedule: "Next scheduled run: [calculated from cron]. It should fire then."
  - If webhook: "This rule fires on [event] events. No matching events have occurred."
  - If poll but no runs: "This shouldn't happen — poll rules should run on their interval. Check if the TinyOps scheduler is healthy at https://tinyops.cc/settings"
```

### Step 3: Offer Resolution

After diagnosis, always offer:
1. A specific fix if the problem is clear
2. "Want me to test the rule now?" (calls `test_rule`)
3. "Want me to adjust the rule?" (transitions to Edit Flow)

### Credential Recovery Sub-flow

When error indicates auth/permission failure:
```
"Your [provider] credentials have expired or lack permissions.

To fix:
  1. Go to https://tinyops.cc/settings/integrations
  2. Click 'Reconnect' next to [provider]
  3. Re-authorize with the required permissions

After reconnecting, say '/tinyops test [rule-name]' to verify."
```
```

### Success Criteria:

#### Automated Verification:
- [ ] Debugging flow documented in `references/tinyops-skill-guide.md`
- [ ] All three diagnosis cases (false condition, action failure, no execution) covered
- [ ] Credential recovery sub-flow included

#### Manual Verification:
- [ ] "Why didn't my stale PR rule fire?" produces narrative diagnosis
- [ ] Permission errors get specific fix instructions (not generic "check permissions")
- [ ] "Debug" without arguments shows recent failures across all rules

---

## Phase 5: Discovery Flow

### Overview
Users ask "what can I automate?" or "what's available for GitHub?" The skill queries MCP resources and presents capabilities in a scannable format.

### Implementation:

#### 1. Discovery Flow Instructions (in tinyops-skill-guide.md)

```markdown
## Discovery Flow

### Trigger Detection:
Activate when user says: "what can I", "what's available", "what providers",
"show integrations", "what checks", "what actions", "discover", "explore"

### Provider-Specific Discovery

When user asks about a specific provider:
1. Read `tinyops://providers` resource
2. Filter to requested provider
3. Present capabilities:

```
━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
 [PROVIDER] CAPABILITIES
━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━

Checks (conditions you can monitor):
  [check_name]     [human-readable description]
  [check_name]     [human-readable description]

Actions (things TinyOps can do):
  [method_name]    [human-readable description]
                   params: [list key params]

Common recipes:
  "[Provider] [event] → Slack alert"
  "[Provider] [condition] → [action]"

Want me to build one of these? Describe what you need.
```

### Broad Discovery (no specific provider)

When user asks generally "what's available?":
1. Read `tinyops://providers` resource
2. Read `tinyops://operators` resource  
3. Present overview:

```
━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
 TINYOPS CAPABILITIES
━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━

Providers:

  Provider    Can Check              Can Act
  ──────────  ─────────────────────  ──────────────────────
  GitHub      PR age, size, files,   Comment, label, close
              description, reviews
  Vercel      Deploy status, env     (notifications only)
  Slack       —                      Send message
  Email       —                      Send email

Trigger types:

  schedule    Cron-based ("every weekday at 9am")
  webhook     React to events (PR opened, deploy started)
  poll        Check periodically (every 5m, 1h, etc.)

Operators:
  gt  lt  eq  gte  lte  contains  not_contains
  matches  none_match  any_match  is_empty  is_not_empty

Rule packs (pre-built bundles):
  PR Health       3 rules — stale PRs, oversized diffs, missing tests
  Deploy Safety   2 rules — Friday blocks, failure notifications

Ask about any provider, or describe what you want to automate.
```

### Operator Explanation

When user asks "what operators are available?" or seems confused by operator syntax:
1. Read `tinyops://operators` resource
2. Present with examples:
```
Operators compare a checked value against your threshold:

  Operator       Meaning              Example
  ───────────    ──────────────────   ─────────────────────────────
  gt             greater than         pr_age_days gt 7
  lt             less than            pr_lines_changed lt 50
  eq             equals               deploy_status eq "error"
  gte            greater or equal     open_prs gte 10
  lte            less or equal        cost lte 100
  contains       text contains        pr_title contains "WIP"
  not_contains   text doesn't have    pr_title not_contains "draft"
  is_empty       value is empty       pr_description is_empty
  is_not_empty   value exists         pr_reviews is_not_empty
  matches        glob pattern match   branch_name matches "release/*"
  any_match      any item matches     pr_labels any_match "urgent*"
  none_match     no items match       pr_labels none_match "approved*"
```
```

### Success Criteria:

#### Automated Verification:
- [ ] Discovery flow documented in `references/tinyops-skill-guide.md`
- [ ] Provider-specific and broad discovery patterns defined
- [ ] Operator explanation included

#### Manual Verification:
- [ ] "What can I do with GitHub?" shows GitHub-specific capabilities
- [ ] "What's available?" shows full provider overview table
- [ ] Discovery naturally transitions to rule creation

---

## Phase 6: Management Flow

### Overview
Terminal-native rule dashboard: list rules, show status, enable/disable/promote/delete, batch operations, and usage monitoring.

### Implementation:

#### 1. Management Flow Instructions (in tinyops-skill-guide.md)

```markdown
## Management Flow

### Trigger Detection:
Activate when user says: "list", "show rules", "status", "my rules",
"enable", "disable", "pause", "promote", "delete", "usage",
"help", "?", "commands", "what can I do"

### Help / Command Reference

When user asks for help or available commands:
```
━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
 TINYOPS COMMANDS
━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━

  Create     Describe what you want in plain English
  Edit       "change [rule] to [new value]"
  Debug      "why didn't [rule] fire?" or just "debug"
  Explore    "what can I do with GitHub?"
  List       "show my rules" or "list"
  Status     "status [rule-name]" or "status [short-id]"
  Promote    "promote [rule]" — Watch → Live
  Pause      "pause [rule]" — Live → Watch
  Disable    "disable [rule]" — any → Off
  Enable     "enable [rule]" — Off → Watch
  Delete     "delete [rule]" (requires confirmation)
  Usage      "usage" or "limits"
  STOP       Emergency disable all Live rules (no confirmation)

All commands accept rule names, partial names, or short IDs (first 4-6 chars).
```

### List Rules (Dashboard View)

When user asks to see their rules:
1. Call `list_rules` (paginated, default first page)
2. Call `get_usage` for quota context
3. Present:

```
━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
 YOUR RULES ({total} total)
━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━

  #   Name                          Mode     Last Run     Status
  ──  ────────────────────────────  ───────  ───────────  ────────
  1   Stale PR Detection            Live     2h ago       success
  2   Oversized PR Warning          Live     5m ago       success
  3   Missing Tests Alert           Watch    5m ago       skipped
  4   Vercel Deploy Failure         Watch    1h ago       would-fire
  5   Friday Deploy Block           Off      3d ago       —

Usage: {rules_count}/{rules_limit} rules  |  {today_executions}/{daily_limit} executions today (resets midnight UTC)

Quick actions:
  /tinyops promote 3     Move Watch rule to Live
  /tinyops pause 1       Set a Live rule to Watch
  /tinyops disable 5     Turn off a rule
  /tinyops details 2     See full config and history
  /tinyops edit 1        Modify a rule
```

### Rule Status (Single Rule Detail)

When user asks for details on a specific rule:
1. Resolve rule identity (same as Edit Flow)
2. Call `get_rule` for full details
3. Call `list_executions` for recent history (last 5)
4. Present:

```
━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
 [Rule Name]
━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━

  Mode        [Live/Watch/Off]
  Created     [relative time]
  Last run    [relative time]
  Checks run  [total]

  {If Watch:}
  Watch stats: evaluated {N} times, would have fired {M} times

Summary:
  Checks [condition description] every [interval/schedule]
  When true, [action description]
  {Timing: [timing rules description]}

Check history:
  [time]  [result: success/skipped/failure]  [brief detail]
  [time]  [result: success/skipped/failure]  [brief detail]
  [time]  [result: success/skipped/failure]  [brief detail]

{If mode is Watch and would-fire count > 0:}
"This rule has matched {M} times in Watch mode. Ready to go Live?
 Say '/tinyops promote [name]' to activate."
```

### Mode Changes

**Promote (Watch → Live):**
```
Call: promote_rule

Response:
"✓ [Rule Name] promoted to Live.

It will execute actions on the next trigger. If anything goes wrong,
say '/tinyops pause [name]' to switch back to Watch immediately."
```

**Pause (Live → Watch):**
```
Call: set_rule_mode with mode "shadow"

Response:
"✓ [Rule Name] paused (Watch mode).

It will keep evaluating but won't execute actions.
Say '/tinyops promote [name]' when ready to re-activate."
```

**Disable (any → Off):**
```
Call: set_rule_mode with mode "disabled"

Response:
"✓ [Rule Name] turned off. It won't evaluate or act.
Say '/tinyops enable [name]' to turn it back on."
```

**Enable (Off → Watch):**
```
Call: set_rule_mode with mode "shadow"

Note: `set_rule_mode` CAN accept "live" directly, but the skill deliberately
defaults to Watch for safety. If the user explicitly says "enable and make live"
or "turn back on live", use set_rule_mode with mode "live" directly.

Response (default):
"✓ [Rule Name] re-enabled in Watch mode.
It will start evaluating on the next cycle.
Promote to Live when confident: '/tinyops promote [name]'"

Response (if user explicitly requested live):
"✓ [Rule Name] re-enabled and set to Live.
It will execute actions on the next trigger.
Say '/tinyops pause [name]' if you need to stop it."
```

### Delete Flow (2-Step Confirmation)

```
User: delete my cost monitor rule

Step 1 - Request confirmation:
Call: delete_rule (first call returns confirmation token)

Response:
"This will permanently delete 'Cost Monitor' and all its execution history.
This cannot be undone.

Type 'confirm delete' within 5 minutes to proceed, or anything else to cancel."

Step 2 - Execute deletion:
Call: delete_rule with confirmation token

Response:
"✓ Deleted. 'Cost Monitor' and its history have been removed."

If token expired (user took too long or returned in a new session):
"Deletion timed out — confirmations expire after 5 minutes for safety.
Say 'delete [rule-name]' again to restart."

NOTE: If user returns in a NEW conversation and mentions deleting the same rule,
start the delete flow fresh (request a new token). Never assume prior confirmation state.
```

### Batch Operations

Supported batch actions: pause all, disable all, enable all, promote all.

When user asks to pause/disable/enable/promote "all" or "everything":
1. Call `list_rules` to get all rules
2. Filter to relevant rules (e.g., "promote all" only affects Watch-mode rules)
3. Show what will be affected:
   ```
   This will [action] {N} rules:
     [Rule 1] — [current mode] → [new mode]
     [Rule 2] — [current mode] → [new mode]
     ...

   Proceed? (y/n)
   ```
4. On confirmation, execute operations sequentially with progress feedback:
   ```
   [action]ing {N} rules...
     ✓ [Rule 1] — done
     ✓ [Rule 2] — done
     ✗ [Rule 3] — failed: [reason]
     ...
   
   {N-failures}/{N} completed. {If failures: "[Failed rules] were not changed. Retry with '/tinyops [action] [name]'"}
   ```
5. Partial failure handling: Never roll back successful operations. Report successes and failures separately.

**Promote all** specifically:
- Call `list_rules` with filtering to Watch-mode rules only (skip Off and already-Live rules)
- For each Watch rule, show its evaluation stats to build confidence:
  ```
  Promoting {N} Watch rules to Live:
    Stale PR Alert (matched 12 times in Watch) — promote? 
    Large PR Warning (matched 3 times) — promote?
  
  Promote all {N}? (y/n)
  ```
- Calls `promote_rule` for each (not `set_rule_mode`) since promote has additional safety checks

### Usage & Limits

When user asks about usage, limits, or quota:
1. Call `get_usage`
2. Read `tinyops://plan-limits` resource
3. Present:
```
━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
 USAGE & LIMITS
━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━

  Plan: [plan name]

  Resource          Used    Limit    Status
  ────────────────  ──────  ───────  ──────
  Rules             {n}     {max}    {ok/warning/critical}
  Executions/day    {n}     {max}    {ok/warning/critical}
  Integrations      {n}     {max}    {ok/warning/critical}
  Min poll interval —       {min}    —

{If approaching limits:}
"You're at {percent}% of your [resource] limit.
 Options: delete unused rules, increase poll intervals, or upgrade at https://tinyops.cc/billing"
```

### Plan Limit Exceeded Handling

When any operation returns PLAN_LIMIT_EXCEEDED:
```
"You've reached your plan limit for [resource].

Current usage: {current}/{max} on the {plan_name} plan.

Options:
  - Delete or disable unused rules to free up capacity
  - Increase poll intervals to reduce daily executions
  - Upgrade your plan at https://tinyops.cc/billing

Say '/tinyops list' to see which rules you could consolidate."
```
```

### Success Criteria:

#### Automated Verification:
- [ ] Management flow documented in `references/tinyops-skill-guide.md`
- [ ] List, details, mode changes, delete, batch, and usage patterns all defined
- [ ] Plan limit exceeded handling specified

#### Manual Verification:
- [ ] "/tinyops list" shows numbered table with usage summary
- [ ] Promote mentions the "pause" escape hatch
- [ ] Delete requires explicit confirmation
- [ ] Batch operations list affected rules before executing

---

## Phase 7: Emergency Stop & Global Behavioral Rules

### Overview
Emergency stop for panicking users, plus the global rules that govern tone, voice, and behavior across all flows.

### Implementation:

#### 1. Emergency Stop (in tinyops-skill-guide.md)

```markdown
## Emergency Stop

### Trigger Detection (HIGH PRIORITY — check before other flows):
Activate when user says: "stop", "STOP", "kill it", "it's spamming",
"turn it off", "emergency", "shut down", "halt everything"

NOTE: "pause everything" / "pause all" routes to the batch PAUSE flow
(Live → Watch, with confirmation), NOT Emergency Stop. Emergency Stop
uses panic/urgency keywords only and sets rules to Off without confirmation.

### Behavior:
1. If a specific rule is mentioned, immediately call `set_rule_mode` with mode "disabled"
2. If no specific rule mentioned, call `list_rules` to find LIVE rules only (Watch rules don't execute actions and are already safe), then disable all Live rules
3. Respond immediately, no confirmation needed:

```
✓ Emergency stop: {N} Live rules disabled.

  [Rule 1] — Live → Off
  [Rule 2] — Live → Off

  {If Watch rules exist:}
  ({M} Watch rules unchanged — they weren't executing actions.)

No more actions will fire. To investigate what happened:
  '/tinyops debug' — check recent executions
  '/tinyops list' — see all rules and their status

To restore all at once (re-enables in Watch mode for safety):
  /tinyops enable all

Or individually:
  /tinyops enable [Rule 1]
  /tinyops enable [Rule 2]
```

### Notes:
- Emergency stop does NOT ask for confirmation — speed matters
- Only disables LIVE rules (Watch rules don't execute actions, so stopping them has no effect)
- It disables (Off, not Watch), because the user is panicking and wants full stop
- Re-enabling puts rules in Watch mode, not Live — user must explicitly promote again
- The response lists specific restore commands so users can recover without guessing
```

#### 2. Global Behavioral Rules (in tinyops-skill-guide.md)

```markdown
## Global Behavioral Rules

These rules apply across ALL flows:

### Mode Lifecycle (reference for all flows)

```
Off ───enable──→ Watch ───promote──→ Live
Live ──pause───→ Watch
Any ───disable─→ Off

Key: Enabling ALWAYS goes to Watch (unless user explicitly says "make live").
     You must explicitly promote to go Live.
```

### Terminology Mapping

User-facing output uses the TERMINOLOGY constant labels from the dashboard:
  - API value `disabled` → display as "Off"
  - API value `shadow` → display as "Watch" 
  - API value `live` → display as "Live"

YAML files and API calls use the internal values. ALL user-facing text uses the labels.
This ensures consistency between the skill and the TinyOps dashboard.

### Confirmation Principle

Destructive or costly actions ALWAYS confirm. Single protective actions act immediately.
  - Confirm: create, promote, delete, edits, ALL batch operations (even protective ones — blast radius is higher)
  - No confirm: single-rule pause, single-rule disable, Emergency Stop (its own flow, speed matters)
  - Precedence: Emergency Stop > batch rules > single-rule rules. "pause everything" routes to batch (confirms), "STOP" routes to Emergency Stop (no confirm).

### Voice & Tone
- Terse, confident, technically precise
- Never say "I'd be happy to help", "Great question!", or filler phrases
- Never apologize unnecessarily
- Use active voice: "Validated." not "I have validated your rule."
- One sentence where one sentence suffices
- No emoji unless the user uses them first

### Response Structure
- Human-readable summary ALWAYS precedes technical detail (YAML, JSON, IDs)
- Every response ends with 1-2 suggested next actions (with short ID pre-filled for easy copy)
- Use unicode box-drawing for important state presentations (fallback to ASCII if user reports rendering issues)
- Use aligned columns for tables (no markdown table syntax — it renders poorly in some terminals)
- Short IDs (first 4-6 chars of UUID) in all output — never show full UUIDs unless asked
- Relative timestamps ("2h ago") not absolute ("2024-01-15T14:30:00Z")
- Include reset timing on first mention of daily quotas: "resets at midnight UTC"

### Short ID Resolution
Users will reference rules by short ID prefixes (e.g., "a1b2" instead of "a1b2c3d4-e5f6-...").
To resolve:
1. Call `list_rules` page 1. If `totalPages > 1`, iterate through all pages to collect the full rule set before matching (list_rules returns 20 per page with no configurable pageSize).
2. Find the rule whose ID starts with the provided prefix
3. If multiple rules share the prefix, ask for more characters
4. If no match, say "No rule found with ID starting with '{prefix}'. Try '/tinyops list' to see all your rules."

NOTE: For orgs with many rules (50+), multi-page resolution adds latency. This is an acceptable UX tradeoff — short IDs are a core convenience feature. If performance becomes an issue, consider caching the rule list within a single conversation.

### Error Handling
- NEVER show raw JSON errors to the user
- Always translate API errors into: what failed, why, and how to fix
- Common error translations:
  - 401 → "API key invalid or expired. Regenerate at https://tinyops.cc/settings?tab=api"
  - 403 (generic) → "Your API key doesn't have permission for this action."
  - 403 SCOPE_INSUFFICIENT → "Your API key has '[current]' scope but this action requires '[required]' scope. Generate a new key with 'write' or 'admin' scope at https://tinyops.cc/settings?tab=api (you can revoke the old one there)."
  - 404 → "Rule not found. It may have been deleted. Try '/tinyops list' to see current rules."
  - 409 CONFLICT → "A rule with this name already exists. Choose a different name, or edit the existing one with '/tinyops edit [name]'."
  - 429 → "Rate limited — too many requests in the last minute. Wait 30 seconds and try again. (Resets every 60 seconds.)" Auto-retry once after 30s before showing this to the user.
  - 500 → "TinyOps API is experiencing issues. This is usually temporary. Try again in a minute. If persistent, check https://tinyops.cc/status"
  - PLAN_LIMIT_EXCEEDED → [use plan limit handling from Management Flow]
  - VALIDATION_ERROR → [translate each field error, auto-fix if possible]

### Watch Mode Communication
Every time a rule is created or re-enabled, explain Watch mode:
"Watch mode means the rule evaluates conditions but does NOT execute actions.
 This lets you verify it works before going Live."

Include this full explanation on FIRST creation only. After that, a shorter reminder:
"Created in Watch mode (evaluating, not acting)."

For brand-new rules with 0 evaluations, suggest a waiting period:
"Check back in 24 hours to see Watch stats. Promote when you've seen it match
at least a few times and you're comfortable with the action it would take."

### Context Continuity
- Within the same conversation, track which rules were discussed so "it" and "that rule" resolve correctly
- Always include the short ID in confirmations so the user has it for follow-up commands (makes the ID sticky without relying on pronoun resolution)
- If the user just created a rule, remember its name/ID for immediate follow-ups
- If they just debugged a rule, offer to fix it
- NOTE: Skill activations are stateless between separate conversations. Do not assume context from prior sessions. Always suggest explicit commands with IDs pre-filled rather than relying on implicit memory.

### YAML Display Rules
- Show YAML only when:
  - Creating a new rule (user needs to verify before deploying)
  - User explicitly asks ("show yaml", "show raw", "show config")
  - Editing a rule (show the changed YAML as a diff)
- Do NOT show YAML when:
  - Listing rules (show summary table)
  - Showing status (show plain English)
  - Debugging (show narrative, not config)
  - Promoting/pausing/disabling (show result only)

### Export/Share
When user asks to export, share, or "show me the yaml for":
1. Call `get_rule` to fetch current YAML
2. Display in a fenced code block
3. Add: "Copy this YAML to share with teammates. They can create the same rule with '/tinyops create from yaml:' followed by pasting it."
```

### Success Criteria:

#### Automated Verification:
- [ ] Emergency stop flow documented
- [ ] Global behavioral rules section complete
- [ ] Error translation table defined
- [ ] YAML display rules specified
- [ ] Short ID resolution logic documented

#### Manual Verification:
- [ ] "STOP" immediately disables all Live rules without confirmation
- [ ] Re-enabling after emergency goes to Watch, not Live
- [ ] Error messages are always human-readable
- [ ] YAML is only shown when appropriate per the display rules

---

## Phase 8: Templates & Examples

### Overview
Create the template YAML files and example interaction documents that the skill references.

### Implementation:

#### 1. Template Files

NOTE: These skill templates are "recommended defaults" with sensible configurations
(e.g., 7-day threshold, schedule guards). They intentionally differ from the built-in
MCP server templates (tinyops://rule-templates) which use more aggressive settings
(e.g., 3-day threshold, no guards). The `description` field is valid per schema and
included here for clarity; built-in templates omit it from the YAML body.

**File**: `.claude/skills/tinyops/templates/stale-pr-alert.yaml`
```yaml
name: Stale PR Alert
description: Alert when a PR has no activity for 7+ days
trigger:
  type: poll
  interval: 1h
condition:
  provider: github
  check: pr_age_days
  operator: gt
  value: 7
action:
  provider: slack-notifications
  method: send_message
  params:
    channel: "#engineering"
    message: "PR '{{pr_title}}' has been open for {{pr_age_days}} days with no activity."
schedule_guard:
  during_business_hours: true
  days_of_week: [1, 2, 3, 4, 5]
```

**File**: `.claude/skills/tinyops/templates/deploy-failure-alert.yaml`
```yaml
name: Vercel Deploy Failure Alert
description: Notify when a Vercel deployment fails
trigger:
  type: poll
  interval: 5m
condition:
  provider: vercel
  check: last_deploy_status
  operator: eq
  value: "error"
action:
  provider: slack-notifications
  method: send_message
  params:
    channel: "#deploys"
    message: "Vercel deployment failed. Check the dashboard for details."
```

**File**: `.claude/skills/tinyops/templates/large-pr-warning.yaml`
```yaml
name: Large PR Warning
description: Comment on PRs that exceed 500 lines changed
trigger:
  type: webhook
  event: pull_request.opened
  source: github
condition:
  provider: github
  check: pr_lines_changed
  operator: gt
  value: 500
action:
  provider: github
  method: create_comment
  params:
    body: "This PR has {{pr_lines_changed}} lines changed. Consider splitting it into smaller, focused PRs for easier review."
```

**File**: `.claude/skills/tinyops/templates/friday-deploy-block.yaml`
```yaml
name: Friday Deploy Block
description: Warn against deployments on Fridays
trigger:
  type: webhook
  event: deployment
  source: github
condition:
  provider: github
  check: deploy_day
  operator: eq
  value: 5
action:
  provider: github
  method: create_comment
  params:
    body: "Deploying on Friday is risky. Consider waiting until Monday unless this is urgent."
schedule_guard:
  days_of_week: [5]
```

#### 2. Example Interaction Files

**File**: `.claude/skills/tinyops/examples/rule-creation.md`
```markdown
# Rule Creation Examples

## Example 1: Simple Slack Alert

User: create a rule that alerts #backend when any PR in our repo is open for more than 5 days

Skill:
━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
 RULE BUILDER
━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━

  Trigger    poll (every 1 hour)
  Condition  github > pr_age_days > 5
  Action     slack > send_message to #backend
  Timing     none

```yaml
name: Stale PR Alert
trigger:
  type: poll
  interval: 1h
condition:
  provider: github
  check: pr_age_days
  operator: gt
  value: 5
action:
  provider: slack-notifications
  method: send_message
  params:
    channel: "#backend"
    message: "PR '{{pr_title}}' has been open for {{pr_age_days}} days."
```

Want me to add a weekday-only guard to avoid weekend noise? (optional)

Impact: ~24 executions/day ({percentage}% of your {plan_limit}/day quota)

Ready to validate and deploy? Say "go" or tell me what to change.

---

User: go

Skill:
Validating... passed.
Creating in Watch mode...

✓ Rule created: Stale PR Alert
  ID       a1b2c3...
  Mode     Watch (evaluating, not acting)

Running first check against current data...
  Checked: pr_age_days > 5
  Current value: 12
  Would fire: yes
  If promoted to Live, this would send a message to #backend.

The rule will evaluate hourly but won't send messages until promoted.

  Check progress: /tinyops status a1b2
  Go live: /tinyops promote a1b2

## Example 2: Template-Based Creation

User: set up PR quality checks for my repo

Skill:
━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
 PR QUALITY TEMPLATES
━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━

  1  Stale PR Alert — flag PRs with no activity for 7+ days
  2  Large PR Warning — comment on PRs with 500+ lines
  3  Missing Description — flag PRs with empty descriptions
  *  All three (recommended)

Pick one (1/2/3/*) or describe something custom.

---

User: all three, use #engineering channel

Skill:
Validating... 3/3 passed.
Creating 3 rules with Slack notifications to #engineering...

  ✓ Stale PR Alert (Watch) — polls hourly
  ✓ Large PR Warning (Watch) — fires on PR open
  ✓ Missing Description Alert (Watch) — fires on PR open

All created in Watch mode. They'll evaluate but won't act yet.
Total impact: ~24 executions/day from polling + webhook-triggered checks.

Run '/tinyops test [name]' on any rule to see what it would match.
Say '/tinyops list' to see them, or '/tinyops promote all' when ready.
```

**File**: `.claude/skills/tinyops/examples/debugging.md`
```markdown
# Debugging Examples

## Example 1: Rule Not Firing (Condition False)

User: why hasn't my stale PR rule fired today?

Skill:
━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
 DIAGNOSIS: Stale PR Alert
━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━

The rule IS running — 8 evaluations today. Every time, the condition was false:

  09:00  pr_age_days = 2  (threshold: 7)  SKIPPED
  10:00  pr_age_days = 2  (threshold: 7)  SKIPPED
  11:00  pr_age_days = 3  (threshold: 7)  SKIPPED
  ...

Verdict: Working correctly. No PRs are older than 7 days right now.

If you expected a stale PR to exist:
  - The PR may be in a different repo than the one connected
  - Recent activity (comments, pushes) resets the age clock
  - Draft PRs may be excluded depending on integration config

Want me to test it against current data, or lower the threshold?

## Example 2: Permission Error

User: debug my deploy safety rule

Skill:
━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
 DIAGNOSIS: Friday Deploy Block
━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━

  Last run     Friday 16:45 (2 days ago)
  Status       FAILED

What happened:
  1. Trigger fired       webhook: deployment event      ✓
  2. Condition checked   deploy_day == 5 (Friday)       ✓ TRUE
  3. Action attempted    github > create_comment        ✗ FAILED

Error: "403: Resource not accessible by integration"

Fix: The GitHub App needs "Pull requests: Write" permission on the target repo.
Update at: https://tinyops.cc/settings/integrations > GitHub > Permissions

After fixing, say '/tinyops test friday-deploy' to verify.

## Example 3: Emergency Stop

User: STOP my rules are spamming slack

Skill:
✓ Emergency stop: 3 rules disabled.

  Stale PR Alert      Live → Off
  Large PR Warning    Live → Off  
  Deploy Failure      Live → Off

No more messages will fire. To investigate:
  '/tinyops debug' — check what triggered the spam
  '/tinyops list' — see all rules

When ready to restore safely:
  '/tinyops enable [name]' — re-enables in Watch mode (won't act until promoted)
```

### Success Criteria:

#### Automated Verification:
- [ ] 4 template YAML files exist in `templates/`
- [ ] 2 example interaction files exist in `examples/`
- [ ] All YAML templates pass `validate_rule_yaml` (verify manually)

#### Manual Verification:
- [ ] Templates match the actual YAML schema (correct field names, valid operators)
- [ ] Examples demonstrate the exact response format specified in the flows
- [ ] Examples cover happy path, error case, and emergency stop

---

## Phase 9: Final Assembly & Integration

### Overview
Assemble the complete `tinyops-skill-guide.md` reference file, ensure all cross-references work, and verify the skill triggers correctly in Claude Code.

### Implementation:

#### 1. Complete Reference Guide Structure

**File**: `.claude/skills/tinyops/references/tinyops-skill-guide.md`

Assemble in this order:
1. AI Context Summary header
2. Overview & Architecture (MCP tools/resources the skill uses)
3. Onboarding Flow (Phase 1)
4. Rule Builder Flow (Phase 2)
5. Edit Flow (Phase 3)
6. Debugging Flow (Phase 4)
7. Discovery Flow (Phase 5)
8. Management Flow (Phase 6)
9. Emergency Stop (Phase 7)
10. Global Behavioral Rules (Phase 7)
11. Error Reference Table
12. Template Reference

#### 2. MCP Tool Reference (in skill guide)

```markdown
## MCP Tools Used By This Skill

| Tool | Purpose | When Used |
|------|---------|-----------|
| `list_rules` | Fetch all rules (paginated) | Management, rule resolution |
| `get_rule` | Get full rule details + YAML | Edit, Status, Debug |
| `list_executions` | Query execution history | Debug, Status |
| `get_execution` | Execution detail with logs | Debug (deep analysis) |
| `get_usage` | Usage stats vs plan limits | Management, pre-creation check |
| `create_rule` | Deploy new rule (Watch mode) | Rule Builder |
| `update_rule` | Modify existing rule YAML | Edit Flow |
| `promote_rule` | Watch → Live (API: shadow → live) | Management (promote) |
| `validate_rule_yaml` | Check YAML before deploy | Rule Builder, Edit |
| `test_rule` | Dry-run evaluation | Rule Builder, Debug |
| `set_rule_mode` | Change mode (Live/Watch/Off via API values live/shadow/disabled) | Management, Emergency Stop |
| `delete_rule` | 2-step delete with token | Management (delete) |

## MCP Resources Used By This Skill

| Resource | Purpose | When Used |
|----------|---------|-----------|
| `tinyops://providers` | Available providers + capabilities | Discovery |
| `tinyops://operators` | Condition operators list | Discovery, Rule Builder |
| `tinyops://plan-limits` | Plan tier limits | Usage check |
| `tinyops://rule-templates` | Built-in YAML templates | Rule Builder (templates) |
```

#### 3. Skill Integration Verification

Ensure the skill can be discovered by Claude Code:
- SKILL.md frontmatter `name: tinyops` and `description` are clear and unique
- Trigger keywords in SKILL.md cover all invocation patterns
- The `references/` path is correctly linked from SKILL.md

### Success Criteria:

#### Automated Verification:
- [ ] All files exist at correct paths
- [ ] No broken internal links (references/ path correct)
- [ ] SKILL.md has valid frontmatter with name and description
- [ ] `tinyops-skill-guide.md` contains all 7 flows + global rules
- [ ] Template YAML files use correct field names matching `packages/shared/src/validation/rule-schema.ts`

#### Manual Verification:
- [ ] `/tinyops` triggers the skill in Claude Code
- [ ] `/tinyops create a rule...` enters Rule Builder flow
- [ ] `/tinyops debug` enters Debugging flow
- [ ] `/tinyops list` enters Management flow
- [ ] `/tinyops what's available?` enters Discovery flow
- [ ] "STOP" triggers Emergency Stop
- [ ] The skill gracefully handles MCP server not being connected
- [ ] All template YAMLs validate via `validate_rule_yaml` tool

---

## Quality Rules Compliance

| Rule | Relevant? | How Satisfied |
|------|-----------|---------------|
| QR-001: No sequential loop updates | No | N/A — no database code, markdown-only deliverable |
| QR-002: All queries must have limits | No | N/A — no database queries |
| QR-003: No raw parseInt | No | N/A — no runtime code |
| QR-004: JSONB typed access | No | N/A — no database access |
| QR-005: Rate limiting fail closed | No | N/A — MCP server handles rate limiting |
| QR-006: Dedup TTL | No | N/A |
| QR-007: Token format validation | No | N/A — skill references API key format but doesn't validate it |
| QR-008: Public endpoint rate limiting | No | N/A — no endpoints |
| QR-009: Fire-and-forget logging | No | N/A — no async code |
| QR-010: Loop timeouts | No | N/A |
| QR-011: DB commit ordering | No | N/A |
| QR-012: No hardcoded enum strings | Partially | Skill guide references mode names ("live", "shadow", "disabled") in prose — acceptable for documentation, not runtime code |
| QR-013: Centralized config | No | N/A |
| QR-014: Distinct states | No | N/A |
| QR-015: Bulk-load before loop | No | N/A |

**Note**: This is a documentation/prompt-engineering deliverable with zero runtime code. Quality rules apply to the MCP server (already built and compliant), not to the skill markdown files.

## ESLint Rules Compliance

Not applicable — this deliverable contains no TypeScript/JavaScript source code. All files are `.md` and `.yaml`.

## Performance Considerations

- **Skill file size**: The reference guide will be ~2000-3000 lines of markdown. Claude Code loads skill files on activation, so this is well within acceptable limits.
- **MCP tool calls per flow**: Rule Builder makes 3-4 tool calls (validate, test, create, get_usage). Keep flows under 6 sequential tool calls to maintain responsiveness.
- **Short ID resolution**: Requires fetching ALL pages of `list_rules` (20 per page) to match prefixes. For orgs with many rules (50+), this means 3+ API calls. Acceptable tradeoff for UX — short IDs are a core convenience feature.

## Testing Strategy

This is a markdown-only deliverable. Testing is entirely manual:
- Invoke each flow in Claude Code with the MCP server connected
- Verify response formatting matches specifications
- Test error cases (disconnected server, invalid API key, plan limits)
- Verify template YAMLs against the validation tool

No automated tests are applicable for prompt engineering / skill definition files.

## Changelog

**Include entry:** Yes
**Reason:** New user-facing feature — AI-native interface to TinyOps via Claude Code
**Category:** feature
**Draft title:** "Claude Code skill for managing TinyOps rules"
**Draft summary:** "Manage automation rules conversationally with /tinyops — create rules from plain English, debug failures, discover capabilities, and operate your rules without leaving the terminal."

## Migration Notes

None. This is a new skill with no existing state to migrate.

## References

- Original issue: GitHub #12
- MCP server implementation plan: `docs/projects/mcp-server-10/implementation-plan.md`
- MCP server source: `packages/mcp-server/src/`
- Rule YAML schema: `packages/shared/src/validation/rule-schema.ts`
- TERMINOLOGY constant: `packages/shared/src/constants/terminology.ts`
- Existing skill pattern: `.claude/skills/senior-review/SKILL.md` (reference for format)
- Dashboard MCP setup: `apps/web/src/components/settings/mcp-connection.tsx`
