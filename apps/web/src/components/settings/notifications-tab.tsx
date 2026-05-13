'use client';

import { useState, useEffect, useCallback, useRef, useMemo } from 'react';
import { motion, AnimatePresence, useReducedMotion } from 'framer-motion';
import { Check, Loader2, Lock, Send, AlertTriangle, ChevronDown, ChevronRight, Moon, Mail, Clock, Settings2, Zap } from 'lucide-react';
import { apiClient } from '@/lib/api-client';
import { showErrorToast } from '@/lib/error-toast';
import { toast } from 'sonner';
import { cn } from '@/lib/utils';
import { Toggle } from '@/components/ui/toggle';
import { InlineError } from '@/components/ui/inline-error';
import { Skeleton } from '@/components/ui/skeleton';
import { formatScheduledTime } from '@/lib/format-digest-time';
import { formatRelative } from '@/lib/format-time';
import { DigestStatusCard } from './digest-status-card';
import { ConfirmationModal } from '@/components/ui/confirmation-modal';
import { DeliveryLog } from '@/components/notifications/delivery-log';
import { DeliveryConfidence } from '@/components/notifications/delivery-confidence';
import { NotificationHealthWidget } from '@/components/notifications/notification-health-widget';
import { NotificationAuditTrail } from '@/components/notifications/notification-audit-trail';
import { CATEGORY_LABELS } from '@tinyops/shared';

interface Preference {
  category: string;
  emailEnabled: boolean;
  emailFrequency: string;
  mandatory: boolean;
  updatedAt: string | null;
  updatedVia: string | null;
}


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

const CATEGORY_DESCRIPTIONS: Record<string, string> = {
  security: 'Security alerts and access changes',
  billing: 'Payment receipts, failures, and plan changes',
  approvals: 'Deploy and change approval requests',
  pr_health: 'Stale PRs, large diffs, missing reviewers',
  rule_alerts: 'Rule failures, retries, and circuit breaker trips',
  cost_guard: 'Budget threshold alerts and cost anomalies',
  deploy_safety: 'Deploy risk assessments and blocked deploys',
  integration_issues: 'GitHub/provider connection failures',
  policy_violations: 'Enforcement policy violations and blocks',
  team_updates: 'Team member changes and activity',
  system_alerts: 'Infrastructure health, monitoring failures, and service degradation',
};

const NEEDS_DESCRIPTION = new Set(['pr_health', 'cost_guard', 'deploy_safety', 'policy_violations', 'system_alerts']);

const DND_EXEMPT_NONMANDATORY = new Set(['security', 'rule_alerts', 'system_alerts']);

const HOUR_OPTIONS = Array.from({ length: 24 }, (_, i) => {
  const label = i === 0 ? '12 AM' : i < 12 ? `${i} AM` : i === 12 ? '12 PM' : `${i - 12} PM`;
  return { value: String(i), label };
});

function formatHourLabel(hour: string): string {
  const h = parseInt(hour, 10);
  if (h === 0) return '12 AM';
  if (h < 12) return `${h} AM`;
  if (h === 12) return '12 PM';
  return `${h - 12} PM`;
}

interface QuietHoursValue {
  enabled: boolean;
  start: string;
  end: string;
  timezone: string;
  exceptions: string[];
}

