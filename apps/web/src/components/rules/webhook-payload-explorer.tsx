'use client';

import { useState, useCallback } from 'react';
import { ChevronRight } from 'lucide-react';
import { CopyButton } from '@/components/ui/copy-button';
import { cn } from '@/lib/utils';

interface WebhookPayloadExplorerProps {
  payload: unknown;
  receivedAt?: string;
}

function getAllLeafPaths(obj: unknown, prefix = ''): string[] {
  if (obj == null || typeof obj !== 'object') return prefix ? [prefix] : [];
  const paths: string[] = [];
  for (const [key, value] of Object.entries(obj as Record<string, unknown>)) {
    const path = prefix ? `${prefix}.${key}` : key;
    if (value != null && typeof value === 'object' && !Array.isArray(value)) {
      paths.push(...getAllLeafPaths(value, path));
    } else {
      paths.push(path);
    }
  }
  return paths;
}

function JsonNode({
  keyName,
  value,
  path,
  expanded,
  onToggle,
  depth,
}: {
  keyName: string;
  value: unknown;
  path: string;
  expanded: Set<string>;
  onToggle: (path: string) => void;
  depth: number;
}) {
  const isObject = value != null && typeof value === 'object' && !Array.isArray(value);
  const isArray = Array.isArray(value);
  const isExpandable = isObject || isArray;
  const isOpen = expanded.has(path);
  const templateVar = `{{trigger.data.${path}}}`;

  return (
    <div
      role="treeitem"
      aria-expanded={isExpandable ? isOpen : undefined}
      style={{ paddingLeft: depth * 16 }}
    >
      <div className="group flex items-center gap-1.5 py-0.5 rounded hover:bg-surface-secondary/50 -mx-1 px-1">
        {isExpandable ? (
          <button
            onClick={() => onToggle(path)}
            className="shrink-0 p-0.5 rounded hover:bg-surface-tertiary transition-colors"
            aria-label={isOpen ? 'Collapse' : 'Expand'}
          >
            <ChevronRight className={cn('h-3 w-3 text-content-tertiary transition-transform', isOpen && 'rotate-90')} />
          </button>
        ) : (
          <span className="w-4" />
        )}

        <span className="text-accent text-2xs font-mono">&quot;{keyName}&quot;</span>
        <span className="text-content-tertiary text-2xs">:</span>

        {!isExpandable && (
          <>
            <span className={cn(
              'text-2xs font-mono',
              typeof value === 'string' ? 'text-success' :
              typeof value === 'number' ? 'text-warning' :
              typeof value === 'boolean' ? 'text-purple-400' :
              'text-content-tertiary',
            )}>
              {typeof value === 'string' ? `"${value}"` : String(value ?? 'null')}
            </span>
            <div className="ml-auto opacity-0 group-hover:opacity-100 transition-opacity">
              <CopyButton value={templateVar} label={`Use ${path}`} variant="ghost" size="sm" />
            </div>
          </>
        )}

        {isExpandable && !isOpen && (
          <span className="text-2xs text-content-tertiary">
            {isArray ? `[${(value as unknown[]).length} items]` : `{${Object.keys(value as object).length} keys}`}
          </span>
        )}
      </div>

      {isExpandable && isOpen && (
        <div role="group">
          {Object.entries(value as Record<string, unknown>).map(([k, v]) => (
            <JsonNode
              key={k}
              keyName={k}
              value={v}
              path={`${path}.${k}`}
              expanded={expanded}
              onToggle={onToggle}
              depth={depth + 1}
            />
          ))}
        </div>
      )}
    </div>
  );
}

export function WebhookPayloadExplorer({ payload, receivedAt }: WebhookPayloadExplorerProps) {
  const [expanded, setExpanded] = useState<Set<string>>(new Set());

  const onToggle = useCallback((path: string) => {
    setExpanded((prev) => {
      const next = new Set(prev);
      if (next.has(path)) next.delete(path);
      else next.add(path);
      return next;
    });
  }, []);

  if (payload == null || typeof payload !== 'object') {
    return (
      <div className="text-center py-6">
        <p className="text-sm text-content-tertiary">No payload data to explore.</p>
      </div>
    );
  }

  const leafPaths = getAllLeafPaths(payload);

  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between">
        <h4 className="text-xs font-medium text-content-secondary uppercase tracking-wider">Payload Explorer</h4>
        {receivedAt && (
          <span className="text-2xs text-content-tertiary">
            {new Date(receivedAt).toLocaleString(undefined, { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' })}
          </span>
        )}
      </div>

      <div
        role="tree"
        aria-label="Webhook payload explorer"
        className="rounded-lg bg-surface-primary border border-edge px-3 py-2 font-mono text-xs overflow-x-auto"
      >
        {Object.entries(payload as Record<string, unknown>).map(([key, value]) => (
          <JsonNode
            key={key}
            keyName={key}
            value={value}
            path={key}
            expanded={expanded}
            onToggle={onToggle}
            depth={0}
          />
        ))}
      </div>

      {leafPaths.length > 0 && (
        <div className="space-y-2">
          <h4 className="text-xs font-medium text-content-secondary uppercase tracking-wider">Template Variables</h4>
          <p className="text-2xs text-content-tertiary">Use these in your action templates. This is from the most recent payload.</p>
          <div className="space-y-1">
            {leafPaths.slice(0, 15).map((path) => (
              <div key={path} className="flex items-center justify-between rounded-lg bg-surface-secondary/50 px-3 py-1.5 group">
                <code className="text-2xs font-mono text-content-secondary">{`{{trigger.data.${path}}}`}</code>
                <CopyButton
                  value={`{{trigger.data.${path}}}`}
                  label={`Use ${path}`}
                  variant="ghost"
                  size="sm"
                />
              </div>
            ))}
            {leafPaths.length > 15 && (
              <p className="text-2xs text-content-tertiary px-3">+{leafPaths.length - 15} more fields. Expand the tree above to see all.</p>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
