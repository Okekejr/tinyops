'use client';

import { useEffect, useRef, useState, useCallback } from 'react';
import { useRouter } from 'next/navigation';
import { StickyActionBar } from '@/components/ui/sticky-action-bar';
import { ArrowLeft, Lock, ShieldOff } from 'lucide-react';
import { ConfirmationModal } from '@/components/ui/confirmation-modal';
import Link from 'next/link';
import { Button } from '@/components/ui/button';
import { StatusPulse } from '@/components/ui/status-pulse';
import { usePermissions } from '@/hooks/use-permissions';
import { useNavigationGuard } from '@/hooks/use-navigation-guard';
import { PageTransition } from '@/components/ui/motion';
import { RuleConfigCard } from '@/components/pr-health/rule-config-card';
import { ThresholdSlider } from '@/components/pr-health/threshold-slider';
import { apiClient } from '@/lib/api-client';
import { toast } from 'sonner';
import { showErrorToast } from '@/lib/error-toast';
import { PR_HEALTH_RULES } from '@tinyops/shared';
import { NotificationPreferences } from '@/components/dashboard/notification-preferences';
import type { PackStatus } from '@/lib/pr-health';
import { Skeleton } from '@/components/ui/skeleton';
import { FullPageError } from '@/components/ui/full-page-error';
import { formatErrorForUser } from '@/lib/format-error';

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

