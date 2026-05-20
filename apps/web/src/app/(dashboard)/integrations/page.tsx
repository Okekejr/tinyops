'use client';

import { useState, useEffect, useRef } from 'react';
import { useSearchParams } from 'next/navigation';
import { motion, AnimatePresence, useReducedMotion } from 'framer-motion';
import { ExternalLink, Plug, Activity } from 'lucide-react';
import { apiClient, ApiError } from '@/lib/api-client';
import { showErrorToast } from '@/lib/error-toast';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { Skeleton } from '@/components/ui/skeleton';
import { PageTransition, StaggerList, StaggerItem } from '@/components/ui/motion';
import { InlineError } from '@/components/ui/inline-error';
import { SectionErrorBoundary } from '@/components/ui/section-error-boundary';
import { usePermissions } from '@/hooks/use-permissions';
import { useBackgroundTasks } from '@/contexts/background-tasks-context';
import { cn } from '@/lib/utils';
import { providers, getProvidersByCategory, getProviderById, type ProviderInfo } from '@/lib/integration-providers';
import { ConnectedCard } from '@/components/integrations/connected-card';
import { AvailableCard } from '@/components/integrations/available-card';
import { ConnectionWizard } from '@/components/integrations/connection-wizard';
import { UpdateCredentialsModal } from '@/components/integrations/update-credentials-modal';
import { HealthDetail } from '@/components/integrations/health-detail';
import { ObservabilityDashboard } from '@/components/integrations/observability-dashboard';

