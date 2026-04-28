'use client';

import { useState, useEffect, useRef, useCallback } from 'react';
import { motion, AnimatePresence } from 'framer-motion';
import { useRouter } from 'next/navigation';
import {
  Check,
  ArrowRight,
  ArrowLeft,
  ShieldCheck,
  AlertCircle,
  Github,
  Triangle,
  Database,
  MessageSquare,
} from 'lucide-react';
import { Button } from '@/components/ui/button';
import { cn } from '@/lib/utils';
import { apiClient } from '@/lib/api-client';
import { RepoPickerCombobox } from '@/components/rule-builder/repo-picker';
import { PackScanReveal } from '@/components/onboarding/pack-scan-reveal';
import { HealthScoreGauge } from '@/components/pr-health/health-score-gauge';
import { PACK_REGISTRY } from '@tinyops/shared';
import { useSession } from 'next-auth/react';
import { saveOnboardingProgress, clearOnboardingProgress } from '@/lib/onboarding-persistence';
import { ProgressSavedIndicator } from './progress-saved-indicator';

const providerMeta: Record<string, { icon: typeof Github; label: string; tokenLabel: string; placeholder: string; helpUrl?: string }> = {
  github: { icon: Github, label: 'GitHub', tokenLabel: 'Personal Access Token', placeholder: 'ghp_...', helpUrl: 'https://github.com/settings/tokens/new?scopes=repo&description=TinyOps' },
  vercel: { icon: Triangle, label: 'Vercel', tokenLabel: 'API Token', placeholder: 'Your Vercel API token' },
  supabase: { icon: Database, label: 'Supabase', tokenLabel: 'Service Role Key', placeholder: 'eyJhbGciOiJI...' },
  slack: { icon: MessageSquare, label: 'Slack', tokenLabel: 'Bot Token', placeholder: 'xoxb-...' },
};

interface PackOnboardingProps {
  packId: string;
  onBack: () => void;
  initialState?: Record<string, unknown>;
  isResuming?: boolean;
}

