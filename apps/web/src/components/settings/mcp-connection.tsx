'use client';

import { useState } from 'react';
import { ChevronDown, ChevronRight, Copy, Check } from 'lucide-react';
import { cn } from '@/lib/utils';

const TABS = [
  { id: 'claude-code', label: 'Claude Code', subtitle: 'Terminal AI assistant' },
  { id: 'cursor', label: 'Cursor', subtitle: 'AI code editor' },
  { id: 'vscode', label: 'VS Code', subtitle: 'With Continue/Cline' },
  { id: 'claude-desktop', label: 'Claude Desktop', subtitle: 'Chat app' },
  { id: 'other', label: 'Other', subtitle: 'Generic stdio config' },
] as const;

function getConfig(tabId: string): string {
  const base = {
    tinyops: {
      command: 'npx',
      args: ['@tinyops/mcp-server'],
      env: { TINYOPS_API_KEY: 'to_live_...' },
    },
  };

  switch (tabId) {
    case 'claude-code':
      return `// Add to .claude/settings.json:
{
  "mcpServers": ${JSON.stringify(base, null, 4)}
}

// Or quick setup (session only):
// export TINYOPS_API_KEY="to_live_..."
// claude mcp add tinyops -- npx @tinyops/mcp-server`;
    case 'cursor':
      return `// Add to .cursor/mcp.json:
{
  "mcpServers": ${JSON.stringify(base, null, 4)}
}`;
    case 'vscode':
      return `// Add to .vscode/settings.json:
{
  "mcp.servers": ${JSON.stringify(base, null, 4)}
}`;
    case 'claude-desktop':
      return `// Add to claude_desktop_config.json:
// macOS: ~/Library/Application Support/Claude/claude_desktop_config.json
// Windows: %APPDATA%/Claude/claude_desktop_config.json
{
  "mcpServers": ${JSON.stringify(base, null, 4)}
}`;
    case 'other':
      return `// Generic stdio MCP server configuration:
{
  "command": "npx",
  "args": ["@tinyops/mcp-server"],
  "env": {
    "TINYOPS_API_KEY": "to_live_..."
  }
}

// Using pnpm: pnpm dlx @tinyops/mcp-server
// Using bun: bunx @tinyops/mcp-server`;
    default:
      return '';
  }
}

export function McpConnection() {
  const [expanded, setExpanded] = useState(false);
  const [activeTab, setActiveTab] = useState('claude-code');
  const [copied, setCopied] = useState(false);
  const [showTools, setShowTools] = useState(false);
  const [showTroubleshooting, setShowTroubleshooting] = useState(false);

  const handleCopy = () => {
    navigator.clipboard.writeText(getConfig(activeTab));
    setCopied(true);
    setTimeout(() => setCopied(false), 2000);
  };

  return (
    <div className="space-y-3">
      <div className="flex items-center justify-between">
        <div>
          <h3 className="text-sm font-medium text-content-primary">AI Agent Access</h3>
          <p className="text-xs text-content-tertiary mt-0.5">Connect AI coding assistants via MCP (Model Context Protocol)</p>
        </div>
        <button
          onClick={() => setExpanded(!expanded)}
          className="text-xs text-accent hover:underline flex items-center gap-1"
        >
          {expanded ? 'Hide' : 'Set up connection'}
          {expanded ? <ChevronDown className="h-3 w-3" /> : <ChevronRight className="h-3 w-3" />}
        </button>
      </div>

      {expanded && (
        <div className="rounded-lg border border-edge p-4 space-y-4">
          <div className="flex gap-1 overflow-x-auto pb-1">
            {TABS.map(tab => (
              <button
                key={tab.id}
                onClick={() => setActiveTab(tab.id)}
                className={cn(
                  'shrink-0 px-3 py-1.5 rounded-md text-xs transition-colors',
                  activeTab === tab.id
                    ? 'bg-accent/10 text-accent font-medium'
                    : 'text-content-tertiary hover:text-content-secondary hover:bg-surface-secondary',
                )}
              >
                {tab.label}
              </button>
            ))}
          </div>

          <div className="relative">
            <pre className="p-3 rounded-lg bg-surface-secondary border border-edge text-xs font-mono text-content-secondary overflow-x-auto whitespace-pre-wrap">
              {getConfig(activeTab)}
            </pre>
            <button
              onClick={handleCopy}
              className="absolute top-2 right-2 p-1.5 rounded bg-bg-elevated border border-edge hover:bg-surface-secondary transition-colors"
              aria-label="Copy config"
            >
              {copied ? <Check className="h-3.5 w-3.5 text-success" /> : <Copy className="h-3.5 w-3.5 text-content-tertiary" />}
            </button>
          </div>

          <p className="text-2xs text-content-tertiary">
            Replace <code className="text-accent">to_live_...</code> with the API key you saved when creating it above.
          </p>

          <div className="space-y-2">
            <button
              onClick={() => setShowTools(!showTools)}
              className="text-xs text-content-secondary hover:text-content-primary flex items-center gap-1"
            >
              {showTools ? <ChevronDown className="h-3 w-3" /> : <ChevronRight className="h-3 w-3" />}
              Available tools (12)
            </button>
            {showTools && (
              <div className="grid gap-1 pl-4 text-2xs text-content-tertiary">
                <span><code>list_rules</code> — List automation rules (paginated)</span>
                <span><code>get_rule</code> — Get full rule details</span>
                <span><code>list_executions</code> — Query execution history</span>
                <span><code>get_execution</code> — Get execution details</span>
                <span><code>get_usage</code> — Current usage vs plan limits</span>
                <span><code>create_rule</code> — Create rule from YAML (shadow mode)</span>
                <span><code>update_rule</code> — Update rule YAML</span>
                <span><code>promote_rule</code> — Promote shadow to live</span>
                <span><code>validate_rule_yaml</code> — Check YAML syntax</span>
                <span><code>test_rule</code> — Dry-run a rule</span>
                <span><code>set_rule_mode</code> — Change rule mode</span>
                <span><code>delete_rule</code> — Delete with confirmation</span>
              </div>
            )}
          </div>

          <div className="space-y-2">
            <button
              onClick={() => setShowTroubleshooting(!showTroubleshooting)}
              className="text-xs text-content-secondary hover:text-content-primary flex items-center gap-1"
            >
              {showTroubleshooting ? <ChevronDown className="h-3 w-3" /> : <ChevronRight className="h-3 w-3" />}
              Common issues
            </button>
            {showTroubleshooting && (
              <div className="space-y-1.5 pl-4 text-2xs text-content-tertiary">
                <p><strong>API_KEY_INVALID</strong> — Key expired or revoked. Generate a new one from Settings.</p>
                <p><strong>RATE_LIMITED</strong> — Reduce request frequency or upgrade plan.</p>
                <p><strong>SCOPE_INSUFFICIENT</strong> — Need a write-scoped key for create/update/delete.</p>
                <p><strong>Server won&apos;t start</strong> — Check TINYOPS_API_KEY is set and network access to api.tinyops.cc.</p>
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
