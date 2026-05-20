'use client';

import { useEffect, useRef, useState, useCallback } from 'react';
import { useRouter } from 'next/navigation';
import { StickyActionBar } from '@/components/ui/sticky-action-bar';
import { ArrowLeft, Lock, ShieldOff } from 'lucide-react';
import { ConfirmationModal } from '@/components/ui/confirmation-modal';
import Link from 'next/link';
import { Button } from '@/components/ui/button';
import { usePermissions } from '@/hooks/use-permissions';
import { useNavigationGuard } from '@/hooks/use-navigation-guard';
import { PageTransition } from '@/components/ui/motion';
import { RuleConfigCard } from '@/components/pr-health/rule-config-card';
import { ThresholdSlider } from '@/components/pr-health/threshold-slider';
import { apiClient } from '@/lib/api-client';
import { COST_GUARD_PACK_ID, COST_GUARD_RULES } from '@tinyops/shared';
import { NotificationPreferences } from '@/components/dashboard/notification-preferences';
import { Skeleton } from '@/components/ui/skeleton';
import { FullPageError } from '@/components/ui/full-page-error';
import { formatErrorForUser } from '@/lib/format-error';
import { toast } from 'sonner';
import { showErrorToast } from '@/lib/error-toast';

interface RuleState {
  key: string;
  ruleId: string | null;
  name: string;
  description: string;
  status: 'live' | 'coming_soon';
  enabled: boolean;
  threshold: number | null;
  defaultThreshold: number | null;
  unit: string | null;
}