function DisconnectModal({
  provider,
  onClose,
  onConfirm,
}: {
  provider: ProviderInfo;
  onClose: () => void;
  onConfirm: () => Promise<void>;
}) {
  const [confirming, setConfirming] = useState(false);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(false);
  const [deps, setDeps] = useState<{
    rules: { id: string; name: string; mode: string; hasSchedule: boolean }[];
    schedules: number;
  } | null>(null);
  const panelRef = useRef<HTMLDivElement>(null);
  const prefersReducedMotion = useReducedMotion();

  useEffect(() => {
    let cancelled = false;
    apiClient
      .getIntegrationDependencyDetails(provider.id)
      .then((data) => { if (!cancelled) setDeps(data); })
      .catch(() => { if (!cancelled) setError(true); })
      .finally(() => { if (!cancelled) setLoading(false); });
    return () => { cancelled = true; };
  }, [provider.id]);

  useEffect(() => {
    const scrollY = window.scrollY;
    const scrollbarWidth = window.innerWidth - document.documentElement.clientWidth;
    document.body.style.position = 'fixed';
    document.body.style.top = `-${scrollY}px`;
    document.body.style.width = '100%';
    document.body.style.paddingRight = `${scrollbarWidth}px`;
    return () => {
      document.body.style.position = '';
      document.body.style.top = '';
      document.body.style.width = '';
      document.body.style.paddingRight = '';
      window.scrollTo(0, scrollY);
    };
  }, []);

  useEffect(() => {
    const prev = document.activeElement as HTMLElement | null;
    const cancelBtn = panelRef.current?.querySelector<HTMLElement>('button');
    cancelBtn?.focus();

    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') { if (!confirming) onClose(); return; }
      if (e.key !== 'Tab' || !panelRef.current) return;
      const focusable = panelRef.current.querySelectorAll<HTMLElement>(
        'button:not(:disabled), a[href], input, [tabindex]:not([tabindex="-1"])',
      );
      if (focusable.length === 0) return;
      const first = focusable[0];
      const last = focusable[focusable.length - 1];
      if (e.shiftKey && document.activeElement === first) {
        e.preventDefault(); last.focus();
      } else if (!e.shiftKey && document.activeElement === last) {
        e.preventDefault(); first.focus();
      }
    };
    document.addEventListener('keydown', handleKeyDown);
    return () => {
      document.removeEventListener('keydown', handleKeyDown);
      prev?.focus();
    };
  }, [onClose, confirming]);

  const hasImpact = deps && (deps.rules.length > 0 || deps.schedules > 0);
  const motionProps = prefersReducedMotion
    ? {}
    : {
        initial: { scale: 0.95, opacity: 0 },
        animate: { scale: 1, opacity: 1 },
        exit: { scale: 0.95, opacity: 0 },
        transition: { type: 'spring' as const, bounce: 0.15, duration: 0.3 },
      };

  return (
    <motion.div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 backdrop-blur-sm"
      onClick={() => { if (!confirming) onClose(); }}
      initial={{ opacity: 0 }}
      animate={{ opacity: 1 }}
      exit={{ opacity: 0 }}
      transition={{ duration: 0.15 }}
    >
      <motion.div
        ref={panelRef}
        role="alertdialog"
        aria-modal="true"
        aria-labelledby="disconnect-title"
        aria-describedby="disconnect-desc"
        aria-busy={loading}
        tabIndex={-1}
        className="w-full max-w-sm rounded-xl border border-edge bg-surface-secondary p-6 mx-4 outline-none"
        onClick={(e) => e.stopPropagation()}
        {...motionProps}
      >
        <h3 id="disconnect-title" className="text-sm font-semibold text-content-primary mb-3">
          Disconnect {provider.name}?
        </h3>
        <div id="disconnect-desc">
          {loading ? (
            <div className="space-y-2 mb-6">
              <Skeleton width={192} height={12} />
              <Skeleton width={128} height={12} />
            </div>
          ) : error ? (
            <div className="rounded-lg bg-warning/5 border border-warning/20 p-3 mb-6">
              <p className="text-xs text-warning">
                Could not verify dependencies. Disconnecting may disable rules
                that depend on {provider.name}.
              </p>
            </div>
          ) : hasImpact ? (
            <div className="mb-6">
              <p className="text-xs text-content-tertiary mb-3">
                This will affect {deps?.rules.length} rule
                {deps?.rules.length !== 1 ? 's' : ''}:
              </p>
              <div className="rounded-lg bg-surface-tertiary/50 border border-edge p-3 max-h-32 overflow-y-auto space-y-1.5 mb-3">
                {deps?.rules.map((rule) => (
                  <a
                    key={rule.id}
                    href={`/rules/${rule.id}`}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="flex items-center gap-2 text-xs text-content-secondary hover:text-content-primary transition-colors"
                  >
                    <span className="h-1.5 w-1.5 rounded-full bg-danger shrink-0" />
                    {rule.name}
                  </a>
                ))}
              </div>
              {(deps?.schedules ?? 0) > 0 && (
                <p className="text-xs text-content-tertiary mb-3">
                  {deps?.schedules} of these rule{deps?.schedules !== 1 ? 's have' : ' has'} active schedules that will also stop.
                </p>
              )}
              <div className="rounded-lg bg-warning/5 border border-warning/20 p-3">
                <p className="text-xs text-warning">
                  These rules will be disabled immediately. They will be automatically
                  restored to their previous mode (including live enforcement) when
                  you reconnect {provider.name}.
                </p>
              </div>
            </div>
          ) : (
            <p className="text-xs text-content-tertiary mb-6">
              No rules or schedules depend on this integration. It is safe to
              disconnect.
            </p>
          )}
        </div>

        <div className="flex items-center justify-end gap-2">
          <Button variant="ghost" size="sm" onClick={onClose} disabled={confirming}>
            Cancel
          </Button>
          <Button
            variant="danger"
            size="sm"
            onClick={async () => {
              setConfirming(true);
              try {
                await onConfirm();
                onClose();
              } catch {
                setConfirming(false);
              }
            }}
            disabled={confirming || loading}
          >
            {confirming ? 'Disconnecting...' : 'Disconnect'}
          </Button>
        </div>
      </motion.div>
    </motion.div>
  );
}

