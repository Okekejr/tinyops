'use client';

import { useState, useEffect, useCallback } from 'react';
import { motion } from 'framer-motion';
import { Check, Loader2, Lock, Send, AlertTriangle } from 'lucide-react';
import { apiClient } from '@/lib/api-client';
import { showErrorToast } from '@/lib/error-toast';

interface Preference {
  category: string;
  emailEnabled: boolean;
  emailFrequency: string;
  mandatory: boolean;
}

const CATEGORY_LABELS: Record<string, string> = {
  security: 'Security alerts',
  billing: 'Payment issues',
  approvals: 'Approval requests',
  pr_health: 'PR Health digest',
  rule_alerts: 'Rule failure alerts',
  cost_guard: 'Cost Guard alerts',
  deploy_safety: 'Deploy Safety',
  integration_issues: 'Integration issues',
  policy_violations: 'Policy violations',
  team_updates: 'Team updates',
};

const FREQUENCY_OPTIONS = [
  { value: 'immediate', label: 'Immediate' },
  { value: 'daily_digest', label: 'Daily digest' },
  { value: 'off', label: 'Off' },
];

export function NotificationsTab() {
  const [preferences, setPreferences] = useState<Preference[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(false);
  const [saving, setSaving] = useState<Record<string, 'saving' | 'saved' | 'error'>>({});
  const [testState, setTestState] = useState<'idle' | 'sending' | 'sent' | 'error'>('idle');
  const [testCooldown, setTestCooldown] = useState(false);

  const fetchPreferences = useCallback(async () => {
    try {
      setError(false);
      const data = await apiClient.getNotificationPreferences();
      setPreferences(data);
    } catch {
      setError(true);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    fetchPreferences();
  }, [fetchPreferences]);

  const updatePreference = async (
    category: string,
    updates: { emailEnabled?: boolean; emailFrequency?: string },
  ) => {
    setSaving((s) => ({ ...s, [category]: 'saving' }));
    try {
      const effectiveUpdates = { ...updates };
      if (updates.emailFrequency === 'off') {
        effectiveUpdates.emailEnabled = false;
        effectiveUpdates.emailFrequency = 'immediate';
      } else if (updates.emailFrequency) {
        effectiveUpdates.emailEnabled = true;
      }

      await apiClient.updateNotificationPreference(category, effectiveUpdates);
      setPreferences((prefs) =>
        prefs.map((p) =>
          p.category === category
            ? {
                ...p,
                emailEnabled: effectiveUpdates.emailEnabled ?? p.emailEnabled,
                emailFrequency: updates.emailFrequency === 'off'
                  ? p.emailFrequency
                  : (effectiveUpdates.emailFrequency ?? p.emailFrequency),
              }
            : p,
        ),
      );
      setSaving((s) => ({ ...s, [category]: 'saved' }));
      setTimeout(() => setSaving((s) => ({ ...s, [category]: undefined as any })), 1500);
    } catch (err) {
      setSaving((s) => ({ ...s, [category]: 'error' }));
      showErrorToast(err);
    }
  };

  const sendTest = async () => {
    if (testCooldown) return;
    setTestState('sending');
    try {
      await apiClient.sendTestNotification();
      setTestState('sent');
      setTestCooldown(true);
      setTimeout(() => setTestState('idle'), 3000);
      setTimeout(() => setTestCooldown(false), 10000);
    } catch {
      setTestState('error');
      setTimeout(() => setTestState('idle'), 3000);
    }
  };

  const getDisplayFrequency = (pref: Preference): string => {
    if (!pref.emailEnabled) return 'off';
    return pref.emailFrequency;
  };

  if (loading) {
    return (
      <div className="space-y-3">
        {[...Array(6)].map((_, i) => (
          <div key={i} className="h-16 rounded-lg bg-surface-secondary animate-pulse" />
        ))}
      </div>
    );
  }

  if (error) {
    return (
      <div className="flex flex-col items-center justify-center py-16 text-center">
        <AlertTriangle className="w-8 h-8 text-content-tertiary mb-3" />
        <p className="text-sm text-content-secondary mb-4">
          Couldn&apos;t load your preferences.
        </p>
        <button
          onClick={() => { setLoading(true); fetchPreferences(); }}
          className="px-4 py-2 rounded-lg border border-edge text-sm text-content-primary hover:bg-surface-secondary transition-colors"
        >
          Retry
        </button>
      </div>
    );
  }

  return (
    <div>
      <h3 className="text-sm font-medium text-content-primary mb-1">
        Email Notifications
      </h3>
      <p className="text-xs text-content-tertiary mb-6">
        Choose how you receive notifications. In-app notifications are always on.
      </p>

      {/* Desktop table */}
      <div className="hidden sm:block">
        <div className="grid grid-cols-[1fr,160px,100px] gap-2 px-4 pb-2 text-2xs font-medium text-content-tertiary uppercase tracking-wider">
          <span>Category</span>
          <span>Email</span>
          <span>In-App</span>
        </div>
        <div className="space-y-1">
          {preferences.map((pref) => (
            <div
              key={pref.category}
              className="grid grid-cols-[1fr,160px,100px] gap-2 items-center px-4 py-3 rounded-lg border border-edge/50 bg-surface-secondary/50"
            >
              <div className="flex items-center gap-2">
                <span className="text-sm text-content-primary">
                  {CATEGORY_LABELS[pref.category] ?? pref.category}
                </span>
                {pref.mandatory && <Lock className="w-3 h-3 text-content-tertiary" />}
                {saving[pref.category] === 'saving' && (
                  <Loader2 className="w-3 h-3 text-content-tertiary animate-spin" />
                )}
                {saving[pref.category] === 'saved' && (
                  <motion.span
                    initial={{ opacity: 0, scale: 0.5 }}
                    animate={{ opacity: 1, scale: 1 }}
                    exit={{ opacity: 0 }}
                  >
                    <Check className="w-3 h-3 text-success" />
                  </motion.span>
                )}
                {saving[pref.category] === 'error' && (
                  <span className="text-2xs text-danger">Failed</span>
                )}
              </div>

              <div>
                {pref.mandatory ? (
                  <span className="text-xs text-content-tertiary">Always on</span>
                ) : (
                  <select
                    value={getDisplayFrequency(pref)}
                    onChange={(e) =>
                      updatePreference(pref.category, { emailFrequency: e.target.value })
                    }
                    disabled={saving[pref.category] === 'saving'}
                    className="w-full h-8 px-2 rounded-md bg-surface-tertiary border border-edge/50 text-xs text-content-primary focus:outline-none focus:ring-1 focus:ring-accent/30"
                  >
                    {FREQUENCY_OPTIONS.map((opt) => (
                      <option key={opt.value} value={opt.value}>
                        {opt.label}
                      </option>
                    ))}
                  </select>
                )}
              </div>

              <span className="text-xs text-content-tertiary">Always on</span>
            </div>
          ))}
        </div>
      </div>

      {/* Mobile stacked cards */}
      <div className="sm:hidden space-y-3">
        {preferences.map((pref) => (
          <div
            key={pref.category}
            className="p-4 rounded-lg border border-edge/50 bg-surface-secondary/50"
          >
            <div className="flex items-center justify-between mb-2">
              <span className="text-sm font-medium text-content-primary">
                {CATEGORY_LABELS[pref.category] ?? pref.category}
              </span>
              {pref.mandatory && <Lock className="w-3 h-3 text-content-tertiary" />}
              {saving[pref.category] === 'saved' && (
                <Check className="w-3 h-3 text-success" />
              )}
            </div>
            <div className="flex items-center justify-between">
              <span className="text-2xs text-content-tertiary uppercase tracking-wider">
                Email
              </span>
              {pref.mandatory ? (
                <span className="text-xs text-content-tertiary">Always on</span>
              ) : (
                <select
                  value={getDisplayFrequency(pref)}
                  onChange={(e) =>
                    updatePreference(pref.category, { emailFrequency: e.target.value })
                  }
                  className="h-8 px-2 rounded-md bg-surface-tertiary border border-edge/50 text-xs text-content-primary"
                >
                  {FREQUENCY_OPTIONS.map((opt) => (
                    <option key={opt.value} value={opt.value}>
                      {opt.label}
                    </option>
                  ))}
                </select>
              )}
            </div>
          </div>
        ))}
      </div>

      {/* Test notification */}
      <div className="mt-8 pt-6 border-t border-edge">
        <button
          onClick={sendTest}
          disabled={testState === 'sending' || testCooldown}
          className="inline-flex items-center gap-2 px-4 py-2 rounded-lg border border-edge text-sm text-content-secondary hover:text-content-primary hover:bg-surface-secondary transition-colors disabled:opacity-50"
        >
          {testState === 'sending' ? (
            <>
              <Loader2 className="w-3.5 h-3.5 animate-spin" />
              Sending...
            </>
          ) : testState === 'sent' ? (
            <>
              <Check className="w-3.5 h-3.5 text-success" />
              Sent — check your inbox
            </>
          ) : testState === 'error' ? (
            <>
              <AlertTriangle className="w-3.5 h-3.5 text-danger" />
              Couldn&apos;t send test
            </>
          ) : (
            <>
              <Send className="w-3.5 h-3.5" />
              Send a test notification
            </>
          )}
        </button>
      </div>
    </div>
  );
}
