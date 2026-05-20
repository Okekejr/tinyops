'use client';

import { useEffect, useState, useCallback, useRef } from 'react';
import { useRouter } from 'next/navigation';
import { AnimatePresence, motion } from 'framer-motion';
import { ArrowLeft, Loader2, Lock, ShieldOff, X } from 'lucide-react';
import { ConfirmationModal } from '@/components/ui/confirmation-modal';
import Link from 'next/link';
import { Button } from '@/components/ui/button';
import { usePermissions } from '@/hooks/use-permissions';
import { useNavigationGuard } from '@/hooks/use-navigation-guard';
import { PageTransition } from '@/components/ui/motion';
import { RuleConfigCard } from '@/components/pr-health/rule-config-card';
import { InfoTooltip } from '@/components/ui/info-tooltip';
import { StatusPulse } from '@/components/ui/status-pulse';
import { apiClient } from '@/lib/api-client';
import { DEPLOY_SAFETY_PACK_ID, DEPLOY_SAFETY_RULES, deploySafetyConfigSchema, DEPLOY_SAFETY_DEFAULTS, YAML_UNSAFE_PATTERN, normalizeSlackChannel, SLACK_CHANNEL_PATTERN } from '@tinyops/shared';
import { NotificationPreferences } from '@/components/dashboard/notification-preferences';
import { Skeleton } from '@/components/ui/skeleton';
import { toast } from 'sonner';
import { showErrorToast } from '@/lib/error-toast';
import { StickyActionBar } from '@/components/ui/sticky-action-bar';
import { cn } from '@/lib/utils';

interface RuleState {
  key: string;
  ruleId: string | null;
  name: string;
  description: string;
  status: 'live' | 'coming_soon';
  enabled: boolean;
}

interface DeploySafetyConfig {
  healthUrl?: string;
  vercelProject?: string;
  delayMinutes?: number;
  deployBranch?: string;
  slackChannel?: string;
}

interface TestResult {
  healthy: boolean;
  statusCode: number | null;
  responseTimeMs: number;
  error?: string;
  bodyPreview?: string;
}