export default function IntegrationsPage() {
  const prefersReducedMotion = useReducedMotion();
  const { canManageOrg } = usePermissions();
  const { addTask, updateTask } = useBackgroundTasks();
  const searchParams = useSearchParams();
  const [activeTab, setActiveTab] = useState<'connections' | 'health'>(
    searchParams.get('tab') === 'health' ? 'health' : 'connections',
  );

  const [connectedState, setConnectedState] = useState<Record<string, boolean>>(
    Object.fromEntries(providers.map((p) => [p.id, p.id === 'email'])),
  );
  const [integrationConfigs, setIntegrationConfigs] = useState<Record<string, Record<string, unknown>>>({});
  const [healthStatus, setHealthStatus] = useState<Record<string, { healthy: boolean; checkedAt: number } | undefined>>({});
  const [refreshingProviders, setRefreshingProviders] = useState<Set<string>>(new Set());
  const [fetchError, setFetchError] = useState<string | null>(null);

  const [connectingProvider, setConnectingProvider] = useState<ProviderInfo | null>(null);
  const [configuringProvider, setConfiguringProvider] = useState<ProviderInfo | null>(null);
  const [updatingProvider, setUpdatingProvider] = useState<ProviderInfo | null>(null);
  const [disconnectingProvider, setDisconnectingProvider] = useState<ProviderInfo | null>(null);
  const [healthProvider, setHealthProvider] = useState<ProviderInfo | null>(null);

  const loadIntegrations = () => {
    setFetchError(null);
    apiClient.getIntegrations()
      .then((data) => {
        const fresh: Record<string, boolean> = Object.fromEntries(providers.map((p) => [p.id, p.id === 'email']));
        const configs: Record<string, Record<string, unknown>> = {};
        for (const integration of data as { provider: string; config?: Record<string, unknown> }[]) {
          fresh[integration.provider] = true;
          if (integration.config) configs[integration.provider] = integration.config;
        }
        setConnectedState(fresh);
        setIntegrationConfigs(configs);
      })
      .catch(() => {
        setFetchError('Unable to load integrations. Your existing connections are unaffected.');
      });
  };

  useEffect(() => { loadIntegrations(); }, []);

  useEffect(() => {
    const connectedProviders = Object.entries(connectedState)
      .filter(([id, connected]) => connected && id !== 'email')
      .map(([id]) => id);

    for (const providerId of connectedProviders) {
      apiClient.checkIntegrationHealth(providerId)
        .then((res) => setHealthStatus((prev) => ({ ...prev, [providerId]: res })))
        .catch((e) => {
          if (e instanceof ApiError && (e.code === 'SESSION_EXPIRED' || e.status === 401)) {
            setHealthStatus((prev) => ({ ...prev, [providerId]: { healthy: false, checkedAt: Date.now() } }));
          } else {
            setHealthStatus((prev) => ({ ...prev, [providerId]: undefined }));
          }
        });
    }
  }, [connectedState]);

  const [healthData, setHealthData] = useState<Record<string, { points: number[]; eventsPerDay: number } | null>>({});

  useEffect(() => {
    const connectedProviders = Object.entries(connectedState)
      .filter(([id, connected]) => connected && id !== 'email')
      .map(([id]) => id);

    for (const providerId of connectedProviders) {
      apiClient.getIntegrationHealthTimeline(providerId, 7)
        .then((data) => {
          const hasKnownSegments = data.segments.some((s) => s !== 'unknown');
          if (!hasKnownSegments) {
            setHealthData((prev) => ({ ...prev, [providerId]: null }));
            return;
          }
          const points = data.segments.map((s) => s === 'healthy' ? 1 : s === 'degraded' ? 0 : 0.5);
          const eventsPerDay = data.segments.filter((s) => s !== 'unknown').length;
          setHealthData((prev) => ({ ...prev, [providerId]: { points, eventsPerDay } }));
        })
        .catch(() => {
          setHealthData((prev) => ({ ...prev, [providerId]: null }));
        });
    }
  }, [connectedState]);

  const handleCheckNow = (providerId: string) => {
    if (refreshingProviders.has(providerId)) return;
    setRefreshingProviders((prev) => new Set(prev).add(providerId));

    const providerName = providers.find((p) => p.id === providerId)?.name ?? providerId;
    const taskId = `sync-${providerId}`;
    addTask({ id: taskId, label: `Syncing ${providerName}`, status: 'running' });

    apiClient.forceCheckIntegrationHealth(providerId)
      .then((res) => {
        setHealthStatus((prev) => ({ ...prev, [providerId]: res }));
        updateTask(taskId, { status: 'completed' });
        if (res.transitionDetected) {
          if (res.healthy) {
            toast.success(`${providerName} reconnected — notification sent`, { duration: 6000 });
          } else {
            toast.warning(`${providerName} disconnected — notification sent`, { duration: 6000 });
          }
        } else if (res.healthy) {
          toast.success(`Checked: ${providerName} is healthy`);
        } else {
          toast.error(`Still unhealthy — check your ${providerName} credentials`, { duration: 6000 });
        }
      })
      .catch(() => {
        updateTask(taskId, { status: 'failed' });
        showErrorToast(new Error(`Failed to check ${providerName} health`));
      })
      .finally(() => {
        setRefreshingProviders((prev) => {
          const next = new Set(prev);
          next.delete(providerId);
          return next;
        });
      });
  };

  const connectedProviders = providers.filter((p) => connectedState[p.id] && p.connectionType !== 'builtin');
  const availableGroups = getProvidersByCategory()
    .map((g) => ({
      ...g,
      providers: g.providers.filter((p) => !connectedState[p.id] && p.connectionType !== 'builtin'),
    }))
    .filter((g) => g.providers.length > 0);

  const handleConnect = (provider: ProviderInfo, username?: string) => {
    setConnectedState((prev) => ({ ...prev, [provider.id]: true }));
    window.dispatchEvent(new Event('tinyops:integrations-changed'));
    setConnectingProvider(null);
  };

  const handleDisconnect = async (provider: ProviderInfo) => {
    try {
      await apiClient.disconnectIntegration(provider.id);
      setConnectedState((prev) => ({ ...prev, [provider.id]: false }));
      setHealthStatus((prev) => ({ ...prev, [provider.id]: undefined }));
      window.dispatchEvent(new Event('tinyops:integrations-changed'));
    } catch (e) {
      showErrorToast(e);
      throw e;
    }
  };

  return (
    <PageTransition>
      <div className="mb-8 flex items-start justify-between">
        <div>
          <h2 className="text-xl font-semibold text-content-primary tracking-tight">Integrations</h2>
          <p className="text-sm text-content-tertiary mt-1">Connect your dev stack to unlock triggers, conditions, and actions</p>
        </div>
        <a
          href="https://docs.tinyops.cc/integrations"
          target="_blank"
          rel="noopener noreferrer"
          className="text-2xs text-accent hover:underline flex items-center gap-1 mt-1"
        >
          Learn more <ExternalLink className="h-2.5 w-2.5" />
        </a>
      </div>

      <div className="flex gap-1 mb-6 border-b border-edge pb-px">
        <button
          onClick={() => setActiveTab('connections')}
          className={cn(
            'px-3 py-1.5 text-xs font-medium rounded-t-md transition-colors relative',
            activeTab === 'connections'
              ? 'text-content-primary after:absolute after:bottom-[-1px] after:left-0 after:right-0 after:h-px after:bg-accent'
              : 'text-content-tertiary hover:text-content-secondary',
          )}
        >
          Connections
        </button>
        <button
          onClick={() => setActiveTab('health')}
          className={cn(
            'px-3 py-1.5 text-xs font-medium rounded-t-md transition-colors relative flex items-center gap-1.5',
            activeTab === 'health'
              ? 'text-content-primary after:absolute after:bottom-[-1px] after:left-0 after:right-0 after:h-px after:bg-accent'
              : 'text-content-tertiary hover:text-content-secondary',
          )}
        >
          <Activity className="h-3 w-3" />
          Health
          {Object.values(healthStatus).some(h => h?.healthy === false) && (
            <span className="h-1.5 w-1.5 rounded-full bg-warning" />
          )}
        </button>
      </div>

      {activeTab === 'health' && (
        <ObservabilityDashboard />
      )}

      {activeTab === 'connections' && fetchError && (
        <div className="mb-6">
          <InlineError message={fetchError} onRetry={loadIntegrations} />
        </div>
      )}

      {activeTab === 'connections' && <SectionErrorBoundary fallbackMessage="Unable to load integrations">
        {/* First-time hero prompt when nothing connected */}
        {connectedProviders.length === 0 && !fetchError && (
          <div className="mb-8 rounded-xl border border-dashed border-accent/30 bg-accent/[0.02] p-8 text-center">
            <Plug className="h-8 w-8 text-accent mx-auto mb-3" />
            <p className="text-sm font-medium text-content-primary mb-1">
              Start by connecting GitHub
            </p>
            <p className="text-xs text-content-tertiary mb-4">
              Unlock PR health checks, deploy safety, and automated rules.
            </p>
            {canManageOrg && (
              <Button size="sm" onClick={() => setConnectingProvider(getProviderById('github') ?? null)}>
                Connect GitHub
              </Button>
            )}
          </div>
        )}

        {/* Connected: overlapping elevated card fan */}
        {connectedProviders.length > 0 && (
          <div className="mb-12">
            <h3 className="text-xs font-medium text-content-tertiary uppercase tracking-wider mb-6">
              Connected ({connectedProviders.length})
            </h3>
            <div className="relative flex items-start justify-center py-4">
              <AnimatePresence mode="popLayout">
                {connectedProviders.map((provider, i) => {
                  const total = connectedProviders.length;
                  const rotations = [-3, 2, -1.5, 3, -2.5];
                  const offsets = [0, 20, -10, 30, -20];
                  const rotation = total === 1 ? 0 : (rotations[i % rotations.length] ?? 0);
                  const xOffset = total === 1 ? 0 : (offsets[i % offsets.length] ?? 0);
                  return (
                    <motion.div
                      key={provider.id}
                      layout={!prefersReducedMotion}
                      exit={prefersReducedMotion ? { opacity: 0 } : { opacity: 0, scale: 0.95, filter: 'blur(4px)' }}
                      transition={{ duration: 0.25, ease: [0.25, 0.46, 0.45, 0.94] }}
                      className={cn(
                        'w-full max-w-sm transition-all duration-300 hover:!rotate-0 hover:!translate-x-0 hover:z-30 hover:scale-[1.02]',
                        total > 1 && i > 0 && '-ml-8 md:-ml-12',
                      )}
                      style={{
                        transform: `rotate(${rotation}deg) translateX(${xOffset}px)`,
                        zIndex: 10 + i,
                      } as React.CSSProperties}
                    >
                      <ConnectedCard
                        provider={provider}
                        healthStatus={healthStatus[provider.id]?.healthy}
                        healthData={healthData[provider.id]}
                        healthLoading={healthStatus[provider.id] === undefined && connectedState[provider.id]}
                        username={(integrationConfigs[provider.id]?.username as string) ?? undefined}
                        repoCount={integrationConfigs[provider.id]?.repoCount as number | undefined}
                        canManage={canManageOrg}
                        checkedAt={healthStatus[provider.id]?.checkedAt}
                        isRefreshing={refreshingProviders.has(provider.id)}
                        onConfigure={() => setConfiguringProvider(provider)}
                        onUpdateCredentials={() => setUpdatingProvider(provider)}
                        onViewHealth={() => setHealthProvider(provider)}
                        onCheckNow={() => handleCheckNow(provider.id)}
                        onDisconnect={() => setDisconnectingProvider(provider)}
                      />
                    </motion.div>
                  );
                })}
              </AnimatePresence>
            </div>
          </div>
        )}

        {/* Available: clean uniform grid */}
        {(availableGroups.length > 0 || providers.some((p) => p.connectionType === 'builtin')) && (
          <div>
            <h3 className="text-xs font-medium text-content-tertiary uppercase tracking-wider mb-4">
              Available
            </h3>
            <StaggerList className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
              {availableGroups.flatMap((group) =>
                group.providers.map((provider) => (
                  <StaggerItem key={provider.id}>
                    <AvailableCard
                      provider={provider}
                      canManage={canManageOrg}
                      onConnect={() => setConnectingProvider(provider)}
                    />
                  </StaggerItem>
                ))
              )}

              {providers.filter((p) => p.connectionType === 'builtin').map((provider) => (
                <StaggerItem key={provider.id}>
                  <div className="rounded-xl border border-edge bg-surface-secondary/30 p-5 h-full flex flex-col justify-between">
                    <div>
                      <div className="flex items-center gap-3 mb-3">
                        <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-surface-tertiary">
                          <provider.icon className="h-5 w-5 text-content-primary" />
                        </div>
                        <div>
                          <h4 className="text-sm font-semibold text-content-primary">{provider.name}</h4>
                          <p className="text-2xs text-content-tertiary">{provider.description}</p>
                        </div>
                      </div>
                    </div>
                    <p className="text-2xs text-content-tertiary">Always available. No configuration needed.</p>
                  </div>
                </StaggerItem>
              ))}
            </StaggerList>
          </div>
        )}
      </SectionErrorBoundary>}

      {/* Modals */}
      <AnimatePresence>
        {connectingProvider && (
          <ConnectionWizard
            provider={connectingProvider}
            onClose={() => setConnectingProvider(null)}
            onConnect={(username) => handleConnect(connectingProvider, username)}
          />
        )}
        {configuringProvider && (
          <ConnectionWizard
            provider={configuringProvider}
            initialStep="configure"
            onClose={() => setConfiguringProvider(null)}
            onConnect={() => setConfiguringProvider(null)}
          />
        )}
        {updatingProvider && (
          <UpdateCredentialsModal
            provider={updatingProvider}
            onClose={() => setUpdatingProvider(null)}
            onUpdated={() => { setUpdatingProvider(null); loadIntegrations(); }}
          />
        )}
        {disconnectingProvider && (
          <DisconnectModal
            key={disconnectingProvider.id}
            provider={disconnectingProvider}
            onClose={() => setDisconnectingProvider(null)}
            onConfirm={async () => {
              await handleDisconnect(disconnectingProvider);
            }}
          />
        )}
        {healthProvider && (
          <HealthDetail
            provider={healthProvider}
            healthy={healthStatus[healthProvider.id]?.healthy}
            onClose={() => setHealthProvider(null)}
          />
        )}
      </AnimatePresence>
    </PageTransition>
  );
}
