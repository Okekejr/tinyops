'use client';

import { useState, useEffect, useCallback } from 'react';
import { Eye, EyeOff, RotateCcw, Trash2, ExternalLink, Loader2 } from 'lucide-react';
import { motion, AnimatePresence } from 'framer-motion';
import { Button } from '@/components/ui/button';
import { CopyButton } from '@/components/ui/copy-button';
import { toast } from 'sonner';
import { showErrorToast } from '@/lib/error-toast';
import { cn } from '@/lib/utils';
import { logger } from '@/lib/logger';
import { apiClient } from '@/lib/api-client';
import type { PolicyWebhookStatus, PolicyWebhookDelivery } from '@tinyops/shared';

interface Props {
  status: PolicyWebhookStatus;
  onOpenWizard: (step?: number) => void;
  onStatusChange: () => void;
  onShowActivity?: () => void;
}

const STATUS_COLORS = {
  healthy: 'bg-success',
  degraded: 'bg-warning',
  inactive: 'bg-danger',
};

function StatusPulse({ variant }: { variant: 'healthy' | 'degraded' | 'inactive' }) {
  return (
    <span className="relative flex h-2.5 w-2.5">
      <span className={cn('absolute inset-0 rounded-full animate-ping opacity-40', STATUS_COLORS[variant])} />
      <span className={cn('relative inline-flex h-2.5 w-2.5 rounded-full', STATUS_COLORS[variant])} />
    </span>
  );
}

