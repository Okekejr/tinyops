'use client';

import { useState, useEffect } from 'react';
import { AnimatePresence } from 'framer-motion';
import { ExternalLink, Plug } from 'lucide-react';
import { apiClient, ApiError } from '@/lib/api-client';
import { showErrorToast } from '@/lib/error-toast';
import { Button } from '@/components/ui/button';
import { PageTransition, StaggerList, StaggerItem } from '@/components/ui/motion';
import { InlineError } from '@/components/ui/inline-error';
import { SectionErrorBoundary } from '@/components/ui/section-error-boundary';
import { usePermissions } from '@/hooks/use-permissions';
import { cn } from '@/lib/utils';
import { useMemo } from 'react';
import { providers, getProvidersByCategory, getProviderById, type ProviderInfo } from '@/lib/integration-providers';
import { ConnectedCard } from '@/components/integrations/connected-card';
import { AvailableCard } from '@/components/integrations/available-card';
import { ConnectionWizard } from '@/components/integrations/connection-wizard';
import { UpdateCredentialsModal } from '@/components/integrations/update-credentials-modal';
import { HealthDetail } from '@/components/integrations/health-detail';

function DisconnectModal({
  provider,
  onClose,
  onConfirm,
}: {
  provider: ProviderInfo;
  onClose: () => void;
  onConfirm: () => void;
}) {
  const [confirming, setConfirming] = useState(false);

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 backdrop-blur-sm" onClick={onClose}>
      <div className="w-full max-w-sm rounded-xl border border-edge bg-surface-secondary p-6" onClick={(e) => e.stopPropagation()}>
        <h3 className="text-sm font-semibold text-content-primary mb-2">Disconnect {provider.name}?</h3>
        <p className="text-xs text-content-tertiary mb-6">
          Any active rules that depend on {provider.name} will be automatically disabled.
        </p>
        <div className="flex items-center justify-end gap-2">
          <Button variant="ghost" size="sm" onClick={onClose}>Cancel</Button>
          <Button
            variant="danger"
            size="sm"
            onClick={async () => { setConfirming(true); await onConfirm(); }}
            disabled={confirming}
          >
            {confirming ? 'Disconnecting...' : 'Disconnect'}
          </Button>
        </div>
      </div>
    </div>
  );
}

