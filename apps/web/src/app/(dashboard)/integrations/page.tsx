'use client';

import { useState, useEffect } from 'react';
import { motion, AnimatePresence } from 'framer-motion';
import { apiClient, ApiError } from '@/lib/api-client';
import {
  Github,
  Triangle,
  Database,
  MessageSquare,
  Mail,
  Check,
  X,
  Info,
  Unplug,
} from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { PageTransition, StaggerList, StaggerItem } from '@/components/ui/motion';
import { cn } from '@/lib/utils';
import { formatErrorForUser } from '@/lib/format-error';
import { InlineError } from '@/components/ui/inline-error';

type Provider = 'github' | 'vercel' | 'supabase' | 'slack' | 'email';

interface ProviderInfo {
  id: Provider;
  name: string;
  description: string;
  icon: React.ElementType;
  connected: boolean;
  checksCount: number;
  actionsCount: number;
  connectionType: 'oauth' | 'token' | 'credentials' | 'builtin';
  fields?: { name: string; label: string; placeholder: string; type?: string; helpUrl?: string; helpText?: string }[];
  scopeHint?: string;
}

const providers: ProviderInfo[] = [
  { id: 'github', name: 'GitHub', description: 'PRs, issues, workflows, and webhooks', icon: Github, connected: false, checksCount: 6, actionsCount: 3, connectionType: 'credentials', fields: [{ name: 'token', label: 'Personal Access Token', placeholder: 'ghp_...', type: 'password' }], scopeHint: 'Requires repo scope' },
  { id: 'vercel', name: 'Vercel', description: 'Deployments, billing, and usage metrics', icon: Triangle, connected: false, checksCount: 6, actionsCount: 2, connectionType: 'credentials', fields: [{ name: 'token', label: 'API Token', placeholder: 'Your Vercel API token', type: 'password', helpUrl: 'https://vercel.com/account/tokens', helpText: 'Create a token' }], scopeHint: 'Requires an API token with full account access' },
  { id: 'supabase', name: 'Supabase', description: 'Database and auth monitoring', icon: Database, connected: false, checksCount: 2, actionsCount: 0, connectionType: 'credentials', fields: [{ name: 'projectUrl', label: 'Project URL', placeholder: 'https://xxx.supabase.co' }, { name: 'serviceRoleKey', label: 'Service Role Key', placeholder: 'eyJhbGciOiJI...', type: 'password', helpText: 'Found in Project Settings > API' }] },
  { id: 'slack', name: 'Slack', description: 'Send messages, DMs, and file uploads', icon: MessageSquare, connected: false, checksCount: 1, actionsCount: 3, connectionType: 'credentials', fields: [{ name: 'botToken', label: 'Bot Token', placeholder: 'xoxb-...', type: 'password', helpUrl: 'https://api.slack.com/apps', helpText: 'Find in OAuth & Permissions' }], scopeHint: 'Requires a Slack bot with channels:read, chat:write, files:write' },
  { id: 'email', name: 'Email', description: 'Send transactional emails via Resend', icon: Mail, connected: true, checksCount: 0, actionsCount: 1, connectionType: 'builtin' },
];

