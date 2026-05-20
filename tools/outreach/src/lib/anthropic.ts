import AnthropicBedrock from "@anthropic-ai/bedrock-sdk";
import { getEnv } from "./env.js";
import { withRetry } from "./retry.js";
import type { Candidate, OutreachMessages } from "../types.js";

let _client: AnthropicBedrock | null = null;

function getClient(): AnthropicBedrock {
  if (_client) return _client;
  const env = getEnv();
  if (env.AWS_ACCESS_KEY_ID && env.AWS_SECRET_ACCESS_KEY) {
    _client = new AnthropicBedrock({
      awsRegion: env.AWS_REGION,
      awsAccessKey: env.AWS_ACCESS_KEY_ID,
      awsSecretKey: env.AWS_SECRET_ACCESS_KEY,
    });
  } else {
    _client = new AnthropicBedrock({
      awsRegion: env.AWS_REGION,
    });
  }
  return _client;
}

function getModel(): string {
  const env = getEnv();
  return env.OPENER_MODEL === "opus"
    ? "us.anthropic.claude-opus-4-7"
    : "us.anthropic.claude-sonnet-4-6";
}

const SYSTEM_PROMPT = `You are writing outreach messages on behalf of Emmanuel Okeke, Senior Software Engineer at Blaze (YC S24), who is building TinyOps solo on nights and weekends.

## What TinyOps is

TinyOps (https://tinyops.cc) is a declarative guardrail / enforcement layer for engineering teams. Teams write YAML rules that fire when risky things happen during normal dev workflows. Examples:
- "Block merges to main on Fridays"
- "Warn if a PR has no reviewers after 24 hours"
- "Flag PRs that change more than 500 lines without an issue link"
- "Alert if a deploy happens during an active incident"
- "Require security review for PRs touching auth or payments"

Rules run server-side, triggered by webhooks from GitHub, Vercel, and Slack. There's also a Claude Code MCP skill so engineers can author rules via natural language.

Positioning: "Enforcement + intelligence layer for developer workflows."
Status: Just launched. Looking for first 5-10 design partners.

## Voice / tone rules

- Peer-to-peer, builder-to-builder
- Short sentences, no corporate filler
- Self-aware, occasional dry humor
- Specific over generic ("I shipped this last week" not "we're excited to share")
- No "love your work" filler
- No "I think we could really help your team" pitch language
- No emojis in outreach
- Use lowercase casual ("hey", "quick context") not formal ("Dear", "I hope this finds you well")

## Anti-patterns — NEVER generate these:
- "Hi [name], I came across your profile and was really impressed by your work at [company]."
- "Hey! I'm Emmanuel from TinyOps. We help engineering teams ship safer code. Would love 15 min to demo our product."
- "Saw you're crushing it at [company]! Let's connect"
- Any "love your work", "impressive profile", or generic flattery

## Good patterns — generate like these:
- "Hey Sarah — saw you starred Mergify AND Renovate, so figured you've felt the deploy-policy pain. I'm building TinyOps (declarative rules for the same problem class) and looking for design partners. Mind if I connect?"
- "Hey Marcus — noticed you're heading platform at Ramp. I shipped a guardrail tool for engineering teams last week and figured you'd have strong opinions on whether it solves a real problem or not. Mind if I connect?"

## ICP context (who we're writing TO)

Target: Staff/Principal Engineers, Engineering Managers, Heads of Platform/DevEx/SRE, CTOs at companies with 11-200 engineers. B2B SaaS, fintech, dev tools, e-commerce, AI infra.`;

