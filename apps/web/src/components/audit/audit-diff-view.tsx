import { cn } from '@/lib/utils';

interface AuditDiffViewProps {
  metadata: Record<string, unknown>;
}

export function AuditDiffView({ metadata }: AuditDiffViewProps) {
  const before = metadata.before as Record<string, unknown> | undefined;
  const after = metadata.after as Record<string, unknown> | undefined;

  if (before && after) {
    const allKeys = [...new Set([...Object.keys(before), ...Object.keys(after)])];
    return (
      <div className="space-y-1">
        {allKeys.map((key) => {
          const oldVal = JSON.stringify(before[key] ?? null);
          const newVal = JSON.stringify(after[key] ?? null);
          const changed = oldVal !== newVal;
          if (!changed) return null;
          return (
            <div key={key} className="text-2xs font-mono">
              <span className="text-content-tertiary">{key}: </span>
              {before[key] !== undefined && (
                <span className={cn('inline-block rounded px-1', 'bg-danger/10 text-danger line-through mr-1')}>
                  {oldVal}
                </span>
              )}
              {after[key] !== undefined && (
                <span className={cn('inline-block rounded px-1', 'bg-success/10 text-success')}>
                  {newVal}
                </span>
              )}
            </div>
          );
        })}
      </div>
    );
  }

  return (
    <pre className="text-2xs font-mono rounded-lg p-3 bg-surface-secondary border border-edge overflow-x-auto">
      {JSON.stringify(metadata, null, 2)}
    </pre>
  );
}