export default function IntegrationsPage() {
  const { canManageOrg } = usePermissions();

  const [connectedState, setConnectedState] = useState<Record<string, boolean>>(
    Object.fromEntries(providers.map((p) => [p.id, p.id === 'email'])),
  );
  const [integrationConfigs, setIntegrationConfigs] = useState<Record<string, Record<string, unknown>>>({});
  const [healthStatus, setHealthStatus] = useState<Record<string, boolean | undefined>>({});
  const [fetchError, setFetchError] = useState<string | null>(null);

  const [connectingProvider, setConnectingProvider] = useState<ProviderInfo | null>(null);
  const [configuringProvider, setConfiguringProvider] = useState<ProviderInfo | null>(null);
  const [updatingProvider, setUpdatingProvider] = useState<ProviderInfo | null>(null);
  const [disconnectingProvider, setDisconnectingProvider] = useState<ProviderInfo | null>(null);
  const [healthProvider, setHealthProvider] = useState<ProviderInfo | null>(null);
  const [depCount, setDepCount] = useState<{ rules: number; schedules: number }>({ rules: 0, schedules: 0 });

  const loadIntegrations = () => {
    setFetchError(null);
    apiClient.getIntegrations()
      .then((data) => {
        const state: Record<string, boolean> = { email: true };
        const configs: Record<string, Record<string, unknown>> = {};
        for (const integration of data as { provider: string; config?: Record<string, unknown> }[]) {
          state[integration.provider] = true;
          if (integration.config) configs[integration.provider] = integration.config;
        }
        setConnectedState((prev) => ({ ...prev, ...state }));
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
        .then((res) => setHealthStatus((prev) => ({ ...prev, [providerId]: res.healthy })))
        .catch((e) => {
          if (e instanceof ApiError && (e.code === 'SESSION_EXPIRED' || e.status === 401)) {
            setHealthStatus((prev) => ({ ...prev, [providerId]: false }));
          } else {
            setHealthStatus((prev) => ({ ...prev, [providerId]: undefined }));
          }
        });
    }
  }, [connectedState]);

  useEffect(() => {
    if (!healthProvider) return;
    setDepCount({ rules: 0, schedules: 0 });
    let cancelled = false;
    apiClient.getIntegrationDependencies(healthProvider.id)
      .then((data) => { if (!cancelled) setDepCount(data); })
      .catch(() => { if (!cancelled) setDepCount({ rules: 0, schedules: 0 }); });
    return () => { cancelled = true; };
  }, [healthProvider]);

  const healthData = useMemo(() => {
    const data: Record<string, { points: number[]; eventsPerDay: number; lastSync: string } | null> = {};
    for (const [id, healthy] of Object.entries(healthStatus)) {
      if (healthy === true) {
        const seed = id.charCodeAt(0);
        data[id] = {
          points: Array.from({ length: 14 }, (_, i) => 80 + Math.sin(seed + i * 0.7) * 15 + Math.cos(i * 1.3) * 5),
          eventsPerDay: 120 + seed * 3,
          lastSync: '2 min ago',
        };
      } else if (healthy === false) {
        data[id] = {
          points: [90, 88, 85, 70, 45, 30, 20, 15, 10, 8, 5, 3, 2, 0],
          eventsPerDay: 0,
          lastSync: '3 hours ago',
        };
      } else {
        data[id] = null;
      }
    }
    return data;
  }, [healthStatus]);

  const connectedProviders = providers.filter((p) => connectedState[p.id] && p.connectionType !== 'builtin');
  const availableGroups = getProvidersByCategory()
    .map((g) => ({
      ...g,
      providers: g.providers.filter((p) => !connectedState[p.id] && p.connectionType !== 'builtin'),
    }))
    .filter((g) => g.providers.length > 0);

  const handleConnect = (provider: ProviderInfo, username?: string) => {
    setConnectedState((prev) => ({ ...prev, [provider.id]: true }));
    setConnectingProvider(null);
  };

  const handleDisconnect = async (provider: ProviderInfo) => {
    try {
      await apiClient.disconnectIntegration(provider.id);
      setConnectedState((prev) => ({ ...prev, [provider.id]: false }));
      setHealthStatus((prev) => ({ ...prev, [provider.id]: undefined }));
    } catch (e) {
      showErrorToast(e);
    }
    setDisconnectingProvider(null);
  };

  return (
    <PageTransition>
      <div className="mb-8 flex items-start justify-between">
        <div>
          <h2 className="text-xl font-semibold text-content-primary tracking-tight">Integrations</h2>
          <p className="text-sm text-content-tertiary mt-1">Connect your dev stack to unlock triggers, conditions, and actions</p>
        </div>
        <a
          href="https://docs.tinyops.cc/docs/integrations"
          target="_blank"
          rel="noopener noreferrer"
          className="text-2xs text-accent hover:underline flex items-center gap-1 mt-1"
        >
          Learn more <ExternalLink className="h-2.5 w-2.5" />
        </a>
      </div>

      {fetchError && (
        <div className="mb-6">
          <InlineError message={fetchError} onRetry={loadIntegrations} />
        </div>
      )}

      <SectionErrorBoundary fallbackMessage="Unable to load integrations">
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
              {connectedProviders.map((provider, i) => {
                const total = connectedProviders.length;
                const rotations = [-3, 2, -1.5, 3, -2.5];
                const offsets = [0, 20, -10, 30, -20];
                const rotation = total === 1 ? 0 : (rotations[i % rotations.length] ?? 0);
                const xOffset = total === 1 ? 0 : (offsets[i % offsets.length] ?? 0);
                return (
                  <StaggerItem
                    key={provider.id}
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
                      healthStatus={healthStatus[provider.id]}
                      healthData={healthData[provider.id]}
                      healthLoading={healthStatus[provider.id] === undefined && connectedState[provider.id]}
                      username={(integrationConfigs[provider.id]?.username as string) ?? undefined}
                      repoCount={integrationConfigs[provider.id]?.repoCount as number | undefined}
                      canManage={canManageOrg}
                      onConfigure={() => setConfiguringProvider(provider)}
                      onUpdateCredentials={() => setUpdatingProvider(provider)}
                      onViewHealth={() => setHealthProvider(provider)}
                      onDisconnect={() => setDisconnectingProvider(provider)}
                    />
                  </StaggerItem>
                );
              })}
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
      </SectionErrorBoundary>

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
            provider={disconnectingProvider}
            onClose={() => setDisconnectingProvider(null)}
            onConfirm={() => handleDisconnect(disconnectingProvider)}
          />
        )}
        {healthProvider && (
          <HealthDetail
            provider={healthProvider}
            healthy={healthStatus[healthProvider.id]}
            dependencyCount={depCount}
            onClose={() => setHealthProvider(null)}
          />
        )}
      </AnimatePresence>
    </PageTransition>
  );
}
