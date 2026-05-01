'use client';

import { useState, useEffect, useCallback } from 'react';
import { motion, AnimatePresence } from 'framer-motion';
import { Check, Loader2, Lock, Send, AlertTriangle, ChevronDown, ChevronRight } from 'lucide-react';
import { apiClient } from '@/lib/api-client';
import { showErrorToast } from '@/lib/error-toast';
import { cn } from '@/lib/utils';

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

const CHANNELS = [
  { id: 'email', label: 'Email' },
  { id: 'slack', label: 'Slack' },
  { id: 'inapp', label: 'In-App' },
] as const;

export function NotificationsTab() {
  const [preferences, setPreferences] = useState<Preference[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(false);
  const [saving, setSaving] = useState<Record<string, 'saving' | 'saved' | 'error'>>({});
  const [testState, setTestState] = useState<Record<string, 'idle' | 'sending' | 'sent' | 'error'>>({});
  const [testCooldown, setTestCooldown] = useState<Record<string, boolean>>({});
  const [expandedMobile, setExpandedMobile] = useState<string | null>(null);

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

  useEffect(() => { fetchPreferences(); }, [fetchPreferences]);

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
      setTimeout(() => setSaving((s) => ({ ...s, [category]: undefined as unknown as 'saving' })), 1500);
    } catch (err) {
      setSaving((s) => ({ ...s, [category]: 'error' }));
      showErrorToast(err);
    }
  };

  const sendTest = async (channel: string) => {
    if (testCooldown[channel]) return;
    setTestState((s) => ({ ...s, [channel]: 'sending' }));
    try {
      await apiClient.sendTestNotification();
      setTestState((s) => ({ ...s, [channel]: 'sent' }));
      setTestCooldown((s) => ({ ...s, [channel]: true }));
      setTimeout(() => setTestState((s) => ({ ...s, [channel]: 'idle' })), 3000);
      setTimeout(() => setTestCooldown((s) => ({ ...s, [channel]: false })), 10000);
    } catch {
      setTestState((s) => ({ ...s, [channel]: 'error' }));
      setTimeout(() => setTestState((s) => ({ ...s, [channel]: 'idle' })), 3000);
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
        <p className="text-sm text-content-secondary mb-4">Couldn&apos;t load your preferences.</p>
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
      <h3 className="text-sm font-medium text-content-primary mb-1">Notification Channels</h3>
      <p className="text-xs text-content-tertiary mb-6">
        Choose how you receive each type of notification.
      </p>

      {/* Desktop: channel matrix */}
      <div className="hidden sm:block">
        <div className="grid grid-cols-[1fr,100px,100px,100px] gap-2 px-4 pb-2 text-2xs font-medium text-content-tertiary uppercase tracking-wider">
          <span>Category</span>
          {CHANNELS.map((ch) => <span key={ch.id} className="text-center">{ch.label}</span>)}
        </div>
        <div className="space-y-1">
          {preferences.map((pref) => (
            <div
              key={pref.category}
              className="grid grid-cols-[1fr,100px,100px,100px] gap-2 items-center px-4 py-3 rounded-lg border border-edge/50 bg-surface-secondary/50"
            >
              <div className="flex items-center gap-2">
                <span className="text-sm text-content-primary">
                  {CATEGORY_LABELS[pref.category] ?? pref.category}
                </span>
                {pref.mandatory && <Lock className="w-3 h-3 text-content-tertiary" />}
                {saving[pref.category] === 'saving' && <Loader2 className="w-3 h-3 text-content-tertiary animate-spin" />}
                {saving[pref.category] === 'saved' && (
                  <motion.span initial={{ opacity: 0, scale: 0.5 }} animate={{ opacity: 1, scale: 1 }}>
                    <Check className="w-3 h-3 text-success" />
                  </motion.span>
                )}
              </div>

              {/* Email */}
              <div className="text-center">
                {pref.mandatory ? (
                  <span className="text-2xs text-content-tertiary">Always</span>
                ) : (
                  <select
                    value={getDisplayFrequency(pref)}
                    onChange={(e) => updatePreference(pref.category, { emailFrequency: e.target.value })}
                    disabled={saving[pref.category] === 'saving'}
                    className="h-7 px-1.5 rounded-md bg-surface-tertiary border border-edge/50 text-2xs text-content-primary focus:outline-none focus:ring-1 focus:ring-accent/30"
                  >
                    {FREQUENCY_OPTIONS.map((opt) => (
                      <option key={opt.value} value={opt.value}>{opt.label}</option>
                    ))}
                  </select>
                )}
              </div>

              {/* Slack */}
              <div className="text-center">
                <span className="text-2xs text-content-tertiary">Coming soon</span>
              </div>

              {/* In-App */}
              <span className="text-2xs text-content-tertiary text-center">Always on</span>
            </div>
          ))}
        </div>
      </div>

      {/* Mobile: accordion layout */}
      <div className="sm:hidden space-y-2">
        {preferences.map((pref) => {
          const isExpanded = expandedMobile === pref.category;
          return (
            <div key={pref.category} className="rounded-lg border border-edge/50 bg-surface-secondary/50 overflow-hidden">
              <button
                onClick={() => setExpandedMobile(isExpanded ? null : pref.category)}
                className="w-full flex items-center justify-between px-4 py-3 text-left"
              >
                <div className="flex items-center gap-2">
                  <span className="text-sm font-medium text-content-primary">
                    {CATEGORY_LABELS[pref.category] ?? pref.category}
                  </span>
                  {pref.mandatory && <Lock className="w-3 h-3 text-content-tertiary" />}
                  {saving[pref.category] === 'saved' && <Check className="w-3 h-3 text-success" />}
                </div>
                {isExpanded ? <ChevronDown className="h-3.5 w-3.5 text-content-tertiary" /> : <ChevronRight className="h-3.5 w-3.5 text-content-tertiary" />}
              </button>
              <AnimatePresence>
                {isExpanded && (
                  <motion.div
                    initial={{ height: 0, opacity: 0 }}
                    animate={{ height: 'auto', opacity: 1 }}
                    exit={{ height: 0, opacity: 0 }}
                    transition={{ duration: 0.15 }}
                    className="overflow-hidden"
                  >
                    <div className="px-4 pb-3 space-y-3 border-t border-edge/30 pt-3">
                      <div className="flex items-center justify-between">
                        <span className="text-2xs text-content-tertiary uppercase tracking-wider">Email</span>
                        {pref.mandatory ? (
                          <span className="text-xs text-content-tertiary">Always on</span>
                        ) : (
                          <select
                            value={getDisplayFrequency(pref)}
                            onChange={(e) => updatePreference(pref.category, { emailFrequency: e.target.value })}
                            className="h-8 px-2 rounded-md bg-surface-tertiary border border-edge/50 text-xs text-content-primary"
                          >
                            {FREQUENCY_OPTIONS.map((opt) => (
                              <option key={opt.value} value={opt.value}>{opt.label}</option>
                            ))}
                          </select>
                        )}
                      </div>
                      <div className="flex items-center justify-between">
                        <span className="text-2xs text-content-tertiary uppercase tracking-wider">Slack</span>
                        <span className="text-xs text-content-tertiary">Coming soon</span>
                      </div>
                      <div className="flex items-center justify-between">
                        <span className="text-2xs text-content-tertiary uppercase tracking-wider">In-App</span>
                        <span className="text-xs text-content-tertiary">Always on</span>
                      </div>
                    </div>
                  </motion.div>
                )}
              </AnimatePresence>
            </div>
          );
        })}
      </div>

      {/* Test notifications */}
      <div className="mt-8 pt-6 border-t border-edge">
        <h4 className="text-xs font-medium text-content-primary mb-3">Test Notifications</h4>
        <div className="flex flex-wrap gap-2">
          {CHANNELS.map((ch) => {
            const state = testState[ch.id] ?? 'idle';
            const disabled = ch.id === 'slack' || state === 'sending' || testCooldown[ch.id];
            return (
              <button
                key={ch.id}
                onClick={() => sendTest(ch.id)}
                disabled={disabled}
                className={cn(
                  'inline-flex items-center gap-2 px-3 py-1.5 rounded-lg border text-xs transition-colors',
                  disabled ? 'border-edge/50 text-content-tertiary opacity-50 cursor-not-allowed' : 'border-edge text-content-secondary hover:text-content-primary hover:bg-surface-secondary',
                )}
              >
                {state === 'sending' ? <Loader2 className="w-3 h-3 animate-spin" /> :
                 state === 'sent' ? <Check className="w-3 h-3 text-success" /> :
                 state === 'error' ? <AlertTriangle className="w-3 h-3 text-danger" /> :
                 <Send className="w-3 h-3" />}
                {ch.label}
                {ch.id === 'slack' && <span className="text-2xs">(connect first)</span>}
              </button>
            );
          })}
        </div>
      </div>
    </div>
  );
}
