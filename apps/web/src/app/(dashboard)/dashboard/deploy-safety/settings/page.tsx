'use client';

import { useEffect, useState, useCallback, useRef } from 'react';
import { useRouter } from 'next/navigation';
import { AnimatePresence, motion } from 'framer-motion';
import { ArrowLeft, Loader2, Lock, X } from 'lucide-react';
import Link from 'next/link';
import { Button } from '@/components/ui/button';
import { usePermissions } from '@/hooks/use-permissions';
import { PageTransition } from '@/components/ui/motion';
import { RuleConfigCard } from '@/components/pr-health/rule-config-card';
import { InfoTooltip } from '@/components/ui/info-tooltip';
import { StatusPulse } from '@/components/ui/status-pulse';
import { apiClient } from '@/lib/api-client';
import { DEPLOY_SAFETY_PACK_ID, DEPLOY_SAFETY_RULES } from '@tinyops/shared';
import { NotificationPreferences } from '@/components/dashboard/notification-preferences';
import { Skeleton } from '@/components/ui/skeleton';
import { toast } from 'sonner';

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
  const [ruleStates, setRuleStates] = useState<RuleState[]>([]);
  const [deactivating, setDeactivating] = useState(false);

  const [config, setConfig] = useState<DeploySafetyConfig>({});
  const [saving, setSaving] = useState(false);
  const [testing, setTesting] = useState(false);
  const [testResult, setTestResult] = useState<TestResult | null>(null);
  const [configDirty, setConfigDirty] = useState(false);
  const [urlError, setUrlError] = useState('');
  const autoDismissTimer = useRef<ReturnType<typeof setTimeout>>();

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

  useEffect(() => {
    loadSettings();
    return () => clearTimeout(autoDismissTimer.current);
  }, []);

  const loadSettings = async () => {
    try {
      const [packRules, packConfig] = await Promise.all([
        apiClient.getPackRules(DEPLOY_SAFETY_PACK_ID) as Promise<Array<{ id: string; name: string }>>,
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
          enabled: !!dbRule,
        };
      });
      setRuleStates(states);
      setConfig(packConfig ?? {});
    } catch {
      // Failed to load
    } finally {
      setLoading(false);
    }
  };

  const updateField = useCallback((field: keyof DeploySafetyConfig, value: string | number) => {
    setConfig((prev) => ({ ...prev, [field]: value }));
    setConfigDirty(true);
    if (field === 'healthUrl') setTestResult(null);
  }, []);

  const handleSaveConfig = async () => {
    setSaving(true);
    try {
      await apiClient.updateDeploySafetyConfig(config as Record<string, unknown>);
      toast.success('Settings saved');
      setConfigDirty(false);
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Failed to save settings';
      toast.error(message);
    } finally {
      setSaving(false);
    }
  };

  const handleTestEndpoint = async () => {
    if (!config.healthUrl) return;
    setTesting(true);
    setTestResult(null);
    try {
      const result = await apiClient.testHealthEndpoint(config.healthUrl);
      setTestResult(result);
      if (result.healthy) {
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

  const handleDeactivate = async () => {
    setDeactivating(true);
    try {
      await apiClient.deactivatePack(DEPLOY_SAFETY_PACK_ID);
      router.push('/dashboard/deploy-safety');
    } catch {
      toast.error('Failed to disable pack. Please try again.');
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

  return (
    <PageTransition className="space-y-6">
      <div className="flex items-center gap-3">
        <button
          onClick={() => router.push('/dashboard/deploy-safety')}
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
            onToggle={canManagePacks ? () => {} : undefined}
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
                disabled={testing || !config.healthUrl || !!urlError}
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
              value={config.delayMinutes ?? 5}
              onChange={(e) => updateField('delayMinutes', parseInt(e.target.value, 10) || 5)}
              disabled={!canManagePacks}
              className="w-24 rounded-md border border-edge bg-bg-base px-3 py-2 text-sm text-content-primary focus:outline-none focus:border-accent/50 focus:ring-1 focus:ring-accent/20"
            />
            <p className="text-2xs text-content-tertiary">Wait this many minutes after a deploy before checking health (1-30).</p>
          </div>

          {/* Deploy Branch */}
          <div className="space-y-1.5">
            <label className="text-xs font-medium text-content-secondary">Deploy branch</label>
            <input
              type="text"
              value={config.deployBranch ?? 'main'}
              onChange={(e) => updateField('deployBranch', e.target.value)}
              disabled={!canManagePacks}
              placeholder="main"
              className="w-48 rounded-md border border-edge bg-bg-base px-3 py-2 text-sm text-content-primary placeholder:text-content-placeholder focus:outline-none focus:border-accent/50 focus:ring-1 focus:ring-accent/20"
            />
            <p className="text-2xs text-content-tertiary">Health checks only run for deploys to this branch, not preview deployments.</p>
          </div>

          {/* Vercel Project */}
          <div className="space-y-1.5">
            <label className="text-xs font-medium text-content-secondary">Vercel project name</label>
            <input
              type="text"
              value={config.vercelProject ?? ''}
              onChange={(e) => updateField('vercelProject', e.target.value)}
              disabled={!canManagePacks}
              placeholder="my-project"
              className="w-64 rounded-md border border-edge bg-bg-base px-3 py-2 text-sm text-content-primary placeholder:text-content-placeholder focus:outline-none focus:border-accent/50 focus:ring-1 focus:ring-accent/20"
            />
            <p className="text-2xs text-content-tertiary">
              Find this in your Vercel dashboard → Project Settings. Used for rollback and deployment status.
            </p>
          </div>

          {/* Save */}
          <div className="flex items-center gap-3 pt-2">
            <Button
              variant="primary"
              size="sm"
              onClick={handleSaveConfig}
              disabled={saving || !configDirty || !canManagePacks}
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
            {configDirty && (
              <span className="text-2xs text-warning">Unsaved changes</span>
            )}
          </div>
        </div>
      </div>

      {/* Notifications */}
      <div className="border-t border-edge pt-6">
        <NotificationPreferences
          packId="deploy-safety"
          currentPreferences={{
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
      </div>

      <div className="border-t border-edge pt-6">
        {canManagePacks ? (
          <>
            <Button
              variant="danger"
              size="sm"
              onClick={handleDeactivate}
              disabled={deactivating}
            >
              {deactivating ? 'Disabling...' : 'Disable Deploy Safety Pack'}
            </Button>
            <p className="text-2xs text-content-tertiary mt-2">
              This will remove all Deploy Safety rules and stop monitoring. Your configuration settings will be preserved.
            </p>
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
    </PageTransition>
  );
}