export function PolicyWebhookConfig({ status, onOpenWizard, onStatusChange, onShowActivity }: Props) {
  const [secretVisible, setSecretVisible] = useState(false);
  const [secretValue, setSecretValue] = useState<string | null>(null);
  const [loadingSecret, setLoadingSecret] = useState(false);
  const [showRotate, setShowRotate] = useState(false);
  const [rotating, setRotating] = useState(false);
  const [gracePeriodHours, setGracePeriodHours] = useState(24);
  const [showDisable, setShowDisable] = useState(false);
  const [disableConfirm, setDisableConfirm] = useState('');
  const [disabling, setDisabling] = useState(false);
  const [recentDeliveries, setRecentDeliveries] = useState<PolicyWebhookDelivery[]>([]);

  useEffect(() => {
    apiClient.getPolicyWebhookDeliveries(3, 0)
      .then((res) => setRecentDeliveries(res.data))
      .catch((err) => { logger.error('Failed to load recent deliveries', { err }); });
  }, []);

  const handleReveal = async () => {
    if (secretVisible) {
      setSecretVisible(false);
      return;
    }
    if (secretValue) {
      setSecretVisible(true);
      return;
    }
    setLoadingSecret(true);
    try {
      const res = await apiClient.getPolicyWebhookSecret();
      setSecretValue(res.secret);
      setSecretVisible(true);
    } catch (err) {
      showErrorToast(err);
    } finally {
      setLoadingSecret(false);
    }
  };

  const handleRotate = async () => {
    setRotating(true);
    try {
      const result = await apiClient.rotatePolicyWebhookSecret(gracePeriodHours);
      setSecretValue(result.newSecret);
      setSecretVisible(true);
      setShowRotate(false);
      toast.success('Secret rotated. Update your GitHub webhook settings within the grace period.');
      onStatusChange();
    } catch (err) {
      showErrorToast(err);
    } finally {
      setRotating(false);
    }
  };

  const handleDisable = async () => {
    setDisabling(true);
    try {
      await apiClient.deletePolicyWebhookSecret();
      toast('Signature verification disabled.');
      onStatusChange();
    } catch (err) {
      showErrorToast(err);
    } finally {
      setDisabling(false);
      setShowDisable(false);
      setDisableConfirm('');
    }
  };

  const healthVariant = status.stats.failed > 0 ? 'degraded' : status.lastDeliveryAt ? 'healthy' : 'inactive';
  const healthLabel = healthVariant === 'healthy' ? 'Connected' : healthVariant === 'degraded' ? 'Signature errors' : 'No activity';

  const relativeTime = (iso: string) => {
    const diff = Date.now() - new Date(iso).getTime();
    const mins = Math.floor(diff / 60000);
    if (mins < 1) return 'just now';
    if (mins < 60) return `${mins}m ago`;
    const hours = Math.floor(mins / 60);
    if (hours < 24) return `${hours}h ago`;
    return `${Math.floor(hours / 24)}d ago`;
  };

  return (
    <div className="space-y-6">
      <div className="rounded-xl border border-edge bg-surface-secondary/30 p-5 space-y-5">
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-2.5">
            <StatusPulse variant={healthVariant} />
            <span className="text-sm font-medium text-content-primary">{healthLabel}</span>
            {status.lastDeliveryAt && (
              <span className="text-xs text-content-tertiary">
                Last delivery {relativeTime(status.lastDeliveryAt)}
              </span>
            )}
          </div>
          <span className="text-xs text-content-tertiary">
            {status.stats.total} deliveries this week
          </span>
        </div>

        <div className="space-y-1.5">
          <label className="text-2xs font-medium text-content-tertiary uppercase tracking-wider">Endpoint URL</label>
          <div className="flex items-center gap-2">
            <code className="flex-1 h-9 flex items-center px-3 rounded-lg bg-surface-secondary border border-edge text-xs font-mono text-content-secondary overflow-x-auto whitespace-nowrap">
              {status.webhookUrl}
            </code>
            <CopyButton value={status.webhookUrl} label="Copy webhook URL" />
          </div>
        </div>

        <div className="space-y-1.5">
          <label className="text-2xs font-medium text-content-tertiary uppercase tracking-wider">Signing Secret</label>
          <div className="flex items-center gap-2">
            <code className="flex-1 h-9 flex items-center px-3 rounded-lg bg-surface-secondary border border-edge text-xs font-mono text-content-secondary">
              {secretVisible && secretValue ? secretValue : '•'.repeat(32)}
            </code>
            <Button
              variant="secondary"
              size="sm"
              onClick={handleReveal}
              disabled={loadingSecret}
              aria-label={secretVisible ? 'Hide secret' : 'Show secret'}
            >
              {loadingSecret ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
              ) : secretVisible ? (
                <EyeOff className="h-3.5 w-3.5" />
              ) : (
                <Eye className="h-3.5 w-3.5" />
              )}
            </Button>
            {secretValue && <CopyButton value={secretValue} label="Copy signing secret" />}
            <Button variant="ghost" size="sm" onClick={() => setShowRotate(true)} aria-label="Rotate secret">
              <RotateCcw className="h-3.5 w-3.5" />
            </Button>
            <Button variant="ghost" size="sm" onClick={() => setShowDisable(true)} aria-label="Disable verification" className="text-danger/60 hover:text-danger">
              <Trash2 className="h-3.5 w-3.5" />
            </Button>
          </div>
        </div>

        <AnimatePresence>
          {showRotate && (
            <motion.div
              initial={{ opacity: 0, height: 0 }}
              animate={{ opacity: 1, height: 'auto' }}
              exit={{ opacity: 0, height: 0 }}
              className="overflow-hidden"
            >
              <div className="rounded-lg border border-warning/30 bg-warning/5 px-4 py-3 space-y-3">
                <p className="text-xs font-medium text-content-primary">Rotate Signing Secret</p>
                <p className="text-xs text-content-secondary">
                  A new secret will be generated immediately. The current secret will remain valid for:
                </p>
                <div className="space-y-1.5">
                  {[
                    { value: 1, label: '1 hour', help: 'Use if you can update GitHub immediately' },
                    { value: 24, label: '24 hours', help: 'Standard window for most teams' },
                    { value: 72, label: '72 hours', help: 'Use if multiple people need to coordinate the change' },
                  ].map((opt) => (
                    <label
                      key={opt.value}
                      className={cn(
                        'flex items-start gap-2.5 rounded-lg border p-2.5 cursor-pointer transition-colors',
                        gracePeriodHours === opt.value ? 'border-accent/40 bg-accent/[0.03]' : 'border-edge hover:border-edge-secondary',
                      )}
                    >
                      <input
                        type="radio"
                        name="grace"
                        checked={gracePeriodHours === opt.value}
                        onChange={() => setGracePeriodHours(opt.value)}
                        className="mt-0.5 accent-accent"
                      />
                      <div>
                        <p className="text-xs font-medium text-content-primary">
                          {opt.label} {opt.value === 24 && <span className="text-content-tertiary">(recommended)</span>}
                        </p>
                        <p className="text-2xs text-content-tertiary">{opt.help}</p>
                      </div>
                    </label>
                  ))}
                </div>
                <div className="flex items-center gap-2">
                  <Button variant="ghost" size="sm" onClick={() => setShowRotate(false)}>Cancel</Button>
                  <Button variant="secondary" size="sm" onClick={handleRotate} disabled={rotating}>
                    {rotating ? 'Rotating...' : 'Rotate Secret'}
                  </Button>
                </div>
              </div>
            </motion.div>
          )}
        </AnimatePresence>

        <div className="flex items-center gap-3 pt-2 border-t border-edge">
          {onShowActivity && (
            <>
              <button
                onClick={onShowActivity}
                className="text-xs text-accent hover:underline"
              >
                View Activity Log
              </button>
              <span className="text-edge-secondary">&middot;</span>
            </>
          )}
          <button
            onClick={() => onOpenWizard(3)}
            className="text-xs text-content-tertiary hover:text-content-secondary"
          >
            Re-verify Setup
          </button>
          <span className="text-edge-secondary">&middot;</span>
          <button
            onClick={() => onOpenWizard(2)}
            className="text-xs text-content-tertiary hover:text-content-secondary"
          >
            GitHub Setup Guide
          </button>
        </div>
      </div>

      {recentDeliveries.length > 0 && (
        <div className="space-y-3">
          <h4 className="text-xs font-medium text-content-secondary">Recent Deliveries</h4>
          <div className="rounded-xl border border-edge overflow-hidden">
            {recentDeliveries.map((d) => (
              <div key={d.id} className="flex items-center gap-3 px-4 py-2.5 border-b border-edge/50 last:border-0 text-xs">
                <span className={cn(
                  'h-2 w-2 rounded-full shrink-0',
                  d.statusCode === 200 ? 'bg-success' : d.statusCode === 401 ? 'bg-danger' : 'bg-warning',
                )} />
                <span className="text-content-secondary font-mono">{d.statusCode}</span>
                <span className="text-content-primary truncate">{d.event}{d.action ? `.${d.action}` : ''}</span>
                {d.repo && <span className="text-content-tertiary truncate hidden sm:inline">{d.repo}</span>}
                <span className="text-content-tertiary ml-auto shrink-0">{relativeTime(d.receivedAt)}</span>
              </div>
            ))}
          </div>
        </div>
      )}

      <AnimatePresence>
        {showDisable && (
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 backdrop-blur-sm"
            onClick={() => setShowDisable(false)}
          >
            <motion.div
              initial={{ scale: 0.95, opacity: 0 }}
              animate={{ scale: 1, opacity: 1 }}
              exit={{ scale: 0.95, opacity: 0 }}
              transition={{ type: 'spring', bounce: 0.15, duration: 0.3 }}
              className="w-full max-w-md rounded-xl border border-edge bg-surface-secondary p-6"
              onClick={(e) => e.stopPropagation()}
            >
              <h3 className="text-sm font-semibold text-content-primary mb-3">Disable Webhook Signature Verification?</h3>
              <div className="rounded-lg bg-danger/5 border border-danger/20 p-3 mb-4">
                <p className="text-xs text-content-secondary">
                  This will delete your signing secret and accept all incoming webhooks without authentication.
                  Any caller will be able to trigger policy evaluations on your PRs. This action is owner-only and audit-logged.
                </p>
              </div>
              <div className="space-y-1.5 mb-4">
                <label className="text-xs font-medium text-content-secondary">
                  Type <span className="font-mono text-danger">disable</span> to confirm
                </label>
                <input
                  type="text"
                  value={disableConfirm}
                  onChange={(e) => setDisableConfirm(e.target.value)}
                  className="w-full h-9 px-3 rounded-lg bg-surface-primary border border-edge text-sm text-content-primary placeholder:text-content-tertiary focus:outline-none focus:ring-2 focus:ring-danger/30 focus:border-danger/40 transition-all"
                  placeholder="disable"
                  autoFocus
                />
              </div>
              <div className="flex justify-end gap-2">
                <Button variant="ghost" size="sm" onClick={() => { setShowDisable(false); setDisableConfirm(''); }}>Cancel</Button>
                <Button
                  variant="danger"
                  size="sm"
                  onClick={handleDisable}
                  disabled={disableConfirm !== 'disable' || disabling}
                >
                  {disabling ? 'Disabling...' : 'Disable Verification'}
                </Button>
              </div>
            </motion.div>
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
}