export function PackOnboarding({ packId, onBack, initialState, isResuming: isResumingProp }: PackOnboardingProps) {
  const router = useRouter();
  const pack = PACK_REGISTRY[packId];

  const { data: session } = useSession();
  const orgId = (session as { user?: { orgId?: string } })?.user?.orgId ?? '';

  const hydratedStep = initialState && typeof initialState.step === 'number' ? initialState.step : 1;
  const [step, setStep] = useState(hydratedStep);
  const [connectedProviders, setConnectedProviders] = useState<Set<string>>(new Set());
  const [checkingIntegrations, setCheckingIntegrations] = useState(true);
  const [currentProvider, setCurrentProvider] = useState<string | null>(null);
  const [token, setToken] = useState('');
  const [connecting, setConnecting] = useState(false);
  const [connectError, setConnectError] = useState('');

  const [selectedRepo, setSelectedRepo] = useState(
    initialState && typeof initialState.selectedRepo === 'string' ? initialState.selectedRepo : '',
  );
  const [threshold, setThreshold] = useState(
    initialState && typeof initialState.threshold === 'number' ? initialState.threshold : 50,
  );
  const [channel, setChannel] = useState(
    initialState && typeof initialState.channel === 'string' ? initialState.channel : '#alerts',
  );

  const [scanComplete, setScanComplete] = useState(false);
  const [activating, setActivating] = useState(false);
  const [wasRegressed, setWasRegressed] = useState(false);
  const [regressionProvider, setRegressionProvider] = useState('');
  const [isResuming, setIsResuming] = useState(!!isResumingProp);
  const [lastSavedAt, setLastSavedAt] = useState<number | null>(null);

  const highWaterStepRef = useRef(hydratedStep);
  const saveDebounceRef = useRef<ReturnType<typeof setTimeout>>();

  const requiredProviders = pack?.requiredIntegrations ?? [];

  const stepLabels: Record<number, string> = {
    1: 'Connect integrations',
    2: 'Configure',
    3: 'Scan',
    4: 'Activate',
  };

  function buildCompletedSummary(s: number, providers: Set<string>, repo: string): string {
    const parts: string[] = [];
    if (providers.size > 0) {
      const labels = [...providers]
        .map(p => providerMeta[p]?.label ?? p.charAt(0).toUpperCase() + p.slice(1))
        .join(', ');
      parts.push(`${labels} connected`);
    }
    if (repo) parts.push(`Repository: ${repo}`);
    return parts.length > 0 ? parts.join('. ') + '.' : '';
  }

  const saveProgress = useCallback((currentStep: number) => {
    if (!orgId || !pack) return;
    if (currentStep >= 4) return; // terminal
    saveOnboardingProgress(orgId, {
      view: 'pack',
      packId,
      flowState: {
        step: currentStep,
        connectedProviders: [...connectedProviders],
        selectedRepo,
        threshold,
        channel,
      },
      meta: {
        packName: pack.name,
        stepLabel: stepLabels[currentStep] ?? 'Setup',
        totalSteps: 4,
        currentStep,
        completedSummary: buildCompletedSummary(currentStep, connectedProviders, selectedRepo),
      },
    });
    setLastSavedAt(Date.now());
  }, [orgId, packId, pack, connectedProviders, selectedRepo, threshold, channel]);

  const debouncedSaveConfig = useCallback(() => {
    if (saveDebounceRef.current) clearTimeout(saveDebounceRef.current);
    saveDebounceRef.current = setTimeout(() => {
      if (highWaterStepRef.current >= 2) saveProgress(highWaterStepRef.current);
    }, 500);
  }, [saveProgress]);

  useEffect(() => {
    return () => { if (saveDebounceRef.current) clearTimeout(saveDebounceRef.current); };
  }, []);

  useEffect(() => {
    if (step >= 2) debouncedSaveConfig();
  }, [selectedRepo, threshold, channel]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    Promise.all(
      [...new Set([...requiredProviders, ...(pack?.optionalIntegrations ?? [])])].map(
        async (provider) => {
          try {
            const { healthy } = await apiClient.checkIntegrationHealth(provider);
            return healthy ? provider : null;
          } catch {
            return null;
          }
        },
      ),
    ).then((results) => {
      const connected = new Set(results.filter(Boolean) as string[]);
      setConnectedProviders(connected);
      const allRequired = requiredProviders.every((p) => connected.has(p));
      if (allRequired) {
        setStep((prev) => Math.max(prev, 2));
      } else if (initialState && hydratedStep > 1) {
        setStep(1);
        setWasRegressed(true);
        const missing = requiredProviders.find((p) => !connected.has(p));
        setRegressionProvider(providerMeta[missing ?? '']?.label ?? missing ?? '');
      }
      setCheckingIntegrations(false);
    });
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    if (!activating) return;
    const handler = (e: BeforeUnloadEvent) => { e.preventDefault(); };
    window.addEventListener('beforeunload', handler);
    return () => window.removeEventListener('beforeunload', handler);
  }, [activating]);

  const allRequiredConnected = requiredProviders.every((p) => connectedProviders.has(p));
  const uncheckedProviders = requiredProviders.filter((p) => !connectedProviders.has(p));

  const handleConnect = async () => {
    if (!currentProvider) return;
    setConnecting(true);
    setConnectError('');
    try {
      const creds: Record<string, string> = currentProvider === 'supabase'
        ? { projectUrl: '', serviceRoleKey: token }
        : { token };
      await apiClient.connectIntegration(currentProvider, creds);
      const updated = new Set([...connectedProviders, currentProvider]);
      setConnectedProviders(updated);
      setToken('');
      setCurrentProvider(null);
      if (orgId && pack) {
        saveOnboardingProgress(orgId, {
          view: 'pack',
          packId,
          flowState: { step, connectedProviders: [...updated], selectedRepo, threshold, channel },
          meta: {
            packName: pack.name,
            stepLabel: stepLabels[step] ?? 'Setup',
            totalSteps: 4,
            currentStep: step,
            completedSummary: buildCompletedSummary(step, updated, selectedRepo),
          },
        });
        setLastSavedAt(Date.now());
      }
    } catch (e) {
      setConnectError((e as Error).message || 'Failed to connect');
    } finally {
      setConnecting(false);
    }
  };

  const handleStepForward = (next: number) => {
    setStep(next);
    if (next > highWaterStepRef.current) {
      highWaterStepRef.current = next;
      if (next < 4) saveProgress(next);
    }
    if (isResuming) setIsResuming(false);
  };

  const handleActivate = async () => {
    setActivating(true);
    try {
      const config: Record<string, unknown> = {};
      if (selectedRepo) config.repo = selectedRepo;
      config.threshold = threshold;
      config.channel = channel;
      await apiClient.activatePack(packId, config);
    } catch {
      // Pack may already be activated
    }

    clearOnboardingProgress();

    const packDashboardRoutes: Record<string, string> = {
      'pr-health': '/dashboard/pr-health',
      'cost-guard': '/dashboard/cost-guard',
      'deploy-safety': '/dashboard/deploy-safety',
    };
    router.push(packDashboardRoutes[packId] ?? '/dashboard');
  };

  const totalSteps = 4;
  const progress = (step / totalSteps) * 100;

  if (checkingIntegrations) {
    return (
      <div className="py-12 text-center">
        <p className="text-sm text-content-tertiary">Checking integrations...</p>
      </div>
    );
  }

  const needsRepo = packId === 'pr-health' || packId === 'deploy-safety';
  const canProceedStep2 = needsRepo ? !!selectedRepo : true;

  return (
    <div className="space-y-0">
      <div className="flex items-center gap-2 mb-1">
        <motion.div
          className="h-1 bg-accent origin-left rounded-full flex-1"
          initial={{ width: isResuming ? '0%' : undefined }}
          animate={{ width: `${progress}%` }}
          transition={{
            duration: isResuming ? 0.6 : 0.4,
            ease: [0.25, 0.46, 0.45, 0.94],
          }}
        />
        <ProgressSavedIndicator savedAt={lastSavedAt} />
      </div>
      <div className="mb-7" />

      <div className="flex items-center justify-between mb-8">
        <div className="flex items-center gap-2.5">
          <div className="flex h-7 w-7 items-center justify-center rounded-lg bg-accent">
            <ShieldCheck className="h-3.5 w-3.5 text-surface-primary" />
          </div>
          <span className="text-sm font-semibold">{pack?.name}</span>
        </div>
        <span className="text-2xs text-content-tertiary">
          Step {step} of {totalSteps}
        </span>
      </div>

      <AnimatePresence mode="wait">
        <motion.div
          key={step}
          initial={{ opacity: 0, x: 20 }}
          animate={{ opacity: 1, x: 0 }}
          exit={{ opacity: 0, x: -20 }}
          transition={{ duration: 0.25 }}
        >
          {/* Step 1: Connect integrations */}
          {step === 1 && (
            <div className="space-y-6">
              {wasRegressed && (
                <div className="flex items-center gap-2 rounded-lg border border-warning/20 bg-warning/5 px-3 py-2">
                  <AlertCircle className="h-4 w-4 text-warning shrink-0" />
                  <p className="text-xs text-content-secondary">
                    Your {regressionProvider} connection expired while you were away. Reconnect to continue where you left off.
                  </p>
                </div>
              )}
              <div>
                <h2 className="text-xl font-semibold text-content-primary mb-1">
                  Connect required services
                </h2>
                <p className="text-sm text-content-tertiary">
                  {pack?.name} needs these integrations to work.
                </p>
              </div>

              <div className="space-y-3">
                {requiredProviders.map((provider) => {
                  const meta = providerMeta[provider];
                  const isConnected = connectedProviders.has(provider);
                  const Icon = meta?.icon ?? Github;

                  return (
                    <div key={provider} className="space-y-3">
                      <div
                        className={cn(
                          'flex items-center gap-4 rounded-xl border p-4 transition-all',
                          isConnected
                            ? 'border-success/20 bg-success/5'
                            : 'border-edge',
                        )}
                      >
                        <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-surface-tertiary shrink-0">
                          <Icon className="h-5 w-5 text-content-primary" />
                        </div>
                        <div className="flex-1">
                          <p className="text-sm font-medium text-content-primary">
                            {meta?.label ?? provider}
                          </p>
                          <p className="text-xs text-content-tertiary">
                            {isConnected ? 'Connected' : 'Not connected'}
                          </p>
                        </div>
                        {isConnected ? (
                          <div className="flex h-6 w-6 items-center justify-center rounded-full bg-success">
                            <Check className="h-3.5 w-3.5 text-surface-primary" />
                          </div>
                        ) : (
                          <Button
                            size="sm"
                            variant="secondary"
                            onClick={() => {
                              setCurrentProvider(provider);
                              setConnectError('');
                              setToken('');
                            }}
                          >
                            Connect
                          </Button>
                        )}
                      </div>

                      {currentProvider === provider && !isConnected && (
                        <motion.div
                          initial={{ opacity: 0, height: 0 }}
                          animate={{ opacity: 1, height: 'auto' }}
                          className="space-y-3 rounded-xl border border-edge p-4 bg-surface-secondary/30"
                        >
                          <div className="space-y-1.5">
                            <label className="text-xs font-medium text-content-secondary">
                              {meta?.tokenLabel}
                            </label>
                            {meta?.helpUrl && (
                              <a
                                href={meta.helpUrl}
                                target="_blank"
                                rel="noopener noreferrer"
                                className="text-2xs text-accent hover:text-accent-muted transition-colors block"
                              >
                                Create token &rarr;
                              </a>
                            )}
                            <input
                              type="password"
                              placeholder={meta?.placeholder}
                              value={token}
                              onChange={(e) => setToken(e.target.value)}
                              className="w-full h-9 px-3 rounded-lg bg-surface-primary border border-edge text-sm text-content-primary placeholder:text-content-tertiary focus:outline-none focus:ring-2 focus:ring-accent/30 focus:border-accent/40 transition-all"
                            />
                          </div>
                          {connectError && (
                            <div className="flex items-center gap-2 text-xs text-danger">
                              <AlertCircle className="h-3.5 w-3.5 shrink-0" />
                              {connectError}
                            </div>
                          )}
                          <Button
                            size="sm"
                            className="w-full"
                            onClick={handleConnect}
                            disabled={connecting || !token}
                          >
                            {connecting ? 'Connecting...' : `Connect ${meta?.label}`}
                          </Button>
                        </motion.div>
                      )}
                    </div>
                  );
                })}
              </div>
            </div>
          )}

          {/* Step 2: Configure */}
          {step === 2 && (
            <div className="space-y-6">
              <div>
                <h2 className="text-xl font-semibold text-content-primary mb-1">
                  Configure {pack?.name}
                </h2>
                <p className="text-sm text-content-tertiary">
                  Set up the specifics for your protection rules.
                </p>
              </div>

              {needsRepo && (
                <div className="space-y-2">
                  <label className="text-xs font-medium text-content-secondary">Repository</label>
                  <RepoPickerCombobox value={selectedRepo} onChange={setSelectedRepo} />
                </div>
              )}

              {packId === 'cost-guard' && (
                <div className="space-y-2">
                  <label className="text-xs font-medium text-content-secondary">
                    Vercel spend alert threshold (USD)
                  </label>
                  <input
                    type="number"
                    min={1}
                    value={threshold}
                    onChange={(e) => setThreshold(Number(e.target.value))}
                    className="w-full h-9 px-3 rounded-lg bg-surface-primary border border-edge text-sm text-content-primary focus:outline-none focus:ring-2 focus:ring-accent/30 focus:border-accent/40 transition-all"
                  />
                </div>
              )}

              {(packId === 'deploy-safety' || packId === 'cost-guard') && (
                <div className="space-y-2">
                  <label className="text-xs font-medium text-content-secondary">
                    Slack channel for alerts
                  </label>
                  <input
                    type="text"
                    value={channel}
                    onChange={(e) => setChannel(e.target.value)}
                    placeholder="#alerts"
                    className="w-full h-9 px-3 rounded-lg bg-surface-primary border border-edge text-sm text-content-primary placeholder:text-content-tertiary focus:outline-none focus:ring-2 focus:ring-accent/30 focus:border-accent/40 transition-all"
                  />
                </div>
              )}
            </div>
          )}

          {/* Step 3: Scan */}
          {step === 3 && (
            <div className="space-y-6">
              <PackScanReveal
                packId={packId}
                config={{ repo: selectedRepo, threshold, channel }}
                onComplete={() => {
                  setScanComplete(true);
                  handleStepForward(4);
                }}
              />
            </div>
          )}

          {/* Step 4: Activate */}
          {step === 4 && (
            <div className="space-y-8 text-center py-4">
              <motion.div
                initial={{ y: -8, opacity: 0 }}
                animate={{ y: 0, opacity: 1 }}
                transition={{ type: 'spring', bounce: 0.3 }}
              >
                <div className="flex h-16 w-16 items-center justify-center rounded-2xl bg-accent/10 mx-auto mb-4">
                  <ShieldCheck className="h-7 w-7 text-accent" />
                </div>
                <h2 className="text-xl font-semibold text-content-primary mb-1">
                  Ready to activate {pack?.name}
                </h2>
                <p className="text-sm text-content-tertiary">
                  {pack?.liveRuleCount} {pack?.liveRuleCount === 1 ? 'rule' : 'rules'} will start protecting you immediately.
                </p>
              </motion.div>

              <div className="space-y-3">
                <Button
                  size="lg"
                  className="w-full"
                  onClick={handleActivate}
                  disabled={activating}
                >
                  {activating ? 'Activating...' : `Activate ${pack?.name}`}
                  <ArrowRight className="h-4 w-4" />
                </Button>
              </div>
            </div>
          )}
        </motion.div>
      </AnimatePresence>

      {step < 3 && (
        <div className="flex items-center justify-between mt-8 pt-6">
          <Button
            variant="ghost"
            size="sm"
            onClick={() => {
              if (step === 1) onBack();
              else setStep(step - 1);
            }}
          >
            <ArrowLeft className="h-3.5 w-3.5" />
            Back
          </Button>
          <Button
            size="sm"
            disabled={
              (step === 1 && !allRequiredConnected) ||
              (step === 2 && !canProceedStep2)
            }
            onClick={() => handleStepForward(step + 1)}
          >
            {step === 2 && needsRepo ? 'Scan Repository' : 'Continue'}
            <ArrowRight className="h-3.5 w-3.5" />
          </Button>
        </div>
      )}
    </div>
  );
}