export default function DeploySafetySettingsPage() {
  const router = useRouter();
  const { canManagePacks } = usePermissions();
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState(false);
  const [ruleStates, setRuleStates] = useState<RuleState[]>([]);
  const [initialRuleStates, setInitialRuleStates] = useState<RuleState[]>([]);
  const [hasChanges, setHasChanges] = useState(false);
  const [deactivating, setDeactivating] = useState(false);
  const [showDeactivateConfirm, setShowDeactivateConfirm] = useState(false);
  const redirectTimeoutRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const [config, setConfig] = useState<DeploySafetyConfig>({});
  const [initialConfig, setInitialConfig] = useState<DeploySafetyConfig>({});
  const [notifPrefs, setNotifPrefs] = useState<{
    slackEnabled: boolean;
    slackChannel: string;
    emailEnabled: boolean;
    emailRecipients: string[];
    dashboardOnly: boolean;
    threshold: 'all' | 'warnings' | 'critical';
  } | null>(null);
  const [notifPrefsLoading, setNotifPrefsLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const savingRef = useRef(false);
  const [testing, setTesting] = useState(false);
  const [testResult, setTestResult] = useState<TestResult | null>(null);
  const [configDirty, setConfigDirty] = useState(false);
  const [urlError, setUrlError] = useState('');
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({});
  const autoDismissTimer = useRef<ReturnType<typeof setTimeout>>();

  const [showDiscardConfirm, setShowDiscardConfirm] = useState(false);
  const [pendingNavigateTo, setPendingNavigateTo] = useState<string | null>(null);

  const [lastSavedAt, setLastSavedAt] = useState<Date | null>(null);
  const [lastSavedLabel, setLastSavedLabel] = useState('');
  const [showSavedPulse, setShowSavedPulse] = useState(false);

  useNavigationGuard(configDirty || hasChanges);

  useEffect(() => {
    return () => { if (redirectTimeoutRef.current) clearTimeout(redirectTimeoutRef.current); };
  }, []);

  const validateHealthUrl = (url: string) => {
    if (!url) { setUrlError(''); return; }
    try {
      const parsed = new URL(url);
      if (parsed.protocol !== 'https:') {
        setUrlError('URL must start with https://');
      } else {
        setUrlError('');
      }
    } catch {
      setUrlError('Enter a valid HTTPS URL (e.g. https://your-app.vercel.app/api/health)');
    }
  };

  const validateSlackChannel = (value: string) => {
    if (!value) {
      setFieldErrors(prev => { const { slackChannel: _, ...rest } = prev; return rest; });
      return;
    }
    const normalized = normalizeSlackChannel(value);
    if (!SLACK_CHANNEL_PATTERN.test(normalized)) {
      setFieldErrors(prev => ({
        ...prev,
        slackChannel: 'Channel names can only contain lowercase letters, numbers, hyphens, underscores, and dots',
      }));
    } else {
      setFieldErrors(prev => { const { slackChannel: _, ...rest } = prev; return rest; });
    }
  };

  const validateStringField = (field: string, value: string) => {
    if (field === 'slackChannel') return validateSlackChannel(value);
    if (value && YAML_UNSAFE_PATTERN.test(value)) {
      setFieldErrors(prev => ({ ...prev, [field]: 'Cannot contain newlines, quotes, or # characters' }));
    } else if (value && value.length > 255) {
      setFieldErrors(prev => ({ ...prev, [field]: 'Must be 255 characters or fewer' }));
    } else {
      setFieldErrors(prev => { const { [field]: _, ...rest } = prev; return rest; });
    }
  };

  const validateConfig = useCallback((data: DeploySafetyConfig): boolean => {
    const result = deploySafetyConfigSchema.safeParse(data);
    if (!result.success) {
      const errors: Record<string, string> = {};
      for (const issue of result.error.issues) {
        const path = issue.path.join('.');
        if (!errors[path]) errors[path] = issue.message;
      }
      setFieldErrors(errors);
      requestAnimationFrame(() => {
        const firstError = document.querySelector('[aria-invalid="true"]');
        if (firstError) {
          firstError.scrollIntoView({ behavior: 'smooth', block: 'center' });
          (firstError as HTMLElement).focus();
        }
      });
      return false;
    }
    setFieldErrors({});
    return true;
  }, []);

  useEffect(() => {
    loadSettings();
    apiClient.getPackNotificationPreferences('deploy-safety')
      .then((prefs) => {
        if (prefs && Object.keys(prefs).length > 0) {
          setNotifPrefs(prefs as typeof notifPrefs);
        }
      })
      .catch(() => { void 0; /* notification prefs are optional; fall back to defaults */ })
      .finally(() => setNotifPrefsLoading(false));
    return () => clearTimeout(autoDismissTimer.current);
  }, []);

  const loadSettings = async () => {
    try {
      const [packRules, packConfig] = await Promise.all([
        apiClient.getPackRules(DEPLOY_SAFETY_PACK_ID) as Promise<Array<{ id: string; name: string; mode: string }>>,
        apiClient.getDeploySafetyConfig() as Promise<DeploySafetyConfig>,
      ]);

      const states: RuleState[] = Object.entries(DEPLOY_SAFETY_RULES).map(([key, rule]) => {
        const dbRule = packRules.find((r) => r.name === rule.name);
        return {
          key,
          ruleId: dbRule?.id ?? null,
          name: rule.name,
          description: rule.description,
          status: rule.status as 'live' | 'coming_soon',
          enabled: dbRule?.mode === 'live',
        };
      });
      setRuleStates(states);
      setInitialRuleStates(states);
      setConfig(packConfig ?? {});
      setInitialConfig(packConfig ?? {});
      setLoadError(false);
    } catch {
      setLoadError(true);
      toast.error('Failed to load settings. Your changes may overwrite existing config.', {
        id: 'deploy-safety-load-error',
        action: { label: 'Retry', onClick: () => loadSettings() },
        duration: Infinity,
      });
    } finally {
      setLoading(false);
    }
  };

  const updateField = useCallback((field: keyof DeploySafetyConfig, value: string | number) => {
    setConfig((prev) => ({ ...prev, [field]: value }));
    setConfigDirty(true);
    if (field === 'healthUrl') setTestResult(null);
  }, []);

  const updateRule = (key: string, updates: Partial<RuleState>) => {
    setRuleStates((prev) =>
      prev.map((r) => (r.key === key ? { ...r, ...updates } : r)),
    );
    setHasChanges(true);
  };

  const handleSaveConfig = useCallback(async () => {
    if (savingRef.current) return;
    if (!validateConfig(config)) return;

    savingRef.current = true;
    setSaving(true);
    try {
      const response = await apiClient.updateDeploySafetyConfig(config as Record<string, unknown>);
      const returned = response.config;

      const sentKeys = Object.keys(config).filter(k => {
        const v = config[k as keyof DeploySafetyConfig];
        return v !== undefined && v !== null && v !== '';
      });
      const droppedKeys = sentKeys.filter(k => {
        const returnedVal = returned[k];
        return returnedVal === undefined || returnedVal === null;
      });

      if (droppedKeys.length > 0) {
        toast.warning('Some settings may not have saved correctly', {
          id: 'deploy-safety-save-warning',
          description: `Affected fields: ${droppedKeys.join(', ')}. Please try saving again.`,
        });
      } else {
        toast.success('Deploy monitoring updated', { id: 'deploy-safety-config' });
      }

      const serverConfig = returned as DeploySafetyConfig;
      setConfig(serverConfig);
      setInitialConfig(serverConfig);
      setConfigDirty(false);

      const toggledRules = ruleStates.filter((r, i) =>
        r.ruleId && r.enabled !== initialRuleStates[i]?.enabled
      );
      if (toggledRules.length > 0) {
        const results = await Promise.allSettled(
          toggledRules.map((rule) => apiClient.toggleRule(rule.ruleId!))
        );
        const failures = results.filter((r) => r.status === 'rejected');
        if (failures.length > 0) {
          toast.error(`Failed to save ${failures.length} rule toggle(s). Please try again.`, { id: 'deploy-safety-toggle-error' });
        }
        setInitialRuleStates([...ruleStates]);
      }
      setHasChanges(false);

      setLastSavedAt(new Date());
      setShowSavedPulse(true);
    } catch (err) {
      showErrorToast(err, { onRetry: handleSaveConfig });
    } finally {
      savingRef.current = false;
      setSaving(false);
    }
  }, [config, validateConfig, ruleStates, initialRuleStates]);

  const handleTestEndpoint = async () => {
    if (!config.healthUrl) return;
    setTesting(true);
    setTestResult(null);
    try {
      const result = await apiClient.testHealthEndpoint(config.healthUrl);
      setTestResult(result);
      if (result.healthy) {
        clearTimeout(autoDismissTimer.current);
        autoDismissTimer.current = setTimeout(() => setTestResult(null), 10_000);
      }
    } catch (err) {
      setTestResult({
        healthy: false,
        statusCode: null,
        responseTimeMs: 0,
        error: err instanceof Error ? err.message : 'Connection failed',
      });
    } finally {
      setTesting(false);
    }
  };

  const handleDiscardChanges = () => {
    setConfig(initialConfig);
    setConfigDirty(false);
    setRuleStates([...initialRuleStates]);
    setHasChanges(false);
    setFieldErrors({});
    setUrlError('');
    setTestResult(null);
    setShowDiscardConfirm(false);
    if (pendingNavigateTo) {
      const target = pendingNavigateTo;
      setPendingNavigateTo(null);
      router.push(target);
    }
  };

  const handleDeactivate = async () => {
    setDeactivating(true);
    try {
      const result = await apiClient.deactivatePack(DEPLOY_SAFETY_PACK_ID);
      const failedCount = result.deactivation?.failed ?? 0;
      if (failedCount > 0) {
        toast.warning(
          `Deploy Safety disabled. ${result.deleted} rules removed. ${failedCount} background tasks are still completing — no action needed.`,
          { duration: 6000 },
        );
      } else {
        toast.success(`Deploy Safety disabled. ${result.deleted} rules removed.`, { duration: 4000 });
      }
      setHasChanges(false);
      setShowDeactivateConfirm(false);
      redirectTimeoutRef.current = setTimeout(() => router.push('/dashboard/deploy-safety'), 1200);
    } catch {
      toast.error('Failed to disable pack. Please try again.');
      setDeactivating(false);
    }
  };


  // Keyboard shortcut: Cmd+S / Ctrl+S
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key === 's') {
        e.preventDefault();
        if ((configDirty || hasChanges) && !saving && !testing) handleSaveConfig();
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [configDirty, hasChanges, saving, testing, handleSaveConfig]);

  // Last saved label auto-update
  useEffect(() => {
    if (!lastSavedAt) return;
    const update = () => {
      const seconds = Math.floor((Date.now() - lastSavedAt.getTime()) / 1000);
      let newLabel: string;
      if (seconds < 60) newLabel = 'just now';
      else if (seconds < 3600) newLabel = `${Math.floor(seconds / 60)}m ago`;
      else newLabel = `${Math.floor(seconds / 3600)}h ago`;
      setLastSavedLabel(prev => prev === newLabel ? prev : newLabel);
    };
    update();
    const id = setInterval(update, 15_000);
    return () => clearInterval(id);
  }, [lastSavedAt]);

  // Stop pulse after 5 seconds
  useEffect(() => {
    if (!showSavedPulse) return;
    const id = setTimeout(() => setShowSavedPulse(false), 5000);
    return () => clearTimeout(id);
  }, [showSavedPulse]);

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

  return (
    <PageTransition className="space-y-6 pb-24">
      <div className="flex items-center gap-3">
        <button
          onClick={() => {
            if (configDirty) {
              setPendingNavigateTo('/dashboard/deploy-safety');
              setShowDiscardConfirm(true);
              return;
            }
            router.push('/dashboard/deploy-safety');
          }}
          className="flex items-center gap-1.5 text-sm text-content-tertiary hover:text-content-secondary transition-colors"
        >
          <ArrowLeft className="h-4 w-4" />
          Back to Deploy Safety
        </button>
      </div>

      <div>
        <h1 className="text-xl font-semibold text-content-primary">Deploy Safety Settings</h1>
        <p className="text-sm text-content-tertiary">Manage deploy monitoring rules and health checks</p>
      </div>

      {/* Rules */}
      <div className="space-y-3">
        {ruleStates.map((rule) => (
          <RuleConfigCard
            key={rule.key}
            title={rule.name}
            description={rule.description}
            enabled={rule.enabled}
            status={rule.status}
            onToggle={canManagePacks
              ? (rule.status === 'live' && rule.ruleId
                  ? (enabled) => updateRule(rule.key, { enabled })
                  : undefined)
              : undefined}
          >
            <p className="text-xs text-content-tertiary">
              {rule.status === 'coming_soon'
                ? 'This rule is coming soon.'
                : 'This rule monitors pushes to main and sends Slack notifications.'}
            </p>
          </RuleConfigCard>
        ))}
      </div>

      {/* Deployment Monitoring */}
      <div className="border-t border-edge pt-6">
        <div className="rounded-xl border border-edge bg-surface-secondary p-5 space-y-5">
          <div className="flex items-center gap-2">
            <h3 className="text-sm font-semibold text-content-primary">Deployment Monitoring</h3>
            <InfoTooltip text="Configure health checks and rollback settings. We'll ping your health URL after each deploy to your configured branch. If it returns non-2xx 3 times, you'll get a Slack alert." />
            {lastSavedAt && !configDirty && (
              <span className="flex items-center gap-1.5 text-2xs text-success">
                <span className={cn(
                  'h-1.5 w-1.5 rounded-full bg-success',
                  showSavedPulse && 'animate-pulse motion-reduce:animate-none',
                )} />
                Saved {lastSavedLabel}
              </span>
            )}
          </div>
          {!canManagePacks && (
            <p className="text-xs text-content-tertiary flex items-center gap-1.5 mb-3">
              <Lock className="h-3.5 w-3.5 text-accent/40" /> Configuration is view-only for your role
            </p>
          )}

          {/* Health URL */}
          <div className="space-y-1.5">
            <label className="text-xs font-medium text-content-secondary">Primary health endpoint</label>
            <input
              type="url"
              value={config.healthUrl ?? ''}
              onChange={(e) => {
                updateField('healthUrl', e.target.value);
                if (urlError) setUrlError('');
              }}
              onBlur={(e) => validateHealthUrl(e.target.value)}
              disabled={!canManagePacks}
              placeholder="https://your-app.vercel.app/api/health"
              className="w-full rounded-md border border-edge bg-bg-base px-3 py-2 text-sm text-content-primary placeholder:text-content-placeholder focus:outline-none focus:border-accent/50 focus:ring-1 focus:ring-accent/20"
            />
            {urlError && <p className="text-2xs text-danger mt-1" aria-live="polite">{urlError}</p>}
            <p className="text-2xs text-content-tertiary">
              Should return a non-200 status when unhealthy. A simple /api/health route that checks your database connection is ideal.
            </p>

            <div className="flex items-center gap-2 mt-2">
              <Button
                variant="secondary"
                size="sm"
                onClick={handleTestEndpoint}
                disabled={testing || saving || !config.healthUrl || !!urlError}
              >
                {testing ? (
                  <>
                    <Loader2 className="h-3.5 w-3.5 animate-spin" />
                    Testing...
                  </>
                ) : (
                  'Test endpoint'
                )}
              </Button>
            </div>

            {/* Test result */}
            <AnimatePresence mode="wait">
              {testResult && (
                <motion.div
                  initial={{ opacity: 0, y: 4 }}
                  animate={{ opacity: 1, y: 0 }}
                  exit={{ opacity: 0, y: -4 }}
                  transition={{ duration: 0.15 }}
                  aria-live="polite"
                  className={`flex items-start gap-2 rounded-lg px-3 py-2 mt-2 ${
                    testResult.healthy
                      ? 'bg-success/5 border border-success/20'
                      : 'bg-danger/5 border border-danger/20'
                  }`}
                >
                  <StatusPulse status={testResult.healthy ? 'active' : 'critical'} />
                  <div className="flex-1 min-w-0">
                    <p className="text-xs text-content-primary">
                      {testResult.healthy ? 'Healthy' : 'Unhealthy'}
                      {testResult.statusCode && ` — ${testResult.statusCode}`}
                      {` (${testResult.responseTimeMs}ms)`}
                    </p>
                    {testResult.error && (
                      <p className="text-2xs text-danger mt-0.5">{testResult.error}</p>
                    )}
                    {testResult.bodyPreview && (
                      <p className="text-2xs text-content-tertiary mt-0.5 truncate">{testResult.bodyPreview}</p>
                    )}
                  </div>
                  {!testResult.healthy && (
                    <button
                      onClick={() => setTestResult(null)}
                      className="shrink-0 min-w-6 min-h-6 flex items-center justify-center text-content-tertiary hover:text-content-secondary"
                    >
                      <X className="h-3.5 w-3.5" />
                    </button>
                  )}
                </motion.div>
              )}
            </AnimatePresence>
          </div>

          {/* Check Delay */}
          <div className="space-y-1.5">
            <label className="text-xs font-medium text-content-secondary">Check delay (minutes)</label>
            <input
              type="number"
              min={1}
              max={30}
              value={config.delayMinutes ?? DEPLOY_SAFETY_DEFAULTS.delayMinutes}
              onChange={(e) => {
                updateField('delayMinutes', parseInt(e.target.value, 10) || DEPLOY_SAFETY_DEFAULTS.delayMinutes);
                if (fieldErrors.delayMinutes) setFieldErrors(prev => { const { delayMinutes, ...rest } = prev; return rest; });
              }}
              onBlur={(e) => {
                const val = parseInt(e.target.value, 10);
                if (isNaN(val) || val < 1 || val > 30) {
                  setFieldErrors(prev => ({ ...prev, delayMinutes: 'Must be between 1 and 30 minutes' }));
                }
              }}
              disabled={!canManagePacks}
              aria-invalid={!!fieldErrors.delayMinutes}
              aria-describedby={fieldErrors.delayMinutes ? 'delay-error' : undefined}
              className={cn(
                'w-24 rounded-md border bg-bg-base px-3 py-2 text-sm text-content-primary focus:outline-none focus:border-accent/50 focus:ring-1 focus:ring-accent/20',
                fieldErrors.delayMinutes ? 'border-danger' : 'border-edge',
              )}
            />
            {fieldErrors.delayMinutes && (
              <p id="delay-error" className="text-2xs text-danger mt-1">{fieldErrors.delayMinutes}</p>
            )}
            <p className="text-2xs text-content-tertiary">Wait this many minutes after a deploy before checking health (1-30).</p>
          </div>

          {/* Deploy Branch */}
          <div className="space-y-1.5">
            <label className="text-xs font-medium text-content-secondary">Deploy branch</label>
            <input
              type="text"
              value={config.deployBranch ?? DEPLOY_SAFETY_DEFAULTS.deployBranch}
              onChange={(e) => {
                updateField('deployBranch', e.target.value);
                if (fieldErrors.deployBranch) setFieldErrors(prev => { const { deployBranch, ...rest } = prev; return rest; });
              }}
              onBlur={(e) => validateStringField('deployBranch', e.target.value)}
              disabled={!canManagePacks}
              placeholder="main"
              aria-invalid={!!fieldErrors.deployBranch}
              aria-describedby={fieldErrors.deployBranch ? 'branch-error' : undefined}
              className={cn(
                'w-48 rounded-md border bg-bg-base px-3 py-2 text-sm text-content-primary placeholder:text-content-placeholder focus:outline-none focus:border-accent/50 focus:ring-1 focus:ring-accent/20',
                fieldErrors.deployBranch ? 'border-danger' : 'border-edge',
              )}
            />
            {fieldErrors.deployBranch && (
              <p id="branch-error" className="text-2xs text-danger mt-1">{fieldErrors.deployBranch}</p>
            )}
            <p className="text-2xs text-content-tertiary">Health checks only run for deploys to this branch, not preview deployments.</p>
          </div>

          {/* Vercel Project */}
          <div className="space-y-1.5">
            <label className="text-xs font-medium text-content-secondary">Vercel project name</label>
            <input
              type="text"
              value={config.vercelProject ?? ''}
              onChange={(e) => {
                updateField('vercelProject', e.target.value);
                if (fieldErrors.vercelProject) setFieldErrors(prev => { const { vercelProject, ...rest } = prev; return rest; });
              }}
              onBlur={(e) => validateStringField('vercelProject', e.target.value)}
              disabled={!canManagePacks}
              placeholder="my-project"
              aria-invalid={!!fieldErrors.vercelProject}
              aria-describedby={fieldErrors.vercelProject ? 'project-error' : undefined}
              className={cn(
                'w-64 rounded-md border bg-bg-base px-3 py-2 text-sm text-content-primary placeholder:text-content-placeholder focus:outline-none focus:border-accent/50 focus:ring-1 focus:ring-accent/20',
                fieldErrors.vercelProject ? 'border-danger' : 'border-edge',
              )}
            />
            {fieldErrors.vercelProject && (
              <p id="project-error" className="text-2xs text-danger mt-1">{fieldErrors.vercelProject}</p>
            )}
            <p className="text-2xs text-content-tertiary">
              Find this in your Vercel dashboard → Project Settings. Used for rollback and deployment status.
            </p>
          </div>
        </div>
      </div>

      {/* Slack Notification Channel */}
      <div className="border-t border-edge pt-6">
        <div className="flex items-start justify-between gap-8">
          <div>
            <h3 className="text-sm font-medium text-content-primary">Notification channel</h3>
            <p className="text-2xs text-content-tertiary mt-1">
              Slack channel for deploy alerts and health check notifications.
            </p>
          </div>
          <div className="flex flex-col gap-1.5">
            <div
              className={cn(
                'flex items-center rounded-md border bg-bg-base w-full max-w-64',
                fieldErrors.slackChannel ? 'border-danger' : 'border-edge',
                !canManagePacks && 'opacity-60',
              )}
            >
              <span className="pl-3 text-content-tertiary select-none text-sm" aria-hidden="true">#</span>
              <input
                type="text"
                value={config.slackChannel?.replace(/^#+/, '') ?? ''}
                onChange={(e) => updateField('slackChannel', e.target.value.replace(/^#+/, ''))}
                onBlur={(e) => validateSlackChannel(e.target.value)}
                disabled={!canManagePacks}
                placeholder="deploys"
                aria-label="Slack channel name (# prefix added automatically)"
                aria-invalid={!!fieldErrors.slackChannel}
                aria-describedby={fieldErrors.slackChannel ? 'channel-error' : 'channel-hint'}
                className="flex-1 bg-transparent px-2 py-2 text-sm text-content-primary placeholder:text-content-placeholder outline-none"
              />
            </div>
            {fieldErrors.slackChannel && (
              <p id="channel-error" className="text-2xs text-danger">{fieldErrors.slackChannel}</p>
            )}
            <p id="channel-hint" className="text-2xs text-content-tertiary">
              We&apos;ll add the # automatically when posting to Slack.
            </p>
          </div>
        </div>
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
          <NotificationPreferences
            key={notifPrefs ? 'loaded' : 'default'}
            packId="deploy-safety"
            currentPreferences={notifPrefs ?? {
              slackEnabled: false,
              slackChannel: '',
              emailEnabled: false,
              emailRecipients: [],
              dashboardOnly: true,
              threshold: 'warnings',
            }}
            onSave={async (prefs) => {
              await apiClient.updatePackNotificationPreferences('deploy-safety', prefs as unknown as Record<string, unknown>);
            }}
            readOnly={!canManagePacks}
          />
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
              Disable Deploy Safety Pack
            </Button>
            <p className="text-2xs text-content-tertiary mt-2">
              This will remove all Deploy Safety rules and stop monitoring. Your configuration settings will be preserved.
            </p>
            <ConfirmationModal
              open={showDeactivateConfirm}
              onConfirm={handleDeactivate}
              onCancel={() => setShowDeactivateConfirm(false)}
              title="Disable Deploy Safety?"
              description={`This will remove all ${ruleStates.length || ''} Deploy Safety rules and stop monitoring across your repositories.`}
              confirmLabel="Disable Pack"
              confirmingLabel="Disabling..."
              confirming={deactivating}
              variant="danger"
              icon={<ShieldOff className="h-5 w-5 text-danger" />}
              subtext="You can re-enable Deploy Safety anytime from the Deploy Safety dashboard."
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

      {/* Sticky Save Bar */}
      <StickyActionBar visible={(configDirty || hasChanges) && canManagePacks}>
        <span className="text-sm text-warning font-medium" aria-live="polite">Unsaved changes</span>
        <div className="flex items-center gap-3">
          <Button variant="ghost" size="sm" onClick={() => setShowDiscardConfirm(true)} disabled={saving}>
            Discard changes
          </Button>
          <Button
            variant="primary"
            size="sm"
            onClick={handleSaveConfig}
            disabled={saving || testing || loadError || Object.keys(fieldErrors).length > 0}
          >
            {saving ? (
              <>
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
                Saving...
              </>
            ) : (
              'Save Settings'
            )}
          </Button>
        </div>
      </StickyActionBar>

      {/* Discard confirmation */}
      {showDiscardConfirm && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 backdrop-blur-sm"
          onClick={(e) => { if (e.target === e.currentTarget) { setShowDiscardConfirm(false); setPendingNavigateTo(null); } }}
          onKeyDown={(e) => { if (e.key === 'Escape') { setShowDiscardConfirm(false); setPendingNavigateTo(null); } }}
        >
          <div
            role="dialog"
            aria-modal="true"
            aria-labelledby="discard-dialog-title"
            className="bg-surface-primary border border-edge rounded-xl p-6 max-w-sm mx-4 space-y-4 shadow-xl"
          >
            <h3 id="discard-dialog-title" className="text-sm font-semibold text-content-primary">Discard unsaved changes?</h3>
            <p className="text-sm text-content-tertiary">Your edits will be reverted to the last saved state.</p>
            <div className="flex justify-end gap-3">
              <Button variant="ghost" size="sm" onClick={() => { setShowDiscardConfirm(false); setPendingNavigateTo(null); }} autoFocus>Cancel</Button>
              <Button variant="danger" size="sm" onClick={handleDiscardChanges}>Discard</Button>
            </div>
          </div>
        </div>
      )}
    </PageTransition>
  );
}