function ConnectModal({
  provider,
  onClose,
  onConnect,
}: {
  provider: ProviderInfo;
  onClose: () => void;
  onConnect: () => void;
}) {
  const [values, setValues] = useState<Record<string, string>>({});
  const [validating, setValidating] = useState(false);
  const [error, setError] = useState('');
  const [success, setSuccess] = useState<{ username?: string } | null>(null);

  const handleConnect = async () => {
    setValidating(true);
    setError('');
    try {
      const result = await apiClient.connectIntegration(provider.id, values) as { _username?: string };
      setSuccess({ username: result._username });
      setTimeout(() => {
        onConnect();
      }, 1500);
    } catch (e) {
      setError(formatErrorForUser(e));
    } finally {
      setValidating(false);
    }
  };

  return (
    <motion.div
      initial={{ opacity: 0 }}
      animate={{ opacity: 1 }}
      exit={{ opacity: 0 }}
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 backdrop-blur-sm"
      onClick={onClose}
    >
      <motion.div
        initial={{ scale: 0.95, opacity: 0 }}
        animate={{ scale: 1, opacity: 1 }}
        exit={{ scale: 0.95, opacity: 0 }}
        transition={{ type: 'spring', bounce: 0.15, duration: 0.3 }}
        className="w-full max-w-md rounded-xl border border-edge bg-surface-secondary p-6"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between mb-6">
          <div className="flex items-center gap-3">
            <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-surface-tertiary">
              <provider.icon className="h-5 w-5 text-content-primary" />
            </div>
            <div>
              <h3 className="text-sm font-semibold text-content-primary">Connect {provider.name}</h3>
              <p className="text-2xs text-content-tertiary">{provider.description}</p>
            </div>
          </div>
          <button onClick={onClose} className="flex h-7 w-7 items-center justify-center rounded-lg hover:bg-surface-tertiary transition-colors">
            <X className="h-4 w-4 text-content-tertiary" />
          </button>
        </div>

        <AnimatePresence mode="wait">
          {success ? (
            <motion.div
              key="success"
              initial={{ opacity: 0, scale: 0.9 }}
              animate={{ opacity: 1, scale: 1 }}
              className="flex flex-col items-center gap-3 py-8"
            >
              <motion.div
                initial={{ scale: 0 }}
                animate={{ scale: 1 }}
                transition={{ type: 'spring', bounce: 0.5, duration: 0.5 }}
                className="flex h-12 w-12 items-center justify-center rounded-full bg-success/10"
              >
                <Check className="h-6 w-6 text-success" />
              </motion.div>
              <p className="text-sm font-medium text-content-primary">
                Connected{success.username ? ` as @${success.username}` : ''}
              </p>
            </motion.div>
          ) : (
            <motion.div key="form" className="space-y-4">
              {provider.fields?.map((field) => (
                <div key={field.name} className="space-y-1.5">
                  <label className="text-xs font-medium text-content-secondary">{field.label}</label>
                  <input
                    type={field.type ?? 'text'}
                    placeholder={field.placeholder}
                    value={values[field.name] ?? ''}
                    onChange={(e) => setValues({ ...values, [field.name]: e.target.value })}
                    className="w-full h-9 px-3 rounded-lg bg-surface-primary border border-edge text-sm text-content-primary placeholder:text-content-tertiary focus:outline-none focus:ring-2 focus:ring-accent/30 focus:border-accent/40 transition-all"
                  />
                  {field.helpUrl ? (
                    <a href={field.helpUrl} target="_blank" rel="noopener noreferrer" className="text-2xs text-accent hover:underline">
                      {field.helpText ?? 'Where to find this'}
                    </a>
                  ) : field.helpText ? (
                    <p className="text-2xs text-content-tertiary">{field.helpText}</p>
                  ) : null}
                </div>
              ))}
              {provider.scopeHint && (
                <p className="text-2xs text-content-tertiary flex items-center gap-1.5">
                  <Info className="h-3 w-3 shrink-0" />
                  {provider.scopeHint}
                </p>
              )}
              {error && (
                <motion.p initial={{ opacity: 0 }} animate={{ opacity: 1 }} className="text-xs text-danger">
                  {error}
                </motion.p>
              )}
              <Button
                size="md"
                className="w-full mt-2"
                disabled={validating || !provider.fields?.every((f) => values[f.name])}
                onClick={handleConnect}
              >
                {validating ? (
                  <>
                    <motion.div animate={{ rotate: 360 }} transition={{ duration: 1, repeat: Infinity, ease: 'linear' }}>
                      <Database className="h-3.5 w-3.5" />
                    </motion.div>
                    Validating...
                  </>
                ) : (
                  'Connect'
                )}
              </Button>
            </motion.div>
          )}
        </AnimatePresence>
      </motion.div>
    </motion.div>
  );
}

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

  const handleConfirm = async () => {
    setConfirming(true);
    await onConfirm();
  };

  return (
    <motion.div
      initial={{ opacity: 0 }}
      animate={{ opacity: 1 }}
      exit={{ opacity: 0 }}
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 backdrop-blur-sm"
      onClick={onClose}
    >
      <motion.div
        initial={{ scale: 0.95, opacity: 0 }}
        animate={{ scale: 1, opacity: 1 }}
        exit={{ scale: 0.95, opacity: 0 }}
        transition={{ type: 'spring', bounce: 0.15, duration: 0.3 }}
        className="w-full max-w-sm rounded-xl border border-edge bg-surface-secondary p-6"
        onClick={(e) => e.stopPropagation()}
      >
        <h3 className="text-sm font-semibold text-content-primary mb-2">
          Disconnect {provider.name}?
        </h3>
        <p className="text-xs text-content-tertiary mb-6">
          Any active rules that depend on {provider.name} will be automatically disabled.
        </p>
        <div className="flex items-center justify-end gap-2">
          <Button variant="ghost" size="sm" onClick={onClose}>Cancel</Button>
          <Button variant="danger" size="sm" onClick={handleConfirm} disabled={confirming}>
            <Unplug className="h-3.5 w-3.5" />
            {confirming ? 'Disconnecting...' : 'Disconnect'}
          </Button>
        </div>
      </motion.div>
    </motion.div>
  );
}

