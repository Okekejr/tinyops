'use client';

import { useState } from 'react';
import { Button } from '@/components/ui/button';
import { apiClient } from '@/lib/api-client';
import { toast } from 'sonner';
import Link from 'next/link';

interface RateLimitConfigProps {
  ruleId: string;
  currentLimit: number | null;
  planDefault: number;
  planMax: number;
}

export function RateLimitConfig({ ruleId, currentLimit, planDefault, planMax }: RateLimitConfigProps) {
  const [value, setValue] = useState<string>(String(currentLimit ?? planDefault));
  const [saving, setSaving] = useState(false);
  const [confirmReset, setConfirmReset] = useState(false);
  const numericValue = parseInt(value, 10);
  const isOverPlanMax = !isNaN(numericValue) && planMax !== -1 && numericValue > planMax;
  const isInvalid = isNaN(numericValue) || numericValue < 1;

  const handleSave = async () => {
    if (isInvalid || isOverPlanMax) return;
    setSaving(true);
    try {
      await apiClient.updateRuleRateLimit(ruleId, numericValue);
      toast.success('Rate limit updated');
    } catch {
      toast.error('Failed to update rate limit');
    } finally {
      setSaving(false);
    }
  };

  const handleReset = async () => {
    if (!confirmReset) {
      setConfirmReset(true);
      return;
    }
    setSaving(true);
    try {
      await apiClient.updateRuleRateLimit(ruleId, null);
      setValue(String(planDefault));
      toast.success('Rate limit reset to plan default');
    } catch {
      toast.error('Failed to reset rate limit');
    } finally {
      setSaving(false);
      setConfirmReset(false);
    }
  };

  return (
    <div className="rounded-lg border border-edge bg-surface-secondary px-4 py-3 space-y-3">
      <div className="flex items-center justify-between">
        <div className="flex items-center gap-2">
          <label htmlFor="rate-limit-input" className="text-xs font-medium text-content-primary">
            Rate Limit
          </label>
          {currentLimit === null && (
            <span className="text-2xs px-1.5 py-0.5 rounded-md bg-accent/10 text-accent font-medium">
              Plan default
            </span>
          )}
        </div>
        <span className="text-2xs text-content-tertiary">
          {currentLimit === null
            ? `${planDefault} requests/min`
            : `Plan allows up to ${planMax === -1 ? 'unlimited' : `${planMax}/min`}`}
        </span>
      </div>

      <div className="flex items-center gap-2">
        <input
          id="rate-limit-input"
          type="number"
          min={1}
          max={planMax === -1 ? undefined : planMax}
          value={value}
          onChange={(e) => { setValue(e.target.value); setConfirmReset(false); }}
          aria-describedby="rate-limit-help"
          className="w-24 rounded-lg border border-edge bg-surface-primary px-3 py-1.5 text-sm text-content-primary font-mono focus:outline-none focus:ring-2 focus:ring-accent/30"
        />
        <span className="text-xs text-content-tertiary">requests/min</span>
        <div className="flex-1" />
        <Button variant="ghost" size="sm" onClick={handleReset} disabled={saving}>
          {confirmReset ? `Reset to ${planDefault}/min?` : 'Reset to default'}
        </Button>
        <Button size="sm" onClick={handleSave} disabled={saving || isInvalid || isOverPlanMax}>
          Save
        </Button>
      </div>

      {isOverPlanMax && (
        <p className="text-2xs text-status-warning">
          Your plan allows up to {planMax}/min.{' '}
          <Link href="/settings/billing" className="text-accent hover:underline">
            Upgrade your plan
          </Link>
        </p>
      )}

      <p id="rate-limit-help" className="text-2xs text-content-tertiary">
        Tip: GitHub can send 5-10 webhooks per push event. Setting this too low may cause legitimate deliveries to be rate-limited.
      </p>
    </div>
  );
}