export default function PrHealthSettingsPage() {
  const router = useRouter();
  const { canManagePacks } = usePermissions();
  const [loading, setLoading] = useState(true);
  const [packStatus, setPackStatus] = useState<PackStatus | null>(null);
  const [ruleStates, setRuleStates] = useState<RuleState[]>([]);
  const [hasChanges, setHasChanges] = useState(false);
  const [saving, setSaving] = useState(false);
  const [failedRuleIds, setFailedRuleIds] = useState<Set<string>>(new Set());
  const [deactivating, setDeactivating] = useState(false);
  const [showDeactivateConfirm, setShowDeactivateConfirm] = useState(false);
  const redirectTimeoutRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [errorKey, setErrorKey] = useState(0);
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

  useNavigationGuard(hasChanges && !saving);

  useEffect(() => {
    return () => { if (redirectTimeoutRef.current) clearTimeout(redirectTimeoutRef.current); };
  }, []);

  useEffect(() => {
    loadSettings();
  }, []);

  useEffect(() => {
    apiClient.getPackNotificationPreferences('pr-health')
      .then((prefs) => {
        if (prefs && Object.keys(prefs).length > 0) {
          setNotifPrefs(prefs as typeof notifPrefs);
        }
      })
      .catch(() => setNotifPrefsError(true))
      .finally(() => setNotifPrefsLoading(false));
  }, []);

  const loadSettings = async () => {
    setLoading(true);
    setLoadError(null);
    try {
      const status = (await apiClient.getPrHealthStatus()) as PackStatus & { rules: Array<{ id: string; name: string; conditionConfig?: { value?: number } }> };
      setPackStatus(status);

      const dbRules = (status.rules ?? []) as Array<{ id: string; name: string; conditionConfig?: Record<string, unknown> }>;
      const states: RuleState[] = Object.entries(PR_HEALTH_RULES).map(([key, rule]) => {
        const dbRule = dbRules.find((r) => r.name === rule.name);
        const savedThreshold = dbRule?.conditionConfig?.value as number | undefined;
        return {
          key,
          ruleId: dbRule?.id ?? null,
          name: rule.name,
          description: rule.description,
          status: rule.status as 'live' | 'coming_soon',
          enabled: true,
          threshold: savedThreshold ?? rule.defaultThreshold,
          defaultThreshold: rule.defaultThreshold,
          unit: rule.unit,
        };
      });
      setRuleStates(states);
    } catch (e) {
      setLoadError(formatErrorForUser(e));
      setErrorKey((k) => k + 1);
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

  interface SaveResult {
    name: string;
    ruleId: string;
    threshold: number;
    status: 'saved' | 'failed';
    error?: string;
  }

  const handleSave = async () => {
    setSaving(true);
    setFailedRuleIds(new Set());
    const toSave = ruleStates.filter(
      (r) => r.status === 'live' && r.ruleId && r.threshold !== null && r.threshold !== r.defaultThreshold,
    );

    if (toSave.length === 0) {
      setHasChanges(false);
      setSaving(false);
      return;
    }

    const results: SaveResult[] = [];

    for (const rule of toSave) {
      try {
        await apiClient.updateRuleThreshold(rule.ruleId!, rule.threshold!);
        results.push({ name: rule.name, ruleId: rule.ruleId!, threshold: rule.threshold!, status: 'saved' });
      } catch (e) {
        results.push({
          name: rule.name,
          ruleId: rule.ruleId!,
          threshold: rule.threshold!,
          status: 'failed',
          error: (e as Error).message,
        });
      }
    }

    const failed = results.filter((r) => r.status === 'failed');
    const saved = results.filter((r) => r.status === 'saved');

    if (failed.length === 0) {
      toast.success('All thresholds saved');
      setHasChanges(false);
    } else if (saved.length === 0) {
      showErrorToast(new Error('Failed to save thresholds'), { onRetry: handleSave });
    } else {
      const MAX_NAMES = 3;
      const failedNames = failed.map((f) => f.name);
      const nameDisplay = failedNames.length <= MAX_NAMES
        ? failedNames.join(', ')
        : `${failedNames.slice(0, MAX_NAMES).join(', ')} and ${failedNames.length - MAX_NAMES} more`;

      setFailedRuleIds(new Set(failed.map((f) => f.ruleId)));

      toast.warning('Some thresholds failed to save', {
        duration: 15_000,
        description: `${saved.length} saved, ${failed.length} failed: ${nameDisplay}`,
        action: {
          label: 'Retry failed',
          onClick: () => retryFailed(failed),
        },
      });
      try { await loadSettings(); } catch (e) { console.error('Failed to reload settings:', e); }
      setHasChanges(false);
    }
    setSaving(false);
  };

  const retryFailed = async (failed: SaveResult[]) => {
    setSaving(true);
    let allFixed = true;
    for (const item of failed) {
      try {
        await apiClient.updateRuleThreshold(item.ruleId, item.threshold);
      } catch (e) {
        console.error(`Threshold retry failed for ${item.name}:`, e);
        allFixed = false;
      }
    }
    if (allFixed) {
      toast.success('All thresholds saved');
      setFailedRuleIds(new Set());
    } else {
      toast.error('Some thresholds still failed. Try again later.');
    }
    try { await loadSettings(); } catch (e) { console.error('Failed to reload settings:', e); }
    setSaving(false);
    setHasChanges(false);
  };

  const handleReset = () => {
    setRuleStates((prev) =>
      prev.map((r) => ({ ...r, threshold: r.defaultThreshold, enabled: true })),
    );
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
      const result = await apiClient.deactivatePrHealthPack();
      const failedCount = result.deactivation?.failed ?? 0;
      if (failedCount > 0) {
        toast.warning(
          `PR Health disabled. ${result.deleted} rules removed. ${failedCount} background tasks are still completing — no action needed.`,
          { duration: 6000 },
        );
      } else {
        toast.success(`PR Health disabled. ${result.deleted} rules removed.`, { duration: 4000 });
      }
      setHasChanges(false);
      setShowDeactivateConfirm(false);
      redirectTimeoutRef.current = setTimeout(() => router.push('/dashboard/pr-health'), 1200);
    } catch {
      toast.error('Failed to deactivate PR Health. Your rules are still active.');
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
          <Skeleton className="h-20" />
        </div>
      </PageTransition>
    );
  }

  if (loadError) {
    return (
      <PageTransition>
        <FullPageError
          key={errorKey}
          title="Unable to load PR Health settings"
          detail="Your rules continue running with their last saved configuration. This page couldn't load the settings editor."
          onRetry={loadSettings}
          retrying={loading}
        />
      </PageTransition>
    );
  }

  return (
    <PageTransition className="space-y-6 pb-24">
      {/* Header */}
      <div className="flex items-center gap-3">
        <button
          onClick={() => router.push('/dashboard/pr-health')}
          className="flex items-center gap-1.5 text-sm text-content-tertiary hover:text-content-secondary transition-colors"
        >
          <ArrowLeft className="h-4 w-4" />
          Back to PR Health
        </button>
      </div>

      <div>
        <h1 className="text-xl font-semibold text-content-primary">PR Health Rules</h1>
        <p className="text-sm text-content-tertiary">
          Customize detection thresholds for {packStatus?.repo ?? 'your repository'}
        </p>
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

      {/* Rule Cards */}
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
            {rule.ruleId && failedRuleIds.has(rule.ruleId) && (
              <span className="text-xs text-warning flex items-center gap-1 mb-2">
                <StatusPulse status="warning" size="sm" />
                Unsaved
              </span>
            )}
            {rule.threshold !== null && rule.unit && rule.defaultThreshold !== null && (
              <div className="space-y-4">
                <div>
                  <label className="text-xs font-medium text-content-secondary block mb-3">
                    Alert when threshold exceeds:
                  </label>
                  <ThresholdSlider
                    min={rule.unit === 'days' ? 1 : rule.unit === 'lines' ? 100 : 1}
                    max={rule.unit === 'days' ? 30 : rule.unit === 'lines' ? 2000 : 72}
                    value={rule.threshold}
                    defaultValue={rule.defaultThreshold}
                    unit={rule.unit === 'days' ? 'd' : rule.unit === 'lines' ? ' lines' : 'h'}
                    onChange={canManagePacks ? (v) => updateRule(rule.key, { threshold: v }) : undefined}
                    disabled={!canManagePacks}
                  />
                </div>
                <p className="text-2xs text-content-tertiary">
                  Default: {rule.defaultThreshold} {rule.unit} · Teams avg: {Math.round(rule.defaultThreshold * 0.7)} {rule.unit}
                </p>
              </div>
            )}
            {rule.threshold === null && (
              <p className="text-xs text-content-tertiary">
                This rule checks for the presence of test files — no threshold to configure.
              </p>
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
              packId="pr-health"
              currentPreferences={notifPrefs ?? {
                slackEnabled: false,
                slackChannel: '',
                emailEnabled: false,
                emailRecipients: [],
                dashboardOnly: true,
                threshold: 'warnings',
              }}
              onSave={async (prefs) => {
                await apiClient.updatePackNotificationPreferences('pr-health', prefs as unknown as Record<string, unknown>);
              }}
              readOnly={!canManagePacks}
            />
          </>
        )}
      </div>

      {/* Deactivate */}
      <div className="border-t border-edge pt-6">
        {canManagePacks ? (
          <>
            <Button
              variant="danger"
              size="sm"
              onClick={() => setShowDeactivateConfirm(true)}
              disabled={deactivating}
            >
              Disable PR Health Pack
            </Button>
            <p className="text-2xs text-content-tertiary mt-2">
              This will remove all PR Health rules and stop monitoring.
            </p>
            <ConfirmationModal
              open={showDeactivateConfirm}
              onConfirm={handleDeactivate}
              onCancel={() => setShowDeactivateConfirm(false)}
              title="Disable PR Health?"
              description={`This will remove all ${ruleStates.length || ''} PR Health rules and stop monitoring across your repositories.`}
              confirmLabel="Disable Pack"
              confirmingLabel="Disabling..."
              confirming={deactivating}
              variant="danger"
              icon={<ShieldOff className="h-5 w-5 text-danger" />}
              subtext="You can re-enable PR Health anytime from the PR Health dashboard."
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

      {/* Sticky Save/Reset Footer */}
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
