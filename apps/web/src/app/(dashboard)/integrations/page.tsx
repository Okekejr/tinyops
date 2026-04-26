'use client';

import { useState, useEffect } from 'react';
import { motion, AnimatePresence } from 'framer-motion';
import { apiClient } from '@/lib/api-client';
import {
  Github,
  Triangle,
  Database,
  MessageSquare,
  Mail,
  Check,
  X,
  ExternalLink,
  Unplug,
} from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { PageTransition, StaggerList, StaggerItem } from '@/components/ui/motion';
import { cn } from '@/lib/utils';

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
  fields?: { name: string; label: string; placeholder: string; type?: string }[];
}

const providers: ProviderInfo[] = [
  { id: 'github', name: 'GitHub', description: 'PRs, issues, workflows, and webhooks', icon: Github, connected: false, checksCount: 6, actionsCount: 3, connectionType: 'credentials', fields: [{ name: 'token', label: 'Personal Access Token', placeholder: 'ghp_...', type: 'password' }, { name: 'repo', label: 'Repository', placeholder: 'owner/repo (e.g. Okekejr/tinyops)' }] },
  { id: 'vercel', name: 'Vercel', description: 'Deployments, billing, and usage metrics', icon: Triangle, connected: false, checksCount: 6, actionsCount: 2, connectionType: 'credentials', fields: [{ name: 'token', label: 'API Token', placeholder: 'Your Vercel API token', type: 'password' }] },
  { id: 'supabase', name: 'Supabase', description: 'Database, auth, and storage monitoring', icon: Database, connected: false, checksCount: 5, actionsCount: 0, connectionType: 'credentials', fields: [{ name: 'projectUrl', label: 'Project URL', placeholder: 'https://xxx.supabase.co' }, { name: 'serviceRoleKey', label: 'Service Role Key', placeholder: 'eyJhbGciOiJI...', type: 'password' }] },
  { id: 'slack', name: 'Slack', description: 'Send messages, DMs, and file uploads', icon: MessageSquare, connected: false, checksCount: 1, actionsCount: 3, connectionType: 'credentials', fields: [{ name: 'botToken', label: 'Bot Token', placeholder: 'xoxb-...', type: 'password' }] },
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

  const handleConnect = async () => {
    setValidating(true);
    setError('');
    try {
      await apiClient.connectIntegration(provider.id, values);
      onConnect();
    } catch (e) {
      setError((e as Error).message || 'Failed to connect. Check your credentials.');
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

        <div className="space-y-4">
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
              </div>
            ))}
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
          </div>
      </motion.div>
    </motion.div>
  );
}

function DisconnectModal({
  provider,
  affectedRules,
  onClose,
  onConfirm,
}: {
  provider: ProviderInfo;
  affectedRules: string[];
  onClose: () => void;
  onConfirm: () => void;
}) {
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
        {affectedRules.length > 0 ? (
          <div className="mb-6">
            <p className="text-xs text-content-tertiary mb-3">
              This will disable {affectedRules.length} rule{affectedRules.length > 1 ? 's' : ''} that depend on {provider.name}:
            </p>
            <ul className="space-y-1">
              {affectedRules.map((name) => (
                <li key={name} className="text-xs text-content-secondary flex items-center gap-2">
                  <div className="h-1.5 w-1.5 rounded-full bg-warning" />
                  {name}
                </li>
              ))}
            </ul>
          </div>
        ) : (
          <p className="text-xs text-content-tertiary mb-6">
            No active rules depend on this integration.
          </p>
        )}
        <div className="flex items-center justify-end gap-2">
          <Button variant="ghost" size="sm" onClick={onClose}>Cancel</Button>
          <Button variant="danger" size="sm" onClick={onConfirm}>
            <Unplug className="h-3.5 w-3.5" />
            Disconnect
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

  useEffect(() => {
    apiClient.getIntegrations()
      .then((data) => {
        const state: Record<string, boolean> = { email: true };
        for (const integration of data as { provider: string }[]) {
          state[integration.provider] = true;
        }
        setConnectedState((prev) => ({ ...prev, ...state }));
      })
      .catch(() => {});
  }, []);

  return (
    <PageTransition>
      <div className="mb-8">
        <h2 className="text-xl font-semibold text-content-primary tracking-tight">Integrations</h2>
        <p className="text-sm text-content-tertiary mt-1">Connect your dev stack to unlock triggers, conditions, and actions</p>
      </div>

      <StaggerList className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
        {providers.map((provider) => {
          const isConnected = connectedState[provider.id];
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
                      <Check className="h-3 w-3 mr-0.5" />
                      Connected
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

                {provider.connectionType === 'builtin' ? (
                  <div className="text-2xs text-content-tertiary">Built-in &mdash; always available</div>
                ) : isConnected ? (
                  <Button
                    variant="ghost"
                    size="sm"
                    className="text-content-tertiary hover:text-danger"
                    onClick={() => setDisconnectingProvider(provider)}
                  >
                    <Unplug className="h-3.5 w-3.5" />
                    Disconnect
                  </Button>
                ) : (
                  <Button variant="secondary" size="sm" onClick={() => setConnectingProvider(provider)}>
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
            affectedRules={disconnectingProvider.id === 'github' ? ['PR Without Tests', 'Deploy Notification'] : disconnectingProvider.id === 'slack' ? ['Vercel Cost Guard'] : []}
            onClose={() => setDisconnectingProvider(null)}
            onConfirm={() => {
              setConnectedState({ ...connectedState, [disconnectingProvider.id]: false });
              setDisconnectingProvider(null);
            }}
          />
        )}
      </AnimatePresence>
    </PageTransition>
  );
}