export function NotificationsTab() {
  const [preferences, setPreferences] = useState<Preference[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(false);
  const [saving, setSaving] = useState<Record<string, 'saving' | 'saved' | 'error'>>({});
  const [testState, setTestState] = useState<Record<string, 'idle' | 'sending' | 'sent' | 'error'>>({});
  const [testCooldown, setTestCooldown] = useState<Record<string, boolean>>({});
  const [expandedMobile, setExpandedMobile] = useState<string | null>(null);
  const prefersReducedMotion = useReducedMotion();

  const [digestStatus, setDigestStatus] = useState<{
    lastSentAt: string | null;
    nextScheduledHour: number;
    hasDigestPreference: boolean;
    pendingItemCount: number;
    orgTimezone: string;
    history: Array<{ sentAt: string; itemCount: number | null }>;
  } | null>(null);
  const [digestStatusLoading, setDigestStatusLoading] = useState(true);
  const [digestStatusError, setDigestStatusError] = useState(false);
  const [digestStatusRetrying, setDigestStatusRetrying] = useState(false);
  const digestStatusErrorRef = useRef(false);
  const [sendingTestDigest, setSendingTestDigest] = useState(false);
  const [testDigestCooldown, setTestDigestCooldown] = useState(false);

  const [quietHours, setQuietHours] = useState<QuietHoursValue>({
    enabled: false,
    start: '21',
    end: '8',
    timezone: typeof window !== 'undefined' ? Intl.DateTimeFormat().resolvedOptions().timeZone : 'UTC',
    exceptions: ['billing', 'security', 'rule_alerts', 'system_alerts'],
  });
  const [quietHoursSaving, setQuietHoursSaving] = useState<'idle' | 'saving' | 'saved' | 'error'>('idle');
  const [quietHoursLoadError, setQuietHoursLoadError] = useState(false);
  const quietHoursSaveTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const lastSavedQuietHours = useRef<QuietHoursValue | null>(null);

  const [showRevokeConfirm, setShowRevokeConfirm] = useState(false);
  const [revoking, setRevoking] = useState(false);
  const [revokeCooldown, setRevokeCooldown] = useState(false);

  const [deliveryLog, setDeliveryLog] = useState<Awaited<ReturnType<typeof apiClient.getDeliveryLog>> | null>(null);
  const [logLoading, setLogLoading] = useState(true);

  const lastFiredByCategory = useMemo(() => {
    if (!deliveryLog) return {};
    const map: Record<string, string> = {};
    for (const entry of deliveryLog) {
      if (!map[entry.category]) map[entry.category] = entry.createdAt;
    }
    return map;
  }, [deliveryLog]);

  const fetchDeliveryLog = useCallback(() => {
    setLogLoading(true);
    apiClient.getDeliveryLog({ limit: 50 })
      .then(setDeliveryLog)
      .catch(() => { setDeliveryLog([]); })
      .finally(() => setLogLoading(false));
  }, []);

  const [testTriggerCooldown, setTestTriggerCooldown] = useState<Record<string, boolean>>({});
  const [categoryTestPending, setCategoryTestPending] = useState(false);

  const sendCategoryTest = useCallback(async (category: string) => {
    setCategoryTestPending(true);
    try {
      await apiClient.sendTestTrigger(category);
      toast.success('Test notification sent — check your notification center');
      fetchDeliveryLog();
      setTestTriggerCooldown((prev) => ({ ...prev, [category]: true }));
      setTimeout(() => setTestTriggerCooldown((prev) => ({ ...prev, [category]: false })), 30_000);
    } catch {
      toast.error('Failed to send test notification. Check your notification preferences.');
    } finally {
      setCategoryTestPending(false);
    }
  }, [fetchDeliveryLog]);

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

  const fetchDigestStatus = useCallback(() => {
    if (digestStatusErrorRef.current) setDigestStatusRetrying(true);
    setDigestStatusLoading(true);
    apiClient
      .getDigestStatus()
      .then((data) => {
        setDigestStatus(data);
        setDigestStatusError(false);
        digestStatusErrorRef.current = false;
      })
      .catch(() => {
        setDigestStatusError(true);
        digestStatusErrorRef.current = true;
      })
      .finally(() => {
        setDigestStatusLoading(false);
        setDigestStatusRetrying(false);
      });
  }, []);

  useEffect(() => {
    fetchPreferences();
    fetchDigestStatus();
    fetchDeliveryLog();
  }, [fetchPreferences, fetchDigestStatus, fetchDeliveryLog]);

  useEffect(() => {
    return () => {
      if (quietHoursSaveTimer.current) clearTimeout(quietHoursSaveTimer.current);
    };
  }, []);

  const loadQuietHours = useCallback(() => {
    setQuietHoursLoadError(false);
    apiClient.getQuietHours().then((data) => {
      const loaded: QuietHoursValue = {
        enabled: data.enabled,
        start: data.start,
        end: data.end,
        timezone: data.timezone,
        exceptions: ['billing', 'security', 'rule_alerts', 'system_alerts'],
      };
      setQuietHours(loaded);
      lastSavedQuietHours.current = loaded;
    }).catch(() => {
      setQuietHoursLoadError(true);
    });
  }, []);

  useEffect(() => { loadQuietHours(); }, [loadQuietHours]);

  const updatePreference = async (
    category: string,
    updates: { emailEnabled?: boolean; emailFrequency?: string },
  ) => {
    setSaving((s) => ({ ...s, [category]: 'saving' }));
    try {
      const effectiveUpdates = { ...updates };
      // "Off" is a UI-only value — API uses emailEnabled:false, not emailFrequency:'off'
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
      const hadDigestBefore = preferences.some(
        (p) => p.emailFrequency === 'daily_digest' && p.category !== category,
      );
      if (
        updates.emailFrequency === 'daily_digest' &&
        !hadDigestBefore &&
        digestStatus?.orgTimezone
      ) {
        toast('Daily digest enabled', {
          description: `You'll receive a bundled summary at ${formatScheduledTime(digestStatus.nextScheduledHour, digestStatus.orgTimezone)}. All alerts in this category from the past 24 hours will be included.`,
          duration: 6000,
        });
        fetchDigestStatus();
      }
      setSaving((s) => ({ ...s, [category]: 'saved' }));
      setTimeout(() => setSaving((s) => ({ ...s, [category]: undefined as unknown as 'saving' })), 1500);
    } catch (err) {
      setSaving((s) => ({ ...s, [category]: 'error' }));
      showErrorToast(err);
    }
  };

  const saveQuietHours = useCallback((value: QuietHoursValue, immediate = false) => {
    setQuietHours(value);
    if (quietHoursSaveTimer.current) clearTimeout(quietHoursSaveTimer.current);

    const doSave = async () => {
      setQuietHoursSaving('saving');
      try {
        await apiClient.updateQuietHours({
          enabled: value.enabled,
          start: value.start,
          end: value.end,
          timezone: value.timezone,
        });
        lastSavedQuietHours.current = value;
        setQuietHoursSaving('saved');
        setTimeout(() => setQuietHoursSaving('idle'), 1500);
      } catch {
        if (lastSavedQuietHours.current) {
          setQuietHours(lastSavedQuietHours.current);
        }
        setQuietHoursSaving('error');
      }
    };

    if (immediate) {
      doSave();
    } else {
      quietHoursSaveTimer.current = setTimeout(doSave, 800);
    }
  }, []);

  const handleRevokeUnsubscribeLinks = async () => {
    setRevoking(true);
    try {
      await apiClient.revokeUnsubscribeToken();
      toast.success('All unsubscribe links revoked successfully');
      setRevokeCooldown(true);
      setTimeout(() => setRevokeCooldown(false), 30000);
    } catch {
      toast.error('Failed to revoke unsubscribe links. Please try again.');
    } finally {
      setRevoking(false);
      setShowRevokeConfirm(false);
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

  const sendTestDigest = async () => {
    if (testDigestCooldown) return;
    setSendingTestDigest(true);
    try {
      const result = await apiClient.sendTestDigest();
      if (result.sent) {
        toast.success(
          `Test digest sent with ${result.itemCount} items. Check your email (and spam folder) within a few minutes.`,
        );
        setTestDigestCooldown(true);
        setTimeout(() => setTestDigestCooldown(false), 300_000);
      } else {
        toast('Digest setup is working', {
          description: 'No new alerts yet. Items will queue as they arrive and send in your next morning digest.',
          duration: 6000,
        });
      }
      fetchDigestStatus();
    } catch (err: unknown) {
      const retryMs = err && typeof err === 'object' && 'details' in err
        ? (err as { details?: { retryAfterMs?: number } }).details?.retryAfterMs
        : undefined;
      if (typeof retryMs === 'number') {
        setTestDigestCooldown(true);
        setTimeout(() => setTestDigestCooldown(false), retryMs);
        toast.error(`You can send one test digest every 5 minutes. Try again in ${Math.ceil(retryMs / 60000)} minutes.`);
      } else {
        toast.error('Could not send test digest. Try again.');
      }
    } finally {
      setSendingTestDigest(false);
    }
  };

  const handleUndo = async (category: string) => {
    setSaving((s) => ({ ...s, [category]: 'saving' }));
    try {
      const result = await apiClient.undoNotificationPreference(category);
      if (result.success) {
        toast.success('Preference restored');
        await fetchPreferences();
        setSaving((s) => {
          const next = { ...s };
          delete next[category];
          return next;
        });
      } else {
        toast.error(result.message);
        setSaving((s) => ({ ...s, [category]: 'error' }));
      }
    } catch {
      showErrorToast('Failed to undo preference change');
      setSaving((s) => ({ ...s, [category]: 'error' }));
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
      <InlineError
        message="Couldn't load your preferences."
        detail="Check your connection and try again."
        onRetry={() => { setLoading(true); fetchPreferences(); }}
        retrying={loading}
      />
    );
  }

  return (
    <div>
      <div className="space-y-4 mb-8">
        <NotificationHealthWidget />
        <DeliveryConfidence />
        <NotificationAuditTrail />
      </div>

      <h3 className="text-sm font-medium text-content-primary mb-1">Notification Channels</h3>
      <p className="text-xs text-content-tertiary mb-6">
        Choose how you receive each type of notification.
      </p>

      {/* DND active indicator */}
      {quietHours.enabled && (
        <div className="flex items-center gap-2 px-3 py-2 rounded-lg bg-accent/5 border border-accent/20 mb-6">
          <Moon className="w-3.5 h-3.5 text-accent" />
          <span className="text-xs text-content-secondary">
            Do Not Disturb active — emails held until {formatHourLabel(quietHours.end)} ({quietHours.timezone.split('/').pop()?.replace(/_/g, ' ') ?? quietHours.timezone})
          </span>
        </div>
      )}

      {/* Digest status */}
      <DigestStatusCard
        data={digestStatus}
        loading={digestStatusLoading}
        error={digestStatusError}
        retrying={digestStatusRetrying}
        onRetry={fetchDigestStatus}
        onSendTest={sendTestDigest}
        sendingTest={sendingTestDigest}
        testDigestCooldown={testDigestCooldown}
      />

      {/* Warning if zero categories emailed */}
      {preferences.length > 0 && preferences.every((p) => !p.emailEnabled || p.mandatory) && (
        <div className="flex items-center gap-2 px-3 py-2 rounded-lg bg-warning/5 border border-warning/20 mb-6">
          <AlertTriangle className="w-3.5 h-3.5 text-warning" />
          <span className="text-xs text-content-secondary">
            All email notifications are off. You&apos;ll only see alerts in-app.
          </span>
        </div>
      )}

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
              <div>
                <div className="flex items-center gap-2">
                  <span className="text-sm text-content-primary" title={CATEGORY_DESCRIPTIONS[pref.category]}>
                    {CATEGORY_LABELS[pref.category] ?? pref.category}
                    {NEEDS_DESCRIPTION.has(pref.category) && (
                      <span className="text-content-tertiary font-normal ml-1.5 text-2xs">
                        — {CATEGORY_DESCRIPTIONS[pref.category]}
                      </span>
                    )}
                  </span>
                  {pref.mandatory && <span title="Required — cannot be disabled"><Lock className="w-3 h-3 text-content-tertiary" /></span>}
                  {DND_EXEMPT_NONMANDATORY.has(pref.category) && !pref.mandatory && (
                    <span className="text-2xs text-content-tertiary/60 ml-1.5">(bypasses DND)</span>
                  )}
                  {saving[pref.category] === 'saving' && <Loader2 className="w-3 h-3 text-content-tertiary animate-spin" />}
                  {saving[pref.category] === 'saved' && (
                    <motion.span
                      initial={prefersReducedMotion ? false : { opacity: 0, scale: 0.5 }}
                      animate={{ opacity: 1, scale: 1 }}
                    >
                      <Check className="w-3 h-3 text-success" />
                    </motion.span>
                  )}
                </div>
                <div className="flex items-center gap-3 mt-0.5">
                  <span className="text-2xs text-content-tertiary">
                    {logLoading ? (
                      <span className="inline-block w-16 h-3 bg-surface-secondary animate-pulse rounded" />
                    ) : lastFiredByCategory[pref.category] ? (
                      `Last fired ${formatRelative(lastFiredByCategory[pref.category])}`
                    ) : (
                      'Never fired'
                    )}
                  </span>
                  <button
                    type="button"
                    onClick={() => sendCategoryTest(pref.category)}
                    disabled={categoryTestPending || testTriggerCooldown[pref.category]}
                    title="Send a test notification for this category"
                    className="inline-flex items-center gap-1 text-2xs text-accent hover:text-accent-muted disabled:opacity-50 disabled:cursor-not-allowed transition-colors"
                  >
                    <Zap className="w-3 h-3" />
                    Test
                  </button>
                </div>
                <ChangedViaIndicator pref={pref} onUndo={handleUndo} undoing={saving[pref.category] === 'saving'} />
                {!pref.mandatory && <PreferenceHistory key={`${pref.category}-${pref.updatedAt}`} category={pref.category} />}
              </div>

              {/* Email */}
              <div className="text-center">
                {pref.mandatory ? (
                  <span className="text-2xs text-content-tertiary">Always</span>
                ) : (
                  <FrequencyControl
                    value={getDisplayFrequency(pref)}
                    onChange={(v) => updatePreference(pref.category, { emailFrequency: v })}
                    disabled={saving[pref.category] === 'saving'}
                    categoryId={pref.category}
                  />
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
                className="w-full flex items-center justify-between px-4 py-3 text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/50"
              >
                <div className="flex items-center gap-2">
                  <span className="text-sm font-medium text-content-primary">
                    {CATEGORY_LABELS[pref.category] ?? pref.category}
                  </span>
                  {pref.mandatory && <span title="Required — cannot be disabled"><Lock className="w-3 h-3 text-content-tertiary" /></span>}
                  {DND_EXEMPT_NONMANDATORY.has(pref.category) && !pref.mandatory && (
                    <span className="text-2xs text-content-tertiary/60">(bypasses DND)</span>
                  )}
                  {saving[pref.category] === 'saved' && <Check className="w-3 h-3 text-success" />}
                </div>
                {isExpanded ? <ChevronDown className="h-3.5 w-3.5 text-content-tertiary" /> : <ChevronRight className="h-3.5 w-3.5 text-content-tertiary" />}
              </button>
              <AnimatePresence>
                {isExpanded && (
                  <motion.div
                    initial={prefersReducedMotion ? false : { height: 0, opacity: 0 }}
                    animate={{ height: 'auto', opacity: 1 }}
                    exit={prefersReducedMotion ? undefined : { height: 0, opacity: 0 }}
                    transition={{ duration: prefersReducedMotion ? 0 : 0.15 }}
                    className="overflow-hidden"
                  >
                    <div className="px-4 pb-3 space-y-3 border-t border-edge/30 pt-3">
                      <div className="flex items-center justify-between">
                        <span className="text-2xs text-content-tertiary uppercase tracking-wider">Email</span>
                        {pref.mandatory ? (
                          <span className="text-xs text-content-tertiary">Always on</span>
                        ) : (
                          <FrequencyControl
                            value={getDisplayFrequency(pref)}
                            onChange={(v) => updatePreference(pref.category, { emailFrequency: v })}
                            disabled={saving[pref.category] === 'saving'}
                            categoryId={pref.category}
                          />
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
                      <ChangedViaIndicator pref={pref} onUndo={handleUndo} undoing={saving[pref.category] === 'saving'} />
                      {!pref.mandatory && <PreferenceHistory key={`${pref.category}-${pref.updatedAt}`} category={pref.category} />}
                    </div>
                  </motion.div>
                )}
              </AnimatePresence>
            </div>
          );
        })}
      </div>

      <p className="text-2xs text-content-tertiary mt-3 px-4">
        Daily digest categories are bundled into one summary email each morning
        {digestStatus?.orgTimezone
          ? ` at ${formatScheduledTime(digestStatus.nextScheduledHour, digestStatus.orgTimezone)}`
          : ''}.
      </p>

      {/* Quiet Hours */}
      <QuietHoursSection
        value={quietHours}
        onChange={saveQuietHours}
        saveState={quietHoursSaving}
        loadError={quietHoursLoadError}
        onRetryLoad={loadQuietHours}
        prefersReducedMotion={prefersReducedMotion ?? false}
      />

      {/* Policy Check Alert Configuration */}
      <PolicyAlertConfig />

      {/* Email Security */}
      <div className="mt-8 pt-6 border-t border-edge">
        <div>
          <h4 className="text-sm font-medium text-content-primary">Email Security</h4>
          <p id="revoke-links-desc" className="text-2xs text-content-tertiary mt-1">
            Invalidates all one-click unsubscribe links in previously sent emails.
            Use this if you suspect unauthorized access to your email.
          </p>
        </div>
        <div className="mt-3">
          <button
            type="button"
            onClick={() => setShowRevokeConfirm(true)}
            disabled={revoking || revokeCooldown}
            aria-describedby="revoke-links-desc"
            className={cn(
              'inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border text-xs transition-colors min-h-[44px] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/50 focus-visible:ring-offset-2 focus-visible:ring-offset-surface-primary',
              revoking || revokeCooldown
                ? 'border-edge/50 text-content-tertiary opacity-50 cursor-not-allowed'
                : 'border-edge text-content-secondary hover:text-content-primary hover:bg-surface-secondary',
            )}
          >
            {revokeCooldown ? (
              <motion.span
                initial={prefersReducedMotion ? {} : { scale: 0.5 }}
                animate={{ scale: 1 }}
                className="flex items-center gap-1.5"
              >
                <Check className="w-3.5 h-3.5 text-success" /> Links revoked
              </motion.span>
            ) : revoking ? (
              <><Loader2 className="w-3.5 h-3.5 animate-spin" /> Revoking...</>
            ) : (
              <><Lock className="w-3.5 h-3.5" /> Revoke all unsubscribe links</>
            )}
          </button>
        </div>
        <p className="text-2xs text-content-quaternary mt-2">
          New unsubscribe links will appear in your next notification email.
        </p>
      </div>

      <ConfirmationModal
        open={showRevokeConfirm}
        onConfirm={handleRevokeUnsubscribeLinks}
        onCancel={() => setShowRevokeConfirm(false)}
        title="Revoke all unsubscribe links?"
        description="Every one-click unsubscribe link in previously sent emails will stop working. Anyone who clicks those links will see a message explaining they have been revoked. New links will appear in your next notification email."
        confirmLabel="Revoke links"
        confirmingLabel="Revoking..."
        confirming={revoking}
        variant="warning"
        icon={<Lock className="w-5 h-5 text-warning" />}
        subtext="This action cannot be undone."
      />

      {/* Delivery history */}
      <DeliveryLog />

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
                  'inline-flex items-center gap-2 px-3 py-1.5 rounded-lg border text-xs transition-colors min-h-[44px] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/50 focus-visible:ring-offset-2 focus-visible:ring-offset-surface-primary',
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

function SourceIcon({ source }: { source: string | null }) {
  if (source === 'unsubscribe_token') return <Mail className="w-3 h-3 text-content-tertiary/60" />;
  if (source === 'system') return <AlertTriangle className="w-3 h-3 text-content-tertiary/60" />;
  return <Settings2 className="w-3 h-3 text-content-tertiary/60" />;
}

function describeChange(event: { action: string; metadata: Record<string, unknown> | null; source: string | null }): string {
  const meta = event.metadata ?? {};
  if (event.action === 'notification.bulk_unsubscribed') return 'All notifications disabled';
  if (meta.source === 'undo') return 'Preference restored (undo)';
  if (meta.emailEnabled === false) return 'Email disabled';
  if (meta.emailEnabled === true) return 'Email enabled';
  if (meta.emailFrequency) return `Frequency changed to ${meta.emailFrequency === 'daily_digest' ? 'daily digest' : meta.emailFrequency}`;
  return 'Preference updated';
}

function ChangedViaIndicator({ pref, onUndo, undoing }: {
  pref: Preference;
  onUndo: (category: string) => void;
  undoing?: boolean;
}) {
  if (!pref.updatedVia || pref.updatedVia === 'authenticated' || pref.mandatory) return null;

  const isRecent = pref.updatedAt
    ? Date.now() - new Date(pref.updatedAt).getTime() < 7 * 24 * 60 * 60 * 1000
    : false;

  const sourceLabel = pref.updatedVia === 'unsubscribe_token'
    ? 'email unsubscribe link'
    : pref.updatedVia === 'system'
      ? 'system'
      : pref.updatedVia;

  const timeAgo = pref.updatedAt ? formatRelative(pref.updatedAt) : '';

  return (
    <div className="flex items-center gap-1.5 mt-1" role="status" aria-live="polite">
      <Mail className="w-3 h-3 text-content-tertiary/60" aria-hidden="true" />
      <span className="text-2xs text-content-tertiary">
        Changed via {sourceLabel}{timeAgo ? ` · ${timeAgo}` : ''}
      </span>
      {isRecent && (
        <button
          onClick={() => onUndo(pref.category)}
          disabled={undoing}
          className="text-2xs text-accent hover:text-accent/80 underline underline-offset-2 disabled:opacity-50 disabled:cursor-not-allowed"
          title="Restore this preference to its default (available for 7 days after an unsubscribe-link change)"
          aria-label={`Undo ${sourceLabel} change to ${pref.category}`}
        >
          {undoing ? 'Undoing...' : 'Undo'}
        </button>
      )}
    </div>
  );
}

function PreferenceHistory({ category }: { category: string }) {
  const [history, setHistory] = useState<Array<{
    action: string;
    metadata: Record<string, unknown> | null;
    createdAt: string;
    source: string | null;
  }> | null>(null);
  const [loading, setLoading] = useState(false);
  const [expanded, setExpanded] = useState(false);
  const [error, setError] = useState(false);
  const prefersReducedMotion = useReducedMotion();

  const loadHistory = async () => {
    if (history && !error) { setExpanded(!expanded); return; }
    setLoading(true);
    setError(false);
    try {
      const data = await apiClient.getNotificationPreferenceHistory(category, 10);
      setHistory(data);
      setExpanded(true);
    } catch {
      setError(true);
      showErrorToast('Failed to load history');
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="mt-2">
      <button
        onClick={loadHistory}
        className="text-2xs text-content-tertiary hover:text-content-secondary flex items-center gap-1"
        aria-expanded={expanded}
        aria-label={`${expanded ? 'Hide' : 'View'} change history for ${category}`}
      >
        <Clock className="w-3 h-3" aria-hidden="true" />
        {loading ? 'Loading...' : error ? 'Retry' : expanded ? 'Hide history' : 'View history'}
      </button>
      <AnimatePresence>
        {expanded && history && (
          <motion.div
            initial={prefersReducedMotion ? false : { height: 0, opacity: 0 }}
            animate={{ height: 'auto', opacity: 1 }}
            exit={prefersReducedMotion ? undefined : { height: 0, opacity: 0 }}
            transition={{ duration: prefersReducedMotion ? 0 : 0.15 }}
            className="overflow-hidden"
          >
            <div className="mt-2 space-y-1.5 pl-4 border-l border-edge/30" role="list" aria-label="Preference change history">
              {history.length === 0 ? (
                <span className="text-2xs text-content-tertiary">No changes recorded</span>
              ) : (
                history.map((event, i) => (
                  <div key={i} className="flex items-center gap-2" role="listitem">
                    <SourceIcon source={event.source} />
                    <span className="text-2xs text-content-secondary">
                      {describeChange(event)}
                    </span>
                    <span className="text-2xs text-content-tertiary">
                      {formatRelative(event.createdAt)}
                    </span>
                  </div>
                ))
              )}
            </div>
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
}

function FrequencyControl({ value, onChange, disabled, categoryId }: {
  value: string;
  onChange: (v: string) => void;
  disabled: boolean;
  categoryId: string;
}) {
  return (
    <select
      aria-label={`Email frequency for ${CATEGORY_LABELS[categoryId] ?? categoryId}`}
      value={value}
      onChange={(e) => onChange(e.target.value)}
      disabled={disabled}
      className={cn(
        'h-7 px-2 rounded-md bg-surface-tertiary border border-edge/50 text-2xs text-content-primary',
        'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/50',
        disabled && 'opacity-50 cursor-not-allowed',
      )}
    >
      {FREQUENCY_OPTIONS.map(opt => (
        <option key={opt.value} value={opt.value}>{opt.label}</option>
      ))}
    </select>
  );
}

function QuietHoursSection({
  value,
  onChange,
  saveState,
  loadError,
  onRetryLoad,
  prefersReducedMotion,
}: {
  value: QuietHoursValue;
  onChange: (v: QuietHoursValue, immediate?: boolean) => void;
  saveState?: 'idle' | 'saving' | 'saved' | 'error';
  loadError?: boolean;
  onRetryLoad?: () => void;
  prefersReducedMotion?: boolean;
}) {
  return (
    <div className="mt-8 pt-6 border-t border-edge">
      <div className="rounded-lg border border-edge/50 bg-surface-secondary/50 p-4">
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-2">
            <Moon className="w-4 h-4 text-content-tertiary" />
            <span className="text-sm font-medium text-content-primary">Do Not Disturb</span>
            {saveState === 'saving' && <Loader2 className="w-3 h-3 text-content-tertiary animate-spin" />}
            {saveState === 'saved' && (
              <motion.span
                initial={prefersReducedMotion ? false : { opacity: 0, scale: 0.5 }}
                animate={{ opacity: 1, scale: 1 }}
              >
                <Check className="w-3 h-3 text-success" />
              </motion.span>
            )}
            {saveState === 'error' && (
              <button
                onClick={() => onChange(value, true)}
                className="flex items-center gap-1 text-2xs text-danger hover:text-danger/80 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-danger/50 focus-visible:ring-offset-2 focus-visible:ring-offset-surface-primary rounded"
              >
                <AlertTriangle className="w-3 h-3" />
                <span>Not saved. Retry</span>
              </button>
            )}
            <span className="sr-only" aria-live="polite" aria-atomic="true">
              {saveState === 'saving' && 'Saving quiet hours settings'}
              {saveState === 'saved' && 'Quiet hours settings saved'}
              {saveState === 'error' && 'Failed to save quiet hours settings. Retry available.'}
            </span>
          </div>
          <Toggle
            aria-label="Do Not Disturb"
            checked={value.enabled}
            onChange={(checked) => onChange({ ...value, enabled: checked }, true)}
            size="sm"
          />
        </div>
        <p className="text-xs text-content-tertiary mt-1">
          Emails are held until quiet hours end. In-app notifications still appear silently.
        </p>
        {loadError && (
          <p className="text-2xs text-warning mt-1">
            Couldn&apos;t load your DND settings. They may still be active on the server.{' '}
            {onRetryLoad && (
              <button onClick={onRetryLoad} className="underline hover:text-warning/80">Retry</button>
            )}
          </p>
        )}

        <AnimatePresence>
          {value.enabled && (
            <motion.div
              initial={prefersReducedMotion ? false : { height: 0, opacity: 0 }}
              animate={{ height: 'auto', opacity: 1 }}
              exit={prefersReducedMotion ? undefined : { height: 0, opacity: 0 }}
              transition={{ duration: prefersReducedMotion ? 0 : 0.2 }}
              className="overflow-hidden"
            >
              <div className="mt-4 space-y-4">
                <div className="flex items-center gap-2 flex-wrap">
                  <select
                    aria-label="Quiet hours start time"
                    value={value.start}
                    onChange={(e) => onChange({ ...value, start: e.target.value })}
                    className="h-7 px-1.5 rounded-md bg-surface-tertiary border border-edge/50 text-2xs text-content-primary sm:min-h-0 min-h-[44px] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/50"
                  >
                    {HOUR_OPTIONS.map((h) => (
                      <option key={h.value} value={h.value}>{h.label}</option>
                    ))}
                  </select>
                  <span className="text-xs text-content-tertiary">to</span>
                  <select
                    aria-label="Quiet hours end time"
                    value={value.end}
                    onChange={(e) => onChange({ ...value, end: e.target.value })}
                    className="h-7 px-1.5 rounded-md bg-surface-tertiary border border-edge/50 text-2xs text-content-primary sm:min-h-0 min-h-[44px] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/50"
                  >
                    {HOUR_OPTIONS.map((h) => (
                      <option key={h.value} value={h.value}>{h.label}</option>
                    ))}
                  </select>
                </div>

                <span className="text-2xs text-content-tertiary block">
                  {formatHourLabel(value.start)} to {formatHourLabel(value.end)} ({value.timezone})
                </span>

                <div>
                  <p className="text-2xs text-content-tertiary mb-2">
                    Always delivers during Do Not Disturb:
                  </p>
                  <div className="flex flex-wrap gap-1.5">
                    {[
                      { id: 'billing', label: 'Billing' },
                      { id: 'security', label: 'Security' },
                      { id: 'rule_alerts', label: 'Rule alerts' },
                      { id: 'system_alerts', label: 'System alerts' },
                    ].map((cat) => (
                      <span
                        key={cat.id}
                        className="px-3.5 py-2.5 rounded-full text-2xs font-medium bg-surface-tertiary text-content-tertiary border border-edge/30"
                      >
                        {cat.label}
                        <span title="Always delivers during quiet hours"><Lock className="w-2 h-2 ml-1 inline" /></span>
                      </span>
                    ))}
                  </div>
                  <p className="text-2xs text-content-tertiary mt-2">
                    These categories always deliver because they require immediate attention, even during quiet hours.
                  </p>
                </div>
              </div>
            </motion.div>
          )}
        </AnimatePresence>
      </div>
    </div>
  );
}

function PolicyAlertConfig() {
  const [expanded, setExpanded] = useState(false);
  const [config, setConfig] = useState({ failureThreshold: 3, commitStatusOnFailure: true, escalationThreshold: 5 });
  const [loaded, setLoaded] = useState(false);
  const [configError, setConfigError] = useState(false);
  const [configRetrying, setConfigRetrying] = useState(false);
  const [savingConfig, setSavingConfig] = useState(false);
  const saveTimeoutRef = useRef<ReturnType<typeof setTimeout>>();
  const previousRef = useRef<typeof config | null>(null);

  useEffect(() => {
    apiClient.getPolicyAlertConfig()
      .then((c) => { setConfig(c); setLoaded(true); setConfigError(false); })
      .catch((e) => {
        setLoaded(true);
        setConfigError(true);
        showErrorToast(e);
      });
  }, []);

  const save = (updates: Partial<typeof config>) => {
    if (!saveTimeoutRef.current) {
      previousRef.current = { ...config };
    }
    if (saveTimeoutRef.current) clearTimeout(saveTimeoutRef.current);
    const merged = { ...config, ...updates };
    setConfig(merged);

    saveTimeoutRef.current = setTimeout(() => {
      saveTimeoutRef.current = undefined;
      setSavingConfig(true);
      apiClient.updatePolicyAlertConfig(merged)
        .catch((e) => {
          setConfig(previousRef.current!);
          showErrorToast(e, { onRetry: () => save(merged) });
        })
        .finally(() => setSavingConfig(false));
    }, 300);
  };

  useEffect(() => () => clearTimeout(saveTimeoutRef.current), []);

  if (!loaded) return null;

  return (
    <div className="mt-8 pt-6 border-t border-edge">
      <button
        onClick={() => setExpanded(!expanded)}
        className="flex items-center gap-2 w-full text-left"
      >
        {expanded ? <ChevronDown className="h-4 w-4 text-content-tertiary" /> : <ChevronRight className="h-4 w-4 text-content-tertiary" />}
        <span className="text-sm font-medium text-content-primary">Policy Check Alerts</span>
        <span className="text-2xs text-content-tertiary ml-auto">Configure failure thresholds and GitHub status</span>
      </button>
      <InlineError
        visible={configError}
        compact
        message="Couldn't load alert settings"
        retrying={configRetrying}
        onRetry={() => {
          setConfigRetrying(true);
          apiClient.getPolicyAlertConfig()
            .then((c) => { setConfig(c); setConfigError(false); })
            .catch((e) => { showErrorToast(e); })
            .finally(() => setConfigRetrying(false));
        }}
      />
      <AnimatePresence>
        {expanded && (
          <motion.div
            initial={{ height: 0, opacity: 0 }}
            animate={{ height: 'auto', opacity: 1 }}
            exit={{ height: 0, opacity: 0 }}
            transition={{ duration: 0.2 }}
            className="overflow-hidden"
          >
            <div className="rounded-lg border border-edge/50 bg-surface-secondary/50 p-4 mt-3 space-y-4">
              <div>
                <label className="text-2xs text-content-tertiary">Alert after consecutive failures</label>
                <select
                  value={config.failureThreshold}
                  onChange={(e) => save({ failureThreshold: Number(e.target.value) })}
                  className="mt-1 block h-7 px-2 rounded-md bg-surface-tertiary border border-edge/50 text-xs text-content-primary"
                >
                  {[1, 2, 3, 5, 10].map(n => <option key={n} value={n}>{n}</option>)}
                </select>
                <p className="text-2xs text-content-tertiary mt-1">
                  Higher values suppress isolated failures. Lower values catch problems faster.
                </p>
              </div>

              <div className="flex items-center justify-between">
                <div>
                  <p className="text-xs text-content-primary">Post GitHub status on check failure</p>
                  <p className="text-2xs text-content-tertiary mt-0.5">
                    Shows an error status on PRs when policy checks cannot complete.
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => save({ commitStatusOnFailure: !config.commitStatusOnFailure })}
                  className={cn(
                    'relative inline-flex h-5 w-9 items-center rounded-full transition-colors shrink-0 ml-4',
                    config.commitStatusOnFailure ? 'bg-accent' : 'bg-surface-tertiary',
                  )}
                  aria-label="Toggle GitHub commit status on check failure"
                >
                  <span className={cn(
                    'inline-block h-3.5 w-3.5 rounded-full bg-white transition-transform',
                    config.commitStatusOnFailure ? 'translate-x-[18px]' : 'translate-x-[3px]',
                  )} />
                </button>
              </div>

              <div>
                <label className="text-2xs text-content-tertiary">Escalate to all admins after</label>
                <select
                  value={config.escalationThreshold}
                  onChange={(e) => save({ escalationThreshold: Number(e.target.value) })}
                  className="mt-1 block h-7 px-2 rounded-md bg-surface-tertiary border border-edge/50 text-xs text-content-primary"
                >
                  {[3, 5, 10, 20].map(n => <option key={n} value={n}>{n}</option>)}
                </select>
                <p className="text-2xs text-content-tertiary mt-1">
                  consecutive failures. All org admins are notified when failures exceed this count.
                </p>
              </div>
            </div>
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
}
