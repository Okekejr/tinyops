'use client';

import { useState, useEffect } from 'react';
import { AlertTriangle, Lightbulb } from 'lucide-react';
import { Sheet } from '@/components/ui/sheet';
import { apiClient, ApiError } from '@/lib/api-client';
import { showErrorToast } from '@/lib/error-toast';
import { useBillingStatus } from '@/contexts/billing-status-context';
import { useUpgrade } from '@/hooks/use-upgrade';
import type { AISuggestion } from '@tinyops/shared';

interface Props {
  suggestion: AISuggestion;
  open: boolean;
  onClose: () => void;
  onAccepted: (result: { ruleId: string; ruleName: string; alreadyAccepted?: boolean }) => void;
}

export function CustomizeRuleSheet({ suggestion, open, onClose, onAccepted }: Props) {
  const config = suggestion.suggestedRule;
  const [name, setName] = useState(config?.name ?? '');
  const [loading, setLoading] = useState(false);
  const [shakeError, setShakeError] = useState(false);
  const [srAnnouncement, setSrAnnouncement] = useState('');

  const { upgrade } = useUpgrade();
  const { billingStatus, refresh, isStale } = useBillingStatus();

  useEffect(() => {
    if (open && isStale) refresh();
  }, [open, isStale, refresh]);

  const rulesUsage = billingStatus?.usage?.rules;
  const nearLimit = rulesUsage && rulesUsage.limit > 0 && rulesUsage.used / rulesUsage.limit >= 0.8;
  const atLimit = rulesUsage && rulesUsage.limit > 0 && rulesUsage.used >= rulesUsage.limit;

  const handleUpgrade = () => {
    upgrade('pro', 'monthly', {
      action: 'create-rule',
      returnPath: `/suggestions#${suggestion.id}`,
    });
  };

  const handleSubmit = async () => {
    if (loading) return;
    setLoading(true);
    setSrAnnouncement('');
    try {
      const trimmedName = name.trim();
      const result = await apiClient.acceptSuggestion(suggestion.id, {
        name: config && trimmedName !== config.name ? trimmedName : undefined,
      });
      if ('ruleId' in result) {
        onAccepted({
          ruleId: result.ruleId,
          ruleName: result.ruleName ?? trimmedName,
          alreadyAccepted: result.alreadyAccepted,
        });
        onClose();
      }
    } catch (err) {
      setShakeError(true);
      setTimeout(() => setShakeError(false), 300);
      setSrAnnouncement('An error occurred. Check the notification for details.');

      showErrorToast(err, {
        onRetry: handleSubmit,
        onUpgrade: handleUpgrade,
      });

      if (err instanceof ApiError && err.code === 'PLAN_LIMIT_EXCEEDED' && isStale) {
        refresh();
      }
    } finally {
      setLoading(false);
    }
  };

  if (!config) return null;

  return (
    <Sheet open={open} onClose={onClose} title="Create Rule from Suggestion" width="max-w-lg">
      <div className="space-y-5">
        <div className="flex items-center gap-2 rounded-lg bg-accent/5 px-3 py-2 text-xs text-content-secondary">
          <Lightbulb className="h-3.5 w-3.5 text-accent shrink-0" />
          <span>Based on: {suggestion.title}</span>
        </div>

        <div className="space-y-3">
          <label className="block">
            <span className="text-xs font-medium text-content-primary">Rule name</span>
            <input
              type="text"
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder={config.name}
              className="mt-1 w-full rounded-lg border border-edge bg-surface-primary px-3 py-2 text-sm text-content-primary placeholder:text-content-tertiary focus:border-accent focus:outline-none focus:ring-1 focus:ring-accent"
            />
            {name.trim() !== config.name && name.trim().length > 0 && (
              <button
                type="button"
                onClick={() => setName(config.name)}
                className="mt-1 text-2xs text-content-tertiary hover:text-content-secondary"
              >
                Reset to default
              </button>
            )}
          </label>

          <div>
            <span className="text-xs font-medium text-content-primary">Trigger</span>
            <div className="mt-1 rounded-lg border border-edge bg-surface-secondary px-3 py-2 text-xs text-content-secondary">
              {config.triggerType} — {JSON.stringify(config.triggerConfig)}
            </div>
          </div>

          <div>
            <span className="text-xs font-medium text-content-primary">Condition</span>
            <div className="mt-1 rounded-lg border border-edge bg-surface-secondary px-3 py-2 text-xs text-content-secondary">
              {JSON.stringify(config.conditionConfig)}
            </div>
          </div>

          <div>
            <span className="text-xs font-medium text-content-primary">Action</span>
            <div className="mt-1 rounded-lg border border-edge bg-surface-secondary px-3 py-2 text-xs text-content-secondary">
              {config.actionConfig.type as string} → {config.actionConfig.channel as string}
            </div>
          </div>

          {config.targetRepos.length > 0 && (
            <div>
              <span className="text-xs font-medium text-content-primary">Target repos</span>
              <div className="mt-1 flex flex-wrap gap-1">
                {config.targetRepos.map((repo) => (
                  <span key={repo} className="rounded bg-surface-secondary px-2 py-0.5 text-xs text-content-secondary">
                    {repo}
                  </span>
                ))}
              </div>
            </div>
          )}

          <div className="rounded-lg border border-edge bg-accent/5 px-3 py-2">
            <span className="text-xs font-medium text-accent">Mode: Observe</span>
            <p className="text-xs text-content-tertiary mt-0.5">
              Watches for issues but doesn&apos;t block anything. You can promote to enforce later.
            </p>
          </div>
        </div>

        {nearLimit && rulesUsage && (
          <div
            id="rule-limit-notice"
            role="status"
            className={`flex items-center gap-2 flex-wrap rounded-lg px-4 py-2.5 text-sm ${
              atLimit
                ? 'bg-danger/5 border border-danger/20 text-danger'
                : 'bg-warning/5 border border-warning/20 text-content-secondary'
            }`}
          >
            <AlertTriangle className="h-3.5 w-3.5 shrink-0" />
            <span className="flex-1">
              {rulesUsage.used}/{rulesUsage.limit} rules used.
              {!atLimit && ' Creating this rule will use 1 slot.'}
            </span>
            {atLimit && (
              <button
                type="button"
                onClick={handleUpgrade}
                className="ml-auto text-xs font-medium text-accent hover:underline"
                aria-label="Upgrade your plan to create more rules"
              >
                Upgrade
              </button>
            )}
          </div>
        )}

        <span role="alert" className="sr-only">{srAnnouncement}</span>

        <div className="flex items-center justify-end gap-2 pt-2 border-t border-edge">
          <button
            onClick={onClose}
            className="rounded-lg px-4 py-2 text-xs font-medium text-content-secondary hover:text-content-primary"
          >
            Cancel
          </button>
          <button
            onClick={atLimit ? handleUpgrade : handleSubmit}
            disabled={loading || !name.trim()}
            aria-describedby={atLimit ? 'rule-limit-notice' : undefined}
            className={`rounded-lg bg-accent px-4 py-2 text-xs font-medium text-white hover:bg-accent/90 disabled:opacity-50 ${
              shakeError ? 'animate-shake' : ''
            }`}
          >
            {loading ? 'Creating...' : atLimit ? 'Upgrade to create' : 'Create in observe mode'}
          </button>
        </div>
      </div>
    </Sheet>
  );
}
