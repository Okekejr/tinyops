'use client';

import { useState } from 'react';
import { motion, AnimatePresence } from 'framer-motion';
import { Plus, Copy, Check, RotateCw, Trash2, AlertTriangle, Key, X } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { ConfirmationModal } from '@/components/ui/confirmation-modal';
import { toast } from 'sonner';
import { cn } from '@/lib/utils';

interface ApiKey {
  id: string;
  name: string;
  prefix: string;
  scope: 'read' | 'write' | 'admin';
  createdAt: string;
  expiresAt: string | null;
  lastUsed: string | null;
}

const MOCK_KEYS: ApiKey[] = [];

const SCOPE_OPTIONS = [
  { value: 'read', label: 'Read', description: 'View rules, logs, and settings' },
  { value: 'write', label: 'Write', description: 'Create and modify rules, trigger actions' },
  { value: 'admin', label: 'Admin', description: 'Full access including team and billing' },
];

const EXPIRY_OPTIONS = [
  { value: '30', label: '30 days' },
  { value: '90', label: '90 days' },
  { value: '365', label: '1 year' },
  { value: 'never', label: 'Never' },
];

function GenerateKeyModal({ onClose, onGenerate }: { onClose: () => void; onGenerate: (key: ApiKey) => void }) {
  const [name, setName] = useState('');
  const [scope, setScope] = useState('read');
  const [expiry, setExpiry] = useState('90');
  const [generatedKey, setGeneratedKey] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  const [confirmed, setConfirmed] = useState(false);

  const handleGenerate = () => {
    const mockKey = `sk_live_${Array.from({ length: 32 }, () => 'abcdefghijklmnopqrstuvwxyz0123456789'[Math.floor(Math.random() * 36)]).join('')}`;
    setGeneratedKey(mockKey);
    toast('API key management is coming soon. Your request has been noted.');
  };

  const handleCopy = () => {
    if (generatedKey) {
      navigator.clipboard.writeText(generatedKey);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    }
  };

  const handleConfirm = () => {
    setConfirmed(true);
    const newKey: ApiKey = {
      id: crypto.randomUUID(),
      name,
      prefix: (generatedKey?.slice(0, 12) ?? '') + '...' + (generatedKey?.slice(-4) ?? ''),
      scope: scope as ApiKey['scope'],
      createdAt: new Date().toLocaleDateString('en-US', { month: 'short', day: 'numeric' }),
      expiresAt: expiry === 'never' ? null : `${expiry} days`,
      lastUsed: null,
    };
    onGenerate(newKey);
    onClose();
  };

  return (
    <motion.div
      initial={{ opacity: 0 }}
      animate={{ opacity: 1 }}
      exit={{ opacity: 0 }}
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 backdrop-blur-sm"
      onClick={onClose}
    >
      <motion.div
        initial={{ scale: 0.95, opacity: 0 }}
        animate={{ scale: 1, opacity: 1 }}
        exit={{ scale: 0.95, opacity: 0 }}
        transition={{ type: 'spring', bounce: 0.15, duration: 0.3 }}
        className="w-full max-w-md rounded-xl border border-edge bg-surface-secondary p-6"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between mb-5">
          <h3 className="text-sm font-semibold text-content-primary">Generate API Key</h3>
          <button onClick={onClose} className="flex h-7 w-7 items-center justify-center rounded-lg hover:bg-surface-tertiary transition-colors">
            <X className="h-4 w-4 text-content-tertiary" />
          </button>
        </div>

        {generatedKey ? (
          <div className="space-y-4">
            <div className="rounded-lg border border-warning/30 bg-warning/5 p-3">
              <p className="text-xs font-medium text-warning mb-2">This key will only be shown once. Copy it now.</p>
              <div className="flex items-center gap-2">
                <code className="flex-1 text-xs font-mono text-content-primary bg-surface-primary rounded px-2 py-1.5 break-all select-all">
                  {generatedKey}
                </code>
                <button onClick={handleCopy} className="shrink-0 p-1.5 rounded-md hover:bg-surface-tertiary transition-colors">
                  {copied ? <Check className="h-3.5 w-3.5 text-success" /> : <Copy className="h-3.5 w-3.5 text-content-tertiary" />}
                </button>
              </div>
            </div>
            <Button size="md" className="w-full" onClick={handleConfirm} disabled={confirmed}>
              I&apos;ve copied this key
            </Button>
            <a
              href="https://docs.tinyops.cc/api/authentication"
              target="_blank"
              rel="noopener noreferrer"
              className="block text-center text-2xs text-accent hover:underline"
            >
              API documentation →
            </a>
          </div>
        ) : (
          <div className="space-y-4">
            <div className="space-y-1.5">
              <label className="text-xs font-medium text-content-secondary">Name</label>
              <input
                type="text"
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder="e.g., CI/CD Pipeline"
                className="w-full h-9 px-3 rounded-lg bg-surface-primary border border-edge text-sm text-content-primary placeholder:text-content-tertiary focus:outline-none focus:ring-2 focus:ring-accent/30 focus:border-accent/40 transition-all"
                autoFocus
              />
            </div>

            <div className="space-y-1.5">
              <label className="text-xs font-medium text-content-secondary">Scope</label>
              <div className="space-y-1.5">
                {SCOPE_OPTIONS.map((opt) => (
                  <label
                    key={opt.value}
                    className={cn(
                      'flex items-start gap-3 rounded-lg border p-3 cursor-pointer transition-colors',
                      scope === opt.value ? 'border-accent/40 bg-accent/[0.03]' : 'border-edge hover:border-edge-secondary',
                    )}
                  >
                    <input type="radio" name="scope" value={opt.value} checked={scope === opt.value} onChange={(e) => setScope(e.target.value)} className="mt-0.5 accent-accent" />
                    <div>
                      <p className="text-xs font-medium text-content-primary">{opt.label}</p>
                      <p className="text-2xs text-content-tertiary">{opt.description}</p>
                    </div>
                  </label>
                ))}
              </div>
            </div>

            <div className="space-y-1.5">
              <label className="text-xs font-medium text-content-secondary">Expiry</label>
              <select
                value={expiry}
                onChange={(e) => setExpiry(e.target.value)}
                className="w-full h-9 px-3 rounded-lg bg-surface-primary border border-edge text-sm text-content-primary focus:outline-none focus:ring-2 focus:ring-accent/30"
              >
                {EXPIRY_OPTIONS.map((opt) => (
                  <option key={opt.value} value={opt.value}>{opt.label}</option>
                ))}
              </select>
            </div>

            <Button size="md" className="w-full" onClick={handleGenerate} disabled={!name.trim()}>
              Generate Key
            </Button>
          </div>
        )}
      </motion.div>
    </motion.div>
  );
}

