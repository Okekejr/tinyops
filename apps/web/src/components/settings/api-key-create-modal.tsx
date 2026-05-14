'use client';

import { useState } from 'react';
import { Copy, Check, Download } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogBody, DialogFooter, DialogClose } from '@/components/ui/dialog';
import { useCreateApiKey } from '@/hooks/use-api-keys';
import { cn } from '@/lib/utils';
import { toast } from 'sonner';

const SCOPES = [
  { value: 'read', label: 'Read Only', description: 'List rules, view executions, check integration status', variant: 'default', badge: null },
  { value: 'write', label: 'Read + Write', description: 'Create rules (always shadow mode), update rules, test, validate YAML', variant: 'accent', badge: 'Recommended for MCP' },
  { value: 'admin', label: 'Full Access', description: 'Full org control including team and billing. Not recommended for MCP.', variant: 'warning', badge: null },
] as const;

const EXPIRY_OPTIONS = [
  { value: 30, label: '30 days' },
  { value: 60, label: '60 days' },
  { value: 90, label: '90 days' },
  { value: null, label: 'Never' },
];

interface Props {
  onClose: () => void;
  onCreated: () => void;
}

export function ApiKeyCreateModal({ onClose, onCreated }: Props) {
  const [step, setStep] = useState<'form' | 'reveal'>('form');
  const [name, setName] = useState('');
  const [description, setDescription] = useState('');
  const [scope, setScope] = useState('write');
  const [expiresInDays, setExpiresInDays] = useState<number | null>(90);
  const { create, creating, createdKey } = useCreateApiKey();
  const [copied, setCopied] = useState(false);
  const [doneCountdown, setDoneCountdown] = useState(3);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!name.trim()) return;
    await create({ name: name.trim(), description: description.trim() || undefined, scope, expiresInDays });
    setStep('reveal');
    let count = 3;
    const timer = setInterval(() => {
      count--;
      setDoneCountdown(count);
      if (count <= 0) clearInterval(timer);
    }, 1000);
  };

  const handleCopy = () => {
    if (createdKey) {
      navigator.clipboard.writeText(createdKey);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    }
  };

  const handleDownload = () => {
    if (!createdKey) return;
    const content = `# TinyOps API Key - ${name}\n# Created: ${new Date().toISOString()}\n# Scope: ${scope}\n# DELETE THIS FILE after copying the key to your MCP config\nTINYOPS_API_KEY=${createdKey}\n`;
    const blob = new Blob([content], { type: 'text/plain' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = '.env.local.tinyops';
    a.click();
    URL.revokeObjectURL(url);
  };

  const handleDone = () => {
    if (!copied) {
      toast.warning('Make sure you copied the key — it will not be shown again.');
    }
    onCreated();
  };

  return (
    <Dialog open onClose={step === 'reveal' ? () => {} : onClose}>
      <DialogContent size="md">
        <DialogHeader>
          <DialogTitle>{step === 'form' ? 'Create API Key' : 'Key Created'}</DialogTitle>
          {step === 'form' && <DialogClose onClose={onClose} />}
        </DialogHeader>

        {step === 'form' ? (
          <form onSubmit={handleSubmit}>
            <DialogBody>
              <div className="space-y-4">
                <div>
                  <label className="text-xs font-medium text-content-secondary block mb-1.5">Name</label>
                  <input
                    type="text"
                    value={name}
                    onChange={e => setName(e.target.value)}
                    placeholder="e.g. MCP Server, CI Pipeline"
                    className="w-full h-9 px-3 rounded-lg bg-surface-secondary border border-edge text-sm text-content-primary placeholder:text-content-tertiary focus:outline-none focus:ring-1 focus:ring-accent"
                    maxLength={100}
                    required
                    autoFocus
                  />
                </div>

                <div>
                  <label className="text-xs font-medium text-content-secondary block mb-1.5">Description (optional)</label>
                  <input
                    type="text"
                    value={description}
                    onChange={e => setDescription(e.target.value)}
                    placeholder="What will this key be used for?"
                    className="w-full h-9 px-3 rounded-lg bg-surface-secondary border border-edge text-sm text-content-primary placeholder:text-content-tertiary focus:outline-none focus:ring-1 focus:ring-accent"
                    maxLength={500}
                  />
                </div>

                <div>
                  <label className="text-xs font-medium text-content-secondary block mb-2">Scope</label>
                  <div className="space-y-2">
                    {SCOPES.map(s => (
                      <button
                        key={s.value}
                        type="button"
                        onClick={() => setScope(s.value)}
                        className={cn(
                          'w-full text-left rounded-lg border p-3 transition-colors',
                          scope === s.value
                            ? s.variant === 'accent' ? 'border-accent bg-accent/5' : s.variant === 'warning' ? 'border-warning bg-warning/5' : 'border-content-tertiary bg-surface-secondary'
                            : 'border-edge hover:border-content-tertiary',
                        )}
                      >
                        <div className="flex items-center gap-2">
                          <span className="text-sm font-medium text-content-primary">{s.label}</span>
                          {s.badge && (
                            <span className="text-2xs font-medium text-accent bg-accent/10 px-1.5 py-0.5 rounded">{s.badge}</span>
                          )}
                        </div>
                        <p className="text-xs text-content-tertiary mt-0.5">{s.description}</p>
                      </button>
                    ))}
                  </div>
                </div>

                <div>
                  <label className="text-xs font-medium text-content-secondary block mb-1.5">Expiration</label>
                  <select
                    value={expiresInDays ?? 'never'}
                    onChange={e => setExpiresInDays(e.target.value === 'never' ? null : Number(e.target.value))}
                    className="w-full h-9 px-3 rounded-lg bg-surface-secondary border border-edge text-sm text-content-primary focus:outline-none focus:ring-1 focus:ring-accent"
                  >
                    {EXPIRY_OPTIONS.map(opt => (
                      <option key={String(opt.value)} value={opt.value ?? 'never'}>{opt.label}</option>
                    ))}
                  </select>
                  {expiresInDays === null && (
                    <p className="text-2xs text-content-tertiary mt-1">Keys without expiration are less secure. Consider 90 days.</p>
                  )}
                </div>
              </div>
            </DialogBody>
            <DialogFooter>
              <Button variant="secondary" size="sm" onClick={onClose} type="button">Cancel</Button>
              <Button size="sm" loading={creating} type="submit" disabled={!name.trim()}>Create key</Button>
            </DialogFooter>
          </form>
        ) : (
          <>
            <DialogBody>
              <div className="space-y-3">
                <div className="rounded-lg border border-warning/30 bg-warning/5 p-3">
                  <p className="text-xs text-warning font-medium">This key will not be shown again. Store it securely.</p>
                </div>
                <div className="relative">
                  <code className="block w-full p-3 rounded-lg bg-surface-secondary border border-edge text-xs font-mono break-all select-all">
                    {createdKey}
                  </code>
                </div>
                <div className="flex gap-2">
                  <Button size="sm" className="flex-1" onClick={handleCopy} leftIcon={copied ? <Check className="h-3.5 w-3.5" /> : <Copy className="h-3.5 w-3.5" />}>
                    {copied ? 'Copied!' : 'Copy to clipboard'}
                  </Button>
                  <Button variant="secondary" size="sm" onClick={handleDownload} leftIcon={<Download className="h-3.5 w-3.5" />}>
                    .env file
                  </Button>
                </div>
                <p className="text-2xs text-content-tertiary">Delete the .env file after pasting the key into your MCP settings.</p>
              </div>
            </DialogBody>
            <DialogFooter>
              <Button size="sm" disabled={doneCountdown > 0} onClick={handleDone}>
                {doneCountdown > 0 ? `Copy your key first (${doneCountdown}s)` : 'Done'}
              </Button>
            </DialogFooter>
          </>
        )}
      </DialogContent>
    </Dialog>
  );
}