export default function IntegrationsPage() {
  const [connectingProvider, setConnectingProvider] = useState<ProviderInfo | null>(null);
  const [disconnectingProvider, setDisconnectingProvider] = useState<ProviderInfo | null>(null);
  const [connectedState, setConnectedState] = useState<Record<string, boolean>>(
    Object.fromEntries(providers.map((p) => [p.id, p.id === 'email'])),
  );
  const [integrationConfigs, setIntegrationConfigs] = useState<Record<string, Record<string, unknown>>>({});
  const [healthStatus, setHealthStatus] = useState<Record<string, boolean | undefined>>({});
  const [fetchError, setFetchError] = useState<string | null>(null);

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
        setFetchError('Unable to load integrations — your existing connections are unaffected.');
      });
  };

  useEffect(() => {
    loadIntegrations();
  }, []);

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
          }
          // Network error: leave health status unchanged (unknown, not broken)
        });
    }
  }, [connectedState]);

  return (
    <PageTransition>
      <div className="mb-8">
        <h2 className="text-xl font-semibold text-content-primary tracking-tight">Integrations</h2>
        <p className="text-sm text-content-tertiary mt-1">Connect your dev stack to unlock triggers, conditions, and actions</p>
      </div>

      {fetchError && (
        <div className="mb-6">
          <InlineError message={fetchError} onRetry={loadIntegrations} />
        </div>
      )}

      <StaggerList className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
        {providers.map((provider) => {
          const isConnected = connectedState[provider.id];
          const config = integrationConfigs[provider.id];
          const hasLegacyRepo = config?.hasLegacyRepo === true;
          return (
            <StaggerItem key={provider.id}>
              <div className={cn(
                'rounded-xl border p-5 transition-all duration-200 group',
                isConnected
                  ? 'border-accent/20 bg-accent/[0.02]'
                  : 'border-edge hover:border-edge-secondary bg-surface-secondary/30',
              )}>
                <div className="flex items-start justify-between mb-4">
                  <div className="flex h-11 w-11 items-center justify-center rounded-xl bg-surface-tertiary group-hover:bg-surface-elevated transition-colors">
                    <provider.icon className="h-5 w-5 text-content-primary" />
                  </div>
                  {isConnected && (
                    <Badge variant="accent">
                      <span className={cn(
                        'h-1.5 w-1.5 rounded-full mr-1',
                        healthStatus[provider.id] === undefined ? 'bg-content-tertiary' :
                        healthStatus[provider.id] ? 'bg-success' : 'bg-danger',
                      )} />
                      {healthStatus[provider.id] === false ? 'Token Issue' : 'Connected'}
                    </Badge>
                  )}
                </div>

                <h3 className="text-sm font-semibold text-content-primary mb-1">{provider.name}</h3>
                <p className="text-xs text-content-tertiary leading-relaxed mb-4">{provider.description}</p>

                {isConnected && (
                  <div className="flex items-center gap-3 mb-4 text-2xs text-content-tertiary">
                    {provider.checksCount > 0 && <span>{provider.checksCount} checks</span>}
                    {provider.checksCount > 0 && provider.actionsCount > 0 && <span className="text-edge-secondary">&middot;</span>}
                    {provider.actionsCount > 0 && <span>{provider.actionsCount} actions</span>}
                  </div>
                )}

                {isConnected && hasLegacyRepo && (
                  <div className="mb-4 rounded-lg bg-accent/5 border border-accent/10 px-3 py-2">
                    <p className="text-2xs text-content-secondary">
                      Your GitHub connection has a default repo. You can now select different repos per rule.
                    </p>
                  </div>
                )}

                {provider.connectionType === 'builtin' ? (
                  <div className="text-2xs text-content-tertiary">Built-in &mdash; always available</div>
                ) : isConnected ? (
                  <Button
                    variant="ghost"
                    size="sm"
                    className="text-content-tertiary hover:text-danger"
                    onClick={() => setDisconnectingProvider(provider)}
                    disabled={!!fetchError}
                  >
                    <Unplug className="h-3.5 w-3.5" />
                    Disconnect
                  </Button>
                ) : (
                  <Button variant="secondary" size="sm" onClick={() => setConnectingProvider(provider)} disabled={!!fetchError}>
                    Connect
                  </Button>
                )}
              </div>
            </StaggerItem>
          );
        })}
      </StaggerList>

      <AnimatePresence>
        {connectingProvider && (
          <ConnectModal
            provider={connectingProvider}
            onClose={() => setConnectingProvider(null)}
            onConnect={() => {
              setConnectedState({ ...connectedState, [connectingProvider.id]: true });
              setConnectingProvider(null);
            }}
          />
        )}
        {disconnectingProvider && (
          <DisconnectModal
            provider={disconnectingProvider}
            onClose={() => setDisconnectingProvider(null)}
            onConfirm={async () => {
              try {
                const result = await apiClient.disconnectIntegration(disconnectingProvider.id) as { disabledRules?: { name: string }[] };
                void result;
              } catch {}
              setConnectedState({ ...connectedState, [disconnectingProvider.id]: false });
              setHealthStatus((prev) => ({ ...prev, [disconnectingProvider.id]: undefined }));
              setDisconnectingProvider(null);
            }}
          />
        )}
      </AnimatePresence>
    </PageTransition>
  );
}
