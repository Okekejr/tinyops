---
title: "MCP security hardening and suggestions source attribution"
slug: mcp-security-hardening
date: 2026-05-20
category: security
summary: "Added input validation to MCP endpoints, fixed scope guard on rule validation, and corrected source icons on suggestion cards."
highlight: false
featureUrl: /suggestions
image: null
---

MCP API endpoints now validate all inputs with Zod schemas before processing. Rule IDs are checked for valid UUID format, and the validate and test endpoints require write-scoped API keys to prevent CPU abuse from read-only keys.

Suggestion cards now display the correct provider icon for each source. GitHub suggestions show the GitHub icon, Vercel suggestions show a triangle icon, and Supabase suggestions show a database icon with provider-specific brand colors. Filter pills include source icons for faster visual scanning.

- Input validation on all MCP endpoints with clear error messages for LLM agents
- Scope guard on rule validation and testing endpoints
- Correct source attribution icons across suggestion cards
- Inline error recovery when accepting suggestions fails
- Stale data indicator when the server is unreachable