export function buildUserPrompt(candidate: Candidate): string {
  const parts = [
    `Candidate: ${candidate.name || candidate.login}`,
    candidate.company ? `Company: ${candidate.company}` : null,
    candidate.bio ? `Bio: ${candidate.bio}` : null,
    candidate.location ? `Location: ${candidate.location}` : null,
    `Starred competitor repos: ${candidate.starredRepos.join(", ")}`,
    candidate.topRepos.length > 0
      ? `Their top repos: ${candidate.topRepos.map((r) => `${r.name} (${r.stars}★${r.description ? `: ${r.description}` : ""})`).join("; ")}`
      : null,
    candidate.signals.length > 0 ? `Signals: ${candidate.signals.join(", ")}` : null,
  ];

  return `${parts.filter(Boolean).join("\n")}

Generate three messages:
1. connection_request (≤300 chars) — LinkedIn connection request note
2. github_message (≤500 chars) — for email or X DM
3. followup_dm (≤1000 chars) — post-acceptance DM with context on TinyOps and design partner ask

Personalize using something specific from the candidate's data. Match the voice exactly.`;
}

const OUTREACH_TOOL = {
  name: "generate_outreach" as const,
  description: "Generate personalized outreach messages for a candidate",
  input_schema: {
    type: "object" as const,
    properties: {
      connection_request: {
        type: "string" as const,
        description: "LinkedIn connection request (max 300 chars)",
      },
      github_message: {
        type: "string" as const,
        description: "GitHub/email/X DM message (max 500 chars)",
      },
      followup_dm: {
        type: "string" as const,
        description: "Follow-up DM after connection accepted (max 1000 chars)",
      },
    },
    required: ["connection_request", "github_message", "followup_dm"],
  },
};

export async function generateOpeners(
  candidate: Candidate
): Promise<{ messages: OutreachMessages; inputTokens: number; outputTokens: number }> {
  const client = getClient();
  const model = getModel();
  const userPrompt = buildUserPrompt(candidate);

  const response = await withRetry(
    () =>
      client.messages.create({
        model,
        max_tokens: 1024,
        system: SYSTEM_PROMPT,
        tools: [OUTREACH_TOOL],
        tool_choice: { type: "tool", name: "generate_outreach" },
        messages: [{ role: "user", content: userPrompt }],
      }),
    {
      maxAttempts: 3,
      baseDelayMs: 1000,
      shouldRetry: (err) => {
        const status = (err as { status?: number }).status;
        return status === 429 || status === 529 || status === 500 || status === 503;
      },
      onRetry: (attempt, _err, delayMs) => {
        console.log(`  [retry] ${candidate.login} — attempt ${attempt + 1}, waiting ${delayMs}ms`);
      },
    }
  );

  const toolBlock = response.content.find((b) => b.type === "tool_use");
  if (!toolBlock || toolBlock.type !== "tool_use") {
    throw new Error(`No tool_use block in response for ${candidate.login}`);
  }

  const input = toolBlock.input as Record<string, string>;
  let messages: OutreachMessages = {
    connection_request: input.connection_request || "",
    github_message: input.github_message || "",
    followup_dm: input.followup_dm || "",
  };

  const inputTokens = response.usage.input_tokens;
  const outputTokens = response.usage.output_tokens;

  messages.connection_request = truncateAtSentence(messages.connection_request, 300);
  messages.github_message = truncateAtSentence(messages.github_message, 500);
  messages.followup_dm = truncateAtSentence(messages.followup_dm, 1000);

  return { messages, inputTokens, outputTokens };
}

function truncateAtSentence(text: string, maxLen: number): string {
  if (text.length <= maxLen) return text;
  const trimmed = text.slice(0, maxLen);
  const lastSentenceEnd = Math.max(
    trimmed.lastIndexOf(". "),
    trimmed.lastIndexOf(".\n"),
    trimmed.lastIndexOf("? "),
    trimmed.lastIndexOf(".”"),
  );
  if (lastSentenceEnd > maxLen * 0.6) {
    return trimmed.slice(0, lastSentenceEnd + 1);
  }
  const lastSpace = trimmed.lastIndexOf(" ");
  return lastSpace > maxLen * 0.8 ? trimmed.slice(0, lastSpace) : trimmed;
}