export default function CostGuardSettingsPage() {
  const router = useRouter();
  const { canManagePacks } = usePermissions();
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [ruleStates, setRuleStates] = useState<RuleState[]>([]);
  const [hasChanges, setHasChanges] = useState(false);
  const [saving, setSaving] = useState(false);
  const [deactivating, setDeactivating] = useState(false);
  const [showDeactivateConfirm, setShowDeactivateConfirm] = useState(false);
  const redirectTimeoutRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const [notifPrefs, setNotifPrefs] = useState<{
    slackEnabled: boolean;
    slackChannel: string;
    emailEnabled: boolean;
    emailRecipients: string[];
    dashboardOnly: boolean;
    threshold: 'all' | 'warnings' | 'critical';
  } | null>(null);
  const [notifPrefsLoading, setNotifPrefsLoading] = useState(true);
  const [notifPrefsError, setNotifPrefsError] = useState(false);
  const [slackConnected, setSlackConnected] = useState(false);

  useNavigationGuard(hasChanges && !saving);

  useEffect(() => {
    return () => { if (redirectTimeoutRef.current) clearTimeout(redirectTimeoutRef.current); };
  }, []);

  useEffect(() => {
    loadSettings();
  }, []);

  useEffect(() => {
    apiClient.getPackNotificationPreferences('cost-guard')
      .then((prefs) => {
        if (prefs && Object.keys(prefs).length > 0) {
          setNotifPrefs(prefs as typeof notifPrefs);
        }
      })
      .catch(() => setNotifPrefsError(true))
      .finally(() => setNotifPrefsLoading(false));

    apiClient.getIntegrations()
      .then((integrations) => {
        const slack = (integrations as Array<{ provider: string }>).find((i) => i.provider === 'slack');
        setSlackConnected(!!slack);
      })
      .catch(() => { void 0; });
  }, []);

  const loadSettings = async () => {
    setLoading(true);
    setError(null);
    try {
      const packRules = (await apiClient.getPackRules(COST_GUARD_PACK_ID)) as Array<{
        id: string;
        name: string;
        mode: string;
        conditionConfig?: Record<string, unknown>;
      }>;

      const states: RuleState[] = Object.entries(COST_GUARD_RULES).map(([key, rule]) => {
        const dbRule = packRules.find((r) => r.name === rule.name);
        const savedThreshold = dbRule?.conditionConfig?.value as number | undefined;
        return {
          key,
          ruleId: dbRule?.id ?? null,
          name: rule.name,
          description: rule.description,
          status: rule.status as 'live' | 'coming_soon',
          enabled: dbRule ? dbRule.mode !== 'disabled' : false,
          threshold: savedThreshold ?? rule.defaultThreshold,
          defaultThreshold: rule.defaultThreshold,
          unit: rule.unit,
        };
      });
      setRuleStates(states);
    } catch (e) {
      setError(formatErrorForUser(e));
    } finally {
      setLoading(false);
    }
  };

  const updateRule = (key: string, updates: Partial<RuleState>) => {
    setRuleStates((prev) =>
      prev.map((r) => (r.key === key ? { ...r, ...updates } : r)),
    );
    setHasChanges(true);
  };

  const handleSave = async () => {
    setSaving(true);
    try {
      const operations: Promise<unknown>[] = [];

      for (const rule of ruleStates) {
        if (rule.status !== 'live' || !rule.ruleId) continue;
        operations.push(
          apiClient.setRuleMode(rule.ruleId, rule.enabled ? 'live' : 'disabled'),
        );
        if (rule.enabled && rule.threshold !== null && rule.threshold !== rule.defaultThreshold) {
          operations.push(apiClient.updateRuleThreshold(rule.ruleId, rule.threshold));
        }
      }

      const results = await Promise.allSettled(operations);
      const failures = results.filter((r) => r.status === 'rejected');

      if (failures.length > 0 && failures.length < operations.length) {
        toast.warning(`Some settings saved, ${failures.length} failed. Reloading...`);
        try { await loadSettings(); } catch { void 0; }
      } else if (failures.length === operations.length && failures.length > 0) {
        showErrorToast((failures[0] as PromiseRejectedResult).reason, { onRetry: handleSave });
      } else {
        await loadSettings();
        setHasChanges(false);
        toast.success('Cost Guard settings saved');
      }
    } catch (e) {
      showErrorToast(e, { onRetry: handleSave });
    } finally {
      setSaving(false);
    }
  };

  const handleReset = () => {
    loadSettings();
    setHasChanges(false);
  };

  const handleSaveRef = useRef(handleSave);
  handleSaveRef.current = handleSave;
  const hasChangesRef = useRef(hasChanges);
  hasChangesRef.current = hasChanges;
  const savingRef = useRef(saving);
  savingRef.current = saving;

  useEffect(() => {
    const handler = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key === 's') {
        e.preventDefault();
        if (hasChangesRef.current && !savingRef.current) handleSaveRef.current();
      }
    };
    window.addEventListener('keydown', handler);
    return () => window.removeEventListener('keydown', handler);
  }, []);

  const handleDeactivate = async () => {
    setDeactivating(true);
    try {
      const result = await apiClient.deactivatePack(COST_GUARD_PACK_ID);
      const failedCount = result.deactivation?.failed ?? 0;
      if (failedCount > 0) {
        toast.warning(
          `Cost Guard disabled. ${result.deleted} rules removed. ${failedCount} background tasks are still completing — no action needed.`,
          { duration: 6000 },
        );
      } else {
        toast.success(`Cost Guard disabled. ${result.deleted} rules removed.`, { duration: 4000 });
      }
      setHasChanges(false);
      setShowDeactivateConfirm(false);
      redirectTimeoutRef.current = setTimeout(() => router.push('/dashboard/cost-guard'), 1200);
    } catch {
      toast.error('Failed to deactivate Cost Guard. Cost Guard is still active and protecting your repos.');
      setDeactivating(false);
    }
  };

  if (loading) {
    return (
      <PageTransition className="space-y-6">
        <Skeleton className="h-8 w-48" />
        <div className="space-y-3">
          <Skeleton className="h-20" />
          <Skeleton className="h-20" />
        </div>
      </PageTransition>
    );
  }

  if (error) {
    return (
      <PageTransition>
        <FullPageError
          title="Unable to load settings"
          detail={error}
          onRetry={loadSettings}
        />
      </PageTransition>
    );
  }

  return (
    <PageTransition className="space-y-6 pb-24">
      <div className="flex items-center gap-3">
        <button
          onClick={() => router.push('/dashboard/cost-guard')}
          className="flex items-center gap-1.5 text-sm text-content-tertiary hover:text-content-secondary transition-colors"
        >
          <ArrowLeft className="h-4 w-4" />
          Back to Cost Guard
        </button>
      </div>

      <div>
        <h1 className="text-xl font-semibold text-content-primary">Cost Guard Rules</h1>
        <p className="text-sm text-content-tertiary">Customize alert thresholds for cost monitoring</p>
      </div>

      {/* Lock notice for non-admins */}
      {!canManagePacks && (
        <div className="flex items-center gap-2 rounded-lg bg-accent/5 border border-accent/10 px-4 py-2.5">
          <Lock className="h-3.5 w-3.5 text-accent/60" />
          <span className="text-xs text-content-secondary">
            Rule thresholds and toggles are read-only for your role. Ask an admin or owner to make changes.
          </span>
        </div>
      )}

      <div className="space-y-3">
        {ruleStates.map((rule) => (
          <RuleConfigCard
            key={rule.key}
            title={rule.name}
            description={rule.description}
            enabled={rule.enabled}
            status={rule.status}
            onToggle={canManagePacks ? (enabled) => updateRule(rule.key, { enabled }) : undefined}
          >
            {rule.threshold !== null && rule.unit && rule.defaultThreshold !== null && (
              <div className="space-y-4">
                <div>
                  <label className="text-xs font-medium text-content-secondary block mb-3">
                    Alert when threshold exceeds:
                  </label>
                  <ThresholdSlider
                    min={rule.unit === 'USD' ? 10 : 1000}
                    max={rule.unit === 'USD' ? 500 : 100000}
                    value={rule.threshold}
                    defaultValue={rule.defaultThreshold}
                    unit={rule.unit === 'USD' ? ' USD' : ' rows'}
                    onChange={canManagePacks ? (v) => updateRule(rule.key, { threshold: v }) : undefined}
                    disabled={!canManagePacks}
                  />
                </div>
                <p className="text-2xs text-content-tertiary">
                  Default: {rule.defaultThreshold} {rule.unit}
                </p>
              </div>
            )}
          </RuleConfigCard>
        ))}
      </div>

      {/* Notifications */}
      <div className="border-t border-edge pt-6">
        {notifPrefsLoading ? (
          <div className="space-y-3 py-4">
            <Skeleton className="h-4 w-32" />
            <Skeleton className="h-10 w-full" />
            <Skeleton className="h-10 w-full" />
          </div>
        ) : (
          <>
            {notifPrefsError && (
              <p className="text-2xs text-content-tertiary mb-2">
                Could not load saved preferences. Showing defaults.
              </p>
            )}
            <NotificationPreferences
              key={notifPrefs ? 'loaded' : 'default'}
              packId="cost-guard"
              currentPreferences={notifPrefs ?? {
                slackEnabled: false,
                slackChannel: '',
                emailEnabled: false,
                emailRecipients: [],
                dashboardOnly: true,
                threshold: 'warnings',
              }}
              onSave={async (prefs) => {
                await apiClient.updatePackNotificationPreferences('cost-guard', prefs as unknown as Record<string, unknown>);
              }}
              slackConnected={slackConnected}
              readOnly={!canManagePacks}
            />
          </>
        )}
      </div>

      <div className="border-t border-edge pt-6">
        {canManagePacks ? (
          <>
            <Button
              variant="danger"
              size="sm"
              onClick={() => setShowDeactivateConfirm(true)}
              disabled={deactivating}
            >
              Disable Cost Guard Pack
            </Button>
            <p className="text-2xs text-content-tertiary mt-2">
              This will remove all Cost Guard rules and stop monitoring.
            </p>
            <ConfirmationModal
              open={showDeactivateConfirm}
              onConfirm={handleDeactivate}
              onCancel={() => setShowDeactivateConfirm(false)}
              title="Disable Cost Guard?"
              description={`This will remove all ${ruleStates.length || ''} Cost Guard rules and stop monitoring across your repositories.`}
              confirmLabel="Disable Pack"
              confirmingLabel="Disabling..."
              confirming={deactivating}
              variant="danger"
              icon={<ShieldOff className="h-5 w-5 text-danger" />}
              subtext="You can re-enable Cost Guard anytime from the Cost Guard dashboard."
            />
          </>
        ) : (
          <div className="rounded-xl border border-edge bg-accent/[0.02] p-5">
            <div className="flex items-center gap-2 mb-2">
              <Lock className="h-4 w-4 text-accent/40" />
              <p className="text-sm font-medium text-content-secondary">Pack management restricted</p>
            </div>
            <p className="text-xs text-content-tertiary">
              Activating and deactivating packs requires the admin or owner role.
            </p>
            <Link href="/team" className="text-xs text-accent hover:underline mt-2 inline-block">
              View team roles
            </Link>
          </div>
        )}
      </div>

      <StickyActionBar visible={hasChanges && canManagePacks}>
        <span className="text-sm text-warning font-medium" aria-live="polite">Unsaved changes</span>
        <div className="flex items-center gap-3">
          <Button variant="ghost" size="sm" onClick={handleReset}>
            Reset to Defaults
          </Button>
          <Button size="sm" onClick={handleSave} disabled={saving}>
            {saving ? 'Saving...' : 'Save Changes'}
          </Button>
        </div>
      </StickyActionBar>
    </PageTransition>
  );
}
