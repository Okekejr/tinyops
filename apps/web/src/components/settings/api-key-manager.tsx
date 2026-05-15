'use client';

import { useState } from 'react';
import { Key, Plus, MoreVertical, Copy, Check, RotateCcw, Trash2 } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { useApiKeys, useRevokeApiKey, useRotateApiKey } from '@/hooks/use-api-keys';
import { ApiKeyCreateModal } from '@/components/settings/api-key-create-modal';
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogBody, DialogFooter, DialogClose } from '@/components/ui/dialog';
import { cn } from '@/lib/utils';
import { toast } from 'sonner';

const SCOPE_LABELS: Record<string, { label: string; className: string }> = {
  read: { label: 'Read', className: 'bg-surface-secondary text-content-secondary' },
  write: { label: 'Write', className: 'bg-accent/10 text-accent' },
  admin: { label: 'Admin', className: 'bg-warning/10 text-warning' },
};

function formatRelativeTime(dateStr: string | null): string {
  if (!dateStr) return 'Never';
  const d = new Date(dateStr);
  const now = Date.now();
  const diff = now - d.getTime();
  if (diff < 60_000) return 'Just now';
  if (diff < 3_600_000) return `${Math.floor(diff / 60_000)}m ago`;
  if (diff < 86_400_000) return `${Math.floor(diff / 3_600_000)}h ago`;
  return `${Math.floor(diff / 86_400_000)}d ago`;
}

