import { cn } from '@/lib/utils';

interface AuditDiffViewProps {
  metadata: Record<string, unknown>;
  action?: string;
}

function MetaField({ label, value, mono, truncate }: { label: string; value: unknown; mono?: boolean; truncate?: boolean }) {
  if (!value) return null;
  return (
    <div className="flex gap-2">
      <span className="text-content-tertiary">{label}:</span>
      <span className={cn('text-content-primary', mono && 'font-mono', truncate && 'truncate max-w-[300px]')}>
        {String(value)}
      </span>
    </div>
  );
}

function SecurityMetadataView({ metadata, action }: { metadata: Record<string, unknown>; action: string }) {
  if (action === 'security.token_rejected') {
    return (
      <div className="space-y-2 text-xs">
        <div className="space-y-1.5">
          <MetaField label="Algorithm attempted" value={metadata.tokenAlg} mono />
          <MetaField label="IP Address" value={metadata.ip} mono />
          <MetaField label="User Agent" value={metadata.userAgent} mono truncate />
        </div>
        <p className="text-content-tertiary text-2xs pt-1 border-t border-edge">
          This attempt was automatically blocked. No action is required.
        </p>
      </div>
    );
  }

  if (action === 'security.sessions_cleared') {
    return (
      <div className="space-y-1.5 text-xs">
        <p className="text-content-secondary">All active sessions were signed out.</p>
        <MetaField label="Reason" value={metadata.reason} />
      </div>
    );
  }

  if (action === 'security.token_invalidated') {
    return (
      <div className="space-y-1.5 text-xs">
        <p className="text-content-secondary">A token was rejected because sessions were invalidated.</p>
        <MetaField label="Reason" value={metadata.reason} mono />
      </div>
    );
  }

  if (action === 'security.session_revoked') {
    return (
      <div className="space-y-1.5 text-xs">
        <p className="text-content-secondary">An individual session was revoked.</p>
        <MetaField label="Reason" value={metadata.reason} />
      </div>
    );
  }

  return null;
}

export function AuditDiffView({ metadata, action }: AuditDiffViewProps) {
  if (action?.startsWith('security.')) {
    const securityView = SecurityMetadataView({ metadata, action });
    if (securityView) return securityView;
  }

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
