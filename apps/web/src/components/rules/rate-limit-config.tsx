'use client';

import { useState } from 'react';
import { motion, AnimatePresence } from 'framer-motion';
import { Button } from '@/components/ui/button';
import { apiClient } from '@/lib/api-client';
import { toast } from 'sonner';
import Link from 'next/link';
import { cn } from '@/lib/utils';

interface RateLimitConfigProps {
  ruleId: string;
  currentLimit: number | null;
  planDefault: number;
  planMax: number;
}

const PRESETS = [60, 120, 300] as const;

export function RateLimitConfig({ ruleId, currentLimit, planDefault, planMax }: RateLimitConfigProps) {
  const savedValue = currentLimit ?? planDefault;
  const [value, setValue] = useState<string>(String(savedValue));
  const [customMode, setCustomMode] = useState(
    () => !PRESETS.includes(Number(value) as 60 | 120 | 300),
  );
  const [saving, setSaving] = useState(false);
  const [confirmReset, setConfirmReset] = useState(false);

  const numericValue = Number(value);
  const isValid = value !== '' && Number.isInteger(numericValue) && numericValue >= 1;
  const isOverPlanMax = isValid && planMax > 0 && numericValue > planMax;
  const isInvalid = value !== '' && !isValid;

  const handleSave = async () => {
    if (!isValid || isOverPlanMax) return;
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
      setCustomMode(!PRESETS.includes(planDefault as 60 | 120 | 300));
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

      <div className="flex gap-2 mb-2">
        {PRESETS.map((preset) => (
          <button
            key={preset}
            type="button"
            onClick={() => {
              setValue(String(preset));
              setCustomMode(false);
              setConfirmReset(false);
            }}
            className="relative px-3 py-1 rounded-md text-xs font-medium"
          >
            {Number(value) === preset && !customMode && (
              <motion.div
                layoutId="rate-limit-preset-indicator"
                className="absolute inset-0 rounded-md bg-primary"
                transition={{ type: 'spring', bounce: 0.15, duration: 0.3 }}
              />
            )}
            <span className={cn(
              'relative z-10',
              Number(value) === preset && !customMode
                ? 'text-primary-foreground'
                : 'text-muted-foreground hover:text-foreground',
            )}>
              {preset}/min
            </span>
          </button>
        ))}
        <button
          type="button"
          onClick={() => setCustomMode(true)}
          className="relative px-3 py-1 rounded-md text-xs font-medium"
        >
          {customMode && (
            <motion.div
              layoutId="rate-limit-preset-indicator"
              className="absolute inset-0 rounded-md bg-primary"
              transition={{ type: 'spring', bounce: 0.15, duration: 0.3 }}
            />
          )}
          <span className={cn(
            'relative z-10',
            customMode ? 'text-primary-foreground' : 'text-muted-foreground hover:text-foreground',
          )}>
            Custom
          </span>
        </button>
      </div>

      <div className="flex items-center gap-2">
        <input
          id="rate-limit-input"
          type="number"
          min={1}
          max={planMax === -1 ? undefined : planMax}
          value={value}
          onChange={(e) => { setValue(e.target.value); setConfirmReset(false); setCustomMode(true); }}
          aria-describedby="rate-limit-help"
          className="w-24 rounded-lg border border-edge bg-surface-primary px-3 py-1.5 text-sm text-content-primary font-mono focus:outline-none focus:ring-2 focus:ring-accent/30"
        />
        <span className="text-xs text-content-tertiary">requests/min</span>
        <div className="flex-1" />
        <Button variant="ghost" size="sm" onClick={handleReset} disabled={saving}>
          {confirmReset ? `Reset to ${planDefault}/min?` : 'Reset to default'}
        </Button>
        <Button size="sm" onClick={handleSave} disabled={saving || !isValid || isOverPlanMax}>
          Save
        </Button>
      </div>

      {savedValue !== numericValue && isValid && !isOverPlanMax && (
        <p className="text-xs text-content-tertiary">Current: {savedValue}/min</p>
      )}

      <AnimatePresence>
        {isInvalid && value !== '' && (
          <motion.p
            initial={{ opacity: 0, height: 0 }}
            animate={{ opacity: 1, height: 'auto' }}
            exit={{ opacity: 0, height: 0 }}
            className="text-xs text-destructive mt-1"
          >
            {isNaN(numericValue)
              ? `Enter a number between 1 and ${planMax > 0 ? planMax : '100,000'}`
              : !Number.isInteger(numericValue)
                ? 'Rate limit must be a whole number (no decimals)'
                : numericValue < 1
                  ? 'Rate limit must be at least 1 request per minute'
                  : `Maximum supported value is ${planMax > 0 ? planMax : '100,000'} requests/min`}
          </motion.p>
        )}
        {isOverPlanMax && (
          <motion.p
            initial={{ opacity: 0, height: 0 }}
            animate={{ opacity: 1, height: 'auto' }}
            exit={{ opacity: 0, height: 0 }}
            className="text-xs text-destructive mt-1"
          >
            Your plan allows up to {planMax}/min.{' '}
            <Link href="/settings/billing" className="text-accent hover:underline">
              Upgrade your plan
            </Link>
          </motion.p>
        )}
      </AnimatePresence>

      <p id="rate-limit-help" className="text-2xs text-content-tertiary">
        Tip: GitHub can send 5-10 webhooks per push event. Setting this too low may cause legitimate deliveries to be rate-limited.
      </p>
    </div>
  );
}