export function ApiKeyManager() {
  const { data: keys, loading, error, retry, setData } = useApiKeys();
  const [showCreate, setShowCreate] = useState(false);
  const [showRevoked, setShowRevoked] = useState(false);
  const [revokeTarget, setRevokeTarget] = useState<{ id: string; name: string } | null>(null);
  const [rotateTarget, setRotateTarget] = useState<{ id: string; name: string } | null>(null);
  const [menuOpen, setMenuOpen] = useState<string | null>(null);
  const { revoke, revoking } = useRevokeApiKey();
  const { rotate, rotating, rotatedKey, clearKey: clearRotatedKey } = useRotateApiKey();
  const [copied, setCopied] = useState<string | null>(null);

  const activeKeys = keys?.filter(k => !k.revokedAt) ?? [];
  const revokedKeys = keys?.filter(k => k.revokedAt) ?? [];

  const handleCopy = (text: string, id: string) => {
    navigator.clipboard.writeText(text);
    setCopied(id);
    setTimeout(() => setCopied(null), 2000);
  };

  const handleRevoke = async () => {
    if (!revokeTarget) return;
    await revoke(revokeTarget.id);
    setData(prev => prev?.map(k => k.id === revokeTarget.id ? { ...k, revokedAt: new Date().toISOString() } : k) ?? null);
    setRevokeTarget(null);
    toast.success('API key revoked');
  };

  const handleRotate = async () => {
    if (!rotateTarget) return;
    const result = await rotate(rotateTarget.id);
    if (result) {
      setData(prev => prev?.map(k => k.id === rotateTarget.id ? { ...k, prefix: result.prefix } : k) ?? null);
    }
  };

  const handleCreated = () => {
    setShowCreate(false);
    void retry();
  };

  if (loading) {
    return (
      <div className="space-y-4" aria-live="polite">
        <div className="flex items-center justify-between">
          <h3 className="text-sm font-medium text-content-primary">API Keys</h3>
        </div>
        <div className="space-y-2">
          {[1, 2, 3].map(i => (
            <div key={i} className="h-14 rounded-lg bg-surface-secondary animate-pulse" />
          ))}
        </div>
      </div>
    );
  }

  if (error) {
    return (
      <div className="space-y-4">
        <h3 className="text-sm font-medium text-content-primary">API Keys</h3>
        <div className="rounded-lg border border-edge p-4 text-center">
          <p className="text-sm text-content-secondary mb-2">Failed to load API keys</p>
          <Button variant="secondary" size="sm" onClick={retry}>Retry</Button>
        </div>
      </div>
    );
  }

  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between">
        <h3 className="text-sm font-medium text-content-primary">API Keys</h3>
        <Button size="sm" onClick={() => setShowCreate(true)} leftIcon={<Plus className="h-3.5 w-3.5" />}>
          Create key
        </Button>
      </div>

      {activeKeys.length === 0 ? (
        <div className="rounded-lg border border-edge border-dashed p-6 text-center">
          <Key className="h-6 w-6 text-content-tertiary mx-auto mb-2" />
          <p className="text-sm text-content-secondary mb-1">No API keys yet</p>
          <p className="text-xs text-content-tertiary">Create one to connect AI agents via MCP.</p>
        </div>
      ) : (
        <div className="rounded-lg border border-edge overflow-visible">
          <div className="grid grid-cols-[1fr,100px,80px,100px,40px] gap-2 px-4 py-2 text-2xs font-medium text-content-tertiary uppercase tracking-wider bg-surface-secondary/50 border-b border-edge rounded-t-lg">
            <span>Name</span>
            <span>Scope</span>
            <span>Expires</span>
            <span>Last used</span>
            <span />
          </div>
          {activeKeys.map(key => (
            <div key={key.id} className="grid grid-cols-[1fr,100px,80px,100px,40px] gap-2 items-center px-4 py-3 border-b border-edge/50 last:border-0">
              <div className="min-w-0">
                <p className="text-sm text-content-primary font-medium truncate">{key.name}</p>
                <code className="text-2xs font-mono text-content-tertiary">{key.prefix}...</code>
              </div>
              <span className={cn('inline-flex items-center justify-center rounded-full px-2 py-0.5 text-2xs font-medium w-fit', SCOPE_LABELS[key.scope]?.className)}>
                {SCOPE_LABELS[key.scope]?.label ?? key.scope}
              </span>
              <span className="text-xs text-content-tertiary">
                {key.expiresAt ? formatRelativeTime(key.expiresAt) : 'Never'}
              </span>
              <span className="text-xs text-content-tertiary" title={key.lastUsedAt ?? undefined}>
                {formatRelativeTime(key.lastUsedAt)}
              </span>
              <div className="relative">
                <button
                  onClick={() => setMenuOpen(menuOpen === key.id ? null : key.id)}
                  className="p-1 rounded hover:bg-surface-secondary transition-colors"
                  aria-label="Key options"
                >
                  <MoreVertical className="h-3.5 w-3.5 text-content-tertiary" />
                </button>
                {menuOpen === key.id && (
                  <>
                    <div className="fixed inset-0 z-10" onClick={() => setMenuOpen(null)} />
                    <div className="absolute right-0 top-full mt-1 z-20 w-40 rounded-lg border border-edge bg-bg-elevated shadow-lg py-1">
                      <button
                        className="w-full flex items-center gap-2 px-3 py-1.5 text-xs text-content-secondary hover:bg-surface-secondary"
                        onClick={() => { handleCopy(key.id, key.id); setMenuOpen(null); }}
                      >
                        {copied === key.id ? <Check className="h-3 w-3 text-success" /> : <Copy className="h-3 w-3" />}
                        Copy ID
                      </button>
                      <button
                        className="w-full flex items-center gap-2 px-3 py-1.5 text-xs text-content-secondary hover:bg-surface-secondary"
                        onClick={() => { setRotateTarget({ id: key.id, name: key.name }); setMenuOpen(null); }}
                      >
                        <RotateCcw className="h-3 w-3" /> Rotate
                      </button>
                      <button
                        className="w-full flex items-center gap-2 px-3 py-1.5 text-xs text-danger hover:bg-surface-secondary"
                        onClick={() => { setRevokeTarget({ id: key.id, name: key.name }); setMenuOpen(null); }}
                      >
                        <Trash2 className="h-3 w-3" /> Revoke
                      </button>
                    </div>
                  </>
                )}
              </div>
            </div>
          ))}
        </div>
      )}

      {revokedKeys.length > 0 && (
        <button
          onClick={() => setShowRevoked(!showRevoked)}
          className="text-xs text-content-tertiary hover:text-content-secondary transition-colors"
        >
          {showRevoked ? 'Hide' : 'Show'} revoked ({revokedKeys.length})
        </button>
      )}

      {showRevoked && revokedKeys.length > 0 && (
        <div className="rounded-lg border border-edge overflow-hidden opacity-60">
          {revokedKeys.map(key => (
            <div key={key.id} className="flex items-center gap-3 px-4 py-2.5 border-b border-edge/50 last:border-0">
              <div className="min-w-0 flex-1">
                <p className="text-xs text-content-tertiary truncate">{key.name}</p>
                <code className="text-2xs font-mono text-content-tertiary">{key.prefix}...</code>
              </div>
              <span className="text-2xs text-content-tertiary">Revoked {formatRelativeTime(key.revokedAt)}</span>
            </div>
          ))}
        </div>
      )}

      {showCreate && (
        <ApiKeyCreateModal onClose={() => setShowCreate(false)} onCreated={handleCreated} />
      )}

      {/* Revoke confirmation */}
      <Dialog open={!!revokeTarget} onClose={() => setRevokeTarget(null)}>
        <DialogContent size="sm">
          <DialogHeader>
            <DialogTitle>Revoke API Key</DialogTitle>
            <DialogClose onClose={() => setRevokeTarget(null)} />
          </DialogHeader>
          <DialogBody>
            <p className="text-sm text-content-secondary">
              Are you sure you want to revoke <strong>{revokeTarget?.name}</strong>? This action cannot be undone. Any MCP clients using this key will immediately lose access.
            </p>
          </DialogBody>
          <DialogFooter>
            <Button variant="secondary" size="sm" onClick={() => setRevokeTarget(null)}>Cancel</Button>
            <Button variant="danger" size="sm" loading={revoking} onClick={handleRevoke}>Revoke key</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Rotate confirmation / reveal */}
      <Dialog open={!!rotateTarget} onClose={() => { setRotateTarget(null); clearRotatedKey(); }}>
        <DialogContent size="sm">
          <DialogHeader>
            <DialogTitle>{rotatedKey ? 'New Key Generated' : 'Rotate API Key'}</DialogTitle>
            <DialogClose onClose={() => { setRotateTarget(null); clearRotatedKey(); }} />
          </DialogHeader>
          <DialogBody>
            {rotatedKey ? (
              <div className="space-y-3">
                <p className="text-xs text-warning">This key will not be shown again. Copy it now.</p>
                <div className="relative">
                  <code className="block w-full p-3 rounded-lg bg-surface-secondary border border-edge text-xs font-mono break-all">{rotatedKey}</code>
                  <button
                    onClick={() => handleCopy(rotatedKey, 'rotated')}
                    className="absolute top-2 right-2 p-1 rounded hover:bg-surface-secondary"
                  >
                    {copied === 'rotated' ? <Check className="h-3.5 w-3.5 text-success" /> : <Copy className="h-3.5 w-3.5 text-content-tertiary" />}
                  </button>
                </div>
              </div>
            ) : (
              <p className="text-sm text-content-secondary">
                Rotating <strong>{rotateTarget?.name}</strong> will generate a new key and invalidate the old one immediately.
              </p>
            )}
          </DialogBody>
          <DialogFooter>
            {rotatedKey ? (
              <Button size="sm" onClick={() => { setRotateTarget(null); clearRotatedKey(); }}>Done</Button>
            ) : (
              <>
                <Button variant="secondary" size="sm" onClick={() => { setRotateTarget(null); clearRotatedKey(); }}>Cancel</Button>
                <Button size="sm" loading={rotating} onClick={handleRotate}>Rotate key</Button>
              </>
            )}
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