export function ApiKeyManager() {
  const [keys, setKeys] = useState<ApiKey[]>(MOCK_KEYS);
  const [showGenerate, setShowGenerate] = useState(false);
  const [confirmAction, setConfirmAction] = useState<{ type: 'rotate' | 'revoke'; keyId: string; keyName: string } | null>(null);

  const handleRotateClick = (keyId: string) => {
    const key = keys.find((k) => k.id === keyId);
    setConfirmAction({ type: 'rotate', keyId, keyName: key?.name ?? '' });
  };

  const handleRevokeClick = (keyId: string) => {
    const key = keys.find((k) => k.id === keyId);
    setConfirmAction({ type: 'revoke', keyId, keyName: key?.name ?? '' });
  };

  const handleConfirmAction = () => {
    if (!confirmAction) return;
    if (confirmAction.type === 'rotate') {
      toast('API key management is coming soon. Your request has been noted.');
    } else {
      setKeys((prev) => prev.filter((k) => k.id !== confirmAction.keyId));
      toast('API key management is coming soon. Your request has been noted.');
    }
    setConfirmAction(null);
  };

  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between">
        <h3 className="text-sm font-medium text-content-primary">API Keys</h3>
        <Button size="sm" onClick={() => setShowGenerate(true)}>
          <Plus className="h-3.5 w-3.5" />
          Generate New Key
        </Button>
      </div>

      {keys.length === 0 ? (
        <div className="rounded-xl border border-dashed border-edge bg-surface-secondary/30 p-8 text-center">
          <Key className="h-7 w-7 text-content-tertiary mx-auto mb-3" />
          <p className="text-sm font-medium text-content-primary mb-1">No API keys yet</p>
          <p className="text-xs text-content-tertiary mb-4">Generate one to integrate TinyOps with your CI/CD pipeline.</p>
          <Button size="sm" onClick={() => setShowGenerate(true)}>Generate Key</Button>
        </div>
      ) : (
        <div className="rounded-xl border border-edge overflow-hidden">
          <div className="grid grid-cols-[1fr,150px,80px,90px,80px,72px] gap-2 px-4 py-2 text-2xs font-medium text-content-tertiary uppercase tracking-wider bg-surface-secondary/50 border-b border-edge">
            <span>Name</span>
            <span>Key</span>
            <span>Scope</span>
            <span>Created</span>
            <span>Expires</span>
            <span className="text-right">Actions</span>
          </div>
          {keys.map((key) => (
            <div key={key.id} className="grid grid-cols-[1fr,150px,80px,90px,80px,72px] gap-2 items-center px-4 py-3 border-b border-edge/50 last:border-0 hover:bg-surface-secondary/30 transition-colors">
              <span className="text-sm text-content-primary font-medium truncate">{key.name}</span>
              <code className="text-xs font-mono text-content-tertiary truncate">{key.prefix}</code>
              <Badge variant={key.scope === 'admin' ? 'warning' : key.scope === 'write' ? 'accent' : 'default'} className="capitalize w-fit">
                {key.scope}
              </Badge>
              <span className="text-xs text-content-tertiary">{key.createdAt}</span>
              <span className="text-xs text-content-tertiary">{key.expiresAt ?? 'Never'}</span>
              <div className="flex items-center justify-end gap-1">
                <button
                  onClick={() => handleRotateClick(key.id)}
                  className="p-1 rounded-md text-content-tertiary hover:text-content-secondary hover:bg-surface-tertiary transition-colors"
                  aria-label={`Rotate key ${key.name}`}
                >
                  <RotateCw className="h-3.5 w-3.5" />
                </button>
                <button
                  onClick={() => handleRevokeClick(key.id)}
                  className="p-1 rounded-md text-content-tertiary hover:text-danger hover:bg-danger/5 transition-colors"
                  aria-label={`Revoke key ${key.name}`}
                >
                  <Trash2 className="h-3.5 w-3.5" />
                </button>
              </div>
            </div>
          ))}
        </div>
      )}

      <ConfirmationModal
        open={!!confirmAction}
        onConfirm={handleConfirmAction}
        onCancel={() => setConfirmAction(null)}
        title={
          confirmAction?.type === 'rotate'
            ? 'Rotate API key?'
            : 'Revoke API key?'
        }
        description={
          confirmAction?.type === 'rotate'
            ? 'The current key will stop working immediately. Any services using it will lose access.'
            : 'This cannot be undone. Any services using this key will lose access.'
        }
        confirmLabel={confirmAction?.type === 'rotate' ? 'Rotate key' : 'Revoke key'}
        confirmingLabel={confirmAction?.type === 'rotate' ? 'Rotating...' : 'Revoking...'}
      />

      <AnimatePresence>
        {showGenerate && (
          <GenerateKeyModal
            onClose={() => setShowGenerate(false)}
            onGenerate={(newKey) => setKeys((prev) => [newKey, ...prev])}
          />
        )}
      </AnimatePresence>
    </div>
  );
}
