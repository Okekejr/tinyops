'use client';

import { useState, useEffect, useRef, useCallback } from 'react';
import { toast } from 'sonner';
import { motion, AnimatePresence } from 'framer-motion';
import { useRouter } from 'next/navigation';
import {
  Check,
  CheckCircle2,
  ArrowRight,
  ArrowLeft,
  ShieldCheck,
  AlertCircle,
  Github,
  Triangle,
  Database,
  MessageSquare,
  Lock,
} from 'lucide-react';
import { Button } from '@/components/ui/button';
import Link from 'next/link';
import { cn } from '@/lib/utils';
import { apiClient } from '@/lib/api-client';
import { showErrorToast } from '@/lib/error-toast';
import { usePermissions } from '@/hooks/use-permissions';
import { RepoPickerCombobox } from '@/components/rule-builder/repo-picker';
import { PackScanReveal } from '@/components/onboarding/pack-scan-reveal';
import { PACK_REGISTRY } from '@tinyops/shared';
import { useSession } from 'next-auth/react';
import { saveOnboardingProgress, clearOnboardingProgress } from '@/lib/onboarding-persistence';
import { ProgressSavedIndicator } from './progress-saved-indicator';
import { PackPreviewMockup } from './pack-preview-mockups';
import { MagneticButton } from '@/components/motion/magnetic-button';
import { Eye, BarChart3, Settings } from 'lucide-react';

const providerMeta: Record<string, { icon: typeof Github; label: string; tokenLabel: string; placeholder: string; helpUrl?: string; unlocks: string; brandBg: string }> = {
  github: { icon: Github, label: 'GitHub', tokenLabel: 'Personal Access Token', placeholder: 'ghp_...', helpUrl: 'https://github.com/settings/tokens/new?scopes=repo&description=TinyOps', unlocks: 'Enables PR monitoring and branch protection checks', brandBg: 'bg-[#24292f]' },
  vercel: { icon: Triangle, label: 'Vercel', tokenLabel: 'API Token', placeholder: 'Your Vercel API token', unlocks: 'Enables deployment tracking and cost alerts', brandBg: 'bg-black' },
  supabase: { icon: Database, label: 'Supabase', tokenLabel: 'Service Role Key', placeholder: 'eyJhbGciOiJI...', unlocks: 'Enables database monitoring and auth tracking', brandBg: 'bg-[#3ECF8E]/20' },
  slack: { icon: MessageSquare, label: 'Slack', tokenLabel: 'Bot Token', placeholder: 'xoxb-...', unlocks: 'Enables real-time notifications to your channels', brandBg: 'bg-[#4A154B]/20' },
};

interface PackOnboardingProps {
  packId: string;
  onBack: () => void;
  initialState?: Record<string, unknown>;
  isResuming?: boolean;
  onStepChange?: (step: number, direction?: 'forward' | 'backward') => void;
}

export function PackOnboarding({ packId, onBack, initialState, isResuming: isResumingProp, onStepChange }: PackOnboardingProps) {
  const router = useRouter();
  const pack = PACK_REGISTRY[packId];
  const { canManagePacks } = usePermissions();

  const { data: session, update: updateSession } = useSession();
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
    initialState && typeof initialState.channel === 'string' ? initialState.channel : 'alerts',
  );

  const [, setScanComplete] = useState(false);
  const [activating, setActivating] = useState(false);
  const [elapsed, setElapsed] = useState(0);
  const [activated, setActivated] = useState(false);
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
        setStep((prev) => {
          const next = Math.max(prev, 2);
          if (next !== prev) onStepChange?.(next, 'forward');
          return next;
        });
      } else if (initialState && hydratedStep > 1) {
        setStep(1);
        onStepChange?.(1, 'backward');
        setWasRegressed(true);
        const missing = requiredProviders.find((p) => !connected.has(p));
        setRegressionProvider(providerMeta[missing ?? '']?.label ?? missing ?? '');
      }
      setCheckingIntegrations(false);
    });
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    if (!activating) { setElapsed(0); return; }
    const start = Date.now();
    const timer = setInterval(() => setElapsed(Math.floor((Date.now() - start) / 1000)), 1000);
    return () => clearInterval(timer);
  }, [activating]);

  useEffect(() => {
    if (!activating) return;
    const handler = (e: BeforeUnloadEvent) => { e.preventDefault(); };
    window.addEventListener('beforeunload', handler);
    return () => window.removeEventListener('beforeunload', handler);
  }, [activating]);

  const allRequiredConnected = requiredProviders.every((p) => connectedProviders.has(p));

  const handleConnect = async () => {
    if (!currentProvider) return;
    setConnecting(true);
    setConnectError('');
    try {
      const creds: Record<string, string> = currentProvider === 'supabase'
        ? { projectUrl: '', serviceRoleKey: token }
        : currentProvider === 'slack'
          ? { botToken: token }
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
    onStepChange?.(next, 'forward');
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
      if (packId === 'cost-guard' && threshold != null) config.threshold = threshold;
      if ((packId === 'deploy-safety' || packId === 'cost-guard') && channel) config.channel = `#${channel.replace(/^#+/, '')}`;
      const response = await apiClient.activatePack(packId, config);

      const { activation, rules: createdRules } = response;
      if (activation.registered === 0 && activation.total > 0) {
        toast.error(
          `Rule activation failed. Your ${activation.total} rules were created but couldn't be registered with the scheduler. They'll retry automatically within 5 minutes.`,
          { duration: 10000 },
        );
      } else if (activation.retrying > 0) {
        toast.warning(
          `${activation.registered} of ${activation.total} rules activated. ${activation.retrying} are retrying — usually resolves within 5 minutes.`,
          { duration: 8000 },
        );
      } else {
        const ruleCount = createdRules?.length ?? activation.total;
        toast.success(`${ruleCount} ${ruleCount === 1 ? 'rule' : 'rules'} activated successfully.`, { duration: 4000 });
      }
    } catch (e) {
      setActivating(false);
      showErrorToast(e);
      return;
    }

    setActivating(false);
    setActivated(true);

    clearOnboardingProgress();
    sessionStorage.setItem('tinyops_just_onboarded', 'true');
    sessionStorage.setItem('tinyops_onboarding_path', 'pack');
    await apiClient.completeOnboarding().catch(() => { void 0; });
    await updateSession({ onboardingComplete: true });

    const packDashboardRoutes: Record<string, string> = {
      'pr-health': '/dashboard/pr-health',
      'cost-guard': '/dashboard/cost-guard',
      'deploy-safety': '/dashboard/deploy-safety',
    };
    setTimeout(() => router.push(packDashboardRoutes[packId] ?? '/dashboard'), 1200);
  };

  const totalSteps = 4;

  if (!canManagePacks) {
    return (
      <div className="flex flex-col items-center justify-center py-16 text-center space-y-4">
        <div className="flex h-12 w-12 items-center justify-center rounded-xl bg-surface-secondary">
          <Lock className="h-5 w-5 text-content-tertiary" />
        </div>
        <div>
          <h2 className="text-lg font-semibold text-content-primary">Pack activation requires admin access</h2>
          <p className="text-sm text-content-tertiary mt-1">Ask your team admin to enable this pack, or request an admin role.</p>
        </div>
        <Link href="/team" className="text-sm text-accent hover:underline">View team roles</Link>
      </div>
    );
  }

  if (checkingIntegrations) {
    return (
      <motion.div
        className="py-12 text-center"
        initial={{ opacity: 0, filter: 'blur(4px)' }}
        animate={{ opacity: 1, filter: 'blur(0px)' }}
        transition={{ duration: 0.3 }}
      >
        <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-accent/10 mx-auto mb-3">
          <motion.div animate={{ rotate: 360 }} transition={{ duration: 2, repeat: Infinity, ease: 'linear' }}>
            <ShieldCheck className="h-5 w-5 text-accent" />
          </motion.div>
        </div>
        <p className="text-sm text-content-tertiary">Checking integrations...</p>
      </motion.div>
    );
  }

  const needsRepo = packId === 'pr-health' || packId === 'deploy-safety';
  const canProceedStep2 = needsRepo ? !!selectedRepo : true;

  return (
    <div className="space-y-0">
      <div className="flex items-center justify-between mb-6">
        <div className="flex items-center gap-2.5">
          <div className="flex h-7 w-7 items-center justify-center rounded-lg bg-accent">
            <ShieldCheck className="h-3.5 w-3.5 text-surface-primary" />
          </div>
          <span className="text-sm font-semibold">{pack?.name}</span>
        </div>
        <ProgressSavedIndicator savedAt={lastSavedAt} />
      </div>

      <div>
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
                <h2 className="text-xl font-semibold text-content-primary mb-1 tracking-tight">
                  Connect required services
                </h2>
                <p className="text-sm text-content-tertiary">
                  {pack?.name} needs these integrations to work.
                </p>
              </div>

              {/* Mockup preview showing what gets unlocked */}
              <div className="rounded-xl border border-edge/50 bg-surface-secondary/10 p-3">
                <p className="text-2xs text-content-tertiary/60 mb-2 font-medium uppercase tracking-wider">Preview</p>
                <PackPreviewMockup
                  packId={packId}
                  lit={allRequiredConnected}
                  repoName={selectedRepo || 'your-org/repo'}
                  threshold={threshold}
                  channel={channel}
                />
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
                            : 'border-edge hover:border-edge-secondary',
                        )}
                      >
                        <div className={cn('flex h-10 w-10 items-center justify-center rounded-xl shrink-0', meta?.brandBg ?? 'bg-surface-tertiary')}>
                          <Icon className="h-5 w-5 text-white" />
                        </div>
                        <div className="flex-1">
                          <p className="text-sm font-medium text-content-primary">
                            {meta?.label ?? provider}
                          </p>
                          <p className="text-xs text-content-tertiary">
                            {isConnected ? 'Connected' : meta?.unlocks ?? 'Not connected'}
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
                          initial={{ opacity: 0, height: 0, filter: 'blur(4px)' }}
                          animate={{ opacity: 1, height: 'auto', filter: 'blur(0px)' }}
                          className="space-y-3 rounded-xl border border-edge p-4 bg-surface-secondary/20"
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
                              autoComplete="off"
                              data-1p-ignore
                              data-lpignore="true"
                              data-form-type="other"
                              spellCheck={false}
                              className="w-full h-9 px-3 rounded-lg bg-surface-primary border border-edge text-sm text-content-primary font-mono placeholder:text-content-tertiary focus:outline-none focus:ring-2 focus:ring-accent/30 focus:border-accent/40 transition-all"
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
                <h2 className="text-xl font-semibold text-content-primary mb-1 tracking-tight">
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
                    value={threshold === 0 ? '' : threshold}
                    onChange={(e) => {
                      const raw = e.target.value;
                      setThreshold(raw === '' ? 0 : parseInt(raw, 10) || 0);
                    }}
                    onBlur={() => { if (threshold < 1) setThreshold(1); }}
                    className="w-full h-9 px-3 rounded-lg bg-surface-primary border border-edge text-sm text-content-primary focus:outline-none focus:ring-2 focus:ring-accent/30 focus:border-accent/40 transition-all"
                  />
                </div>
              )}

              {(packId === 'deploy-safety' || packId === 'cost-guard') && (
                <div className="space-y-2">
                  <label className="text-xs font-medium text-content-secondary">
                    Slack channel for alerts
                  </label>
                  <div className="flex items-center rounded-lg border border-edge bg-surface-primary focus-within:ring-2 focus-within:ring-accent/30 focus-within:border-accent/40 transition-all">
                    <span className="pl-3 text-content-tertiary select-none text-sm" aria-hidden="true">#</span>
                    <input
                      type="text"
                      value={channel.replace(/^#+/, '')}
                      onChange={(e) => setChannel(e.target.value.replace(/^#+/, ''))}
                      placeholder="alerts"
                      aria-label="Slack channel name (# prefix added automatically)"
                      className="flex-1 bg-transparent px-2 py-2 h-9 text-sm text-content-primary placeholder:text-content-tertiary focus:outline-none"
                    />
                  </div>
                </div>
              )}

              {/* Live-updating mockup */}
              <div className="rounded-xl border border-accent/20 bg-accent/[0.02] p-3 glow-accent">
                <p className="text-2xs text-accent/60 mb-2 font-medium uppercase tracking-wider">Live preview</p>
                <PackPreviewMockup
                  packId={packId}
                  lit={true}
                  repoName={selectedRepo || 'your-org/repo'}
                  threshold={threshold}
                  channel={channel}
                />
              </div>
            </div>
          )}

          {/* Step 3: Scan */}
          {step === 3 && (
            <div className="space-y-6 relative">
              <div className="absolute inset-0 bg-cross-grid opacity-[0.02] pointer-events-none rounded-xl" />
              <div className="relative">
                <PackScanReveal
                  packId={packId}
                  config={{ repo: selectedRepo, threshold, channel }}
                  onComplete={() => {
                    setScanComplete(true);
                    handleStepForward(4);
                  }}
                />
              </div>
            </div>
          )}

          {/* Step 4: Activate */}
          {step === 4 && (
            <div className="space-y-6 py-4 relative">
              {/* Radial glow behind content */}
              <div
                className="absolute top-0 left-1/2 -translate-x-1/2 w-[400px] h-[200px] pointer-events-none"
                style={{ background: 'radial-gradient(ellipse at center, rgba(var(--emerald-4), 0.06) 0%, transparent 70%)' }}
              />

              <motion.div
                initial={{ y: -8, opacity: 0, filter: 'blur(4px)' }}
                animate={{ y: 0, opacity: 1, filter: 'blur(0px)' }}
                transition={{ type: 'spring', bounce: 0.3 }}
                className="relative"
              >
                {/* Pack mockup instead of generic icon */}
                <div className="rounded-xl border border-accent/20 bg-accent/[0.02] p-4 glow-accent mb-4">
                  <PackPreviewMockup
                    packId={packId}
                    lit={true}
                    repoName={selectedRepo || 'your-org/repo'}
                    threshold={threshold}
                    channel={channel}
                  />
                </div>
                <h2 className="text-xl font-semibold text-content-primary mb-1 text-center tracking-tight">
                  Ready to activate {pack?.name}
                </h2>
                <p className="text-sm text-content-tertiary text-center">
                  {pack?.liveRuleCount} {pack?.liveRuleCount === 1 ? 'rule' : 'rules'} will start protecting you immediately.
                </p>
              </motion.div>

              {/* Stat cards */}
              <motion.div
                initial={{ opacity: 0, y: 8 }}
                animate={{ opacity: 1, y: 0 }}
                transition={{ delay: 0.15 }}
                className="grid grid-cols-3 gap-2"
              >
                <div className="rounded-xl border border-edge/30 p-4 text-center">
                  <p className="text-lg font-semibold text-content-primary tabular-nums">{pack?.liveRuleCount}</p>
                  <p className="text-2xs text-content-tertiary">Rules</p>
                </div>
                <div className="rounded-xl border border-edge/30 p-4 text-center">
                  <p className="text-lg font-semibold text-content-primary truncate text-xs">{selectedRepo ? selectedRepo.split('/').pop() : '—'}</p>
                  <p className="text-2xs text-content-tertiary">Repo</p>
                </div>
                <div className="rounded-xl border border-edge/30 p-4 text-center">
                  <p className="text-lg font-semibold text-accent">Observing</p>
                  <p className="text-2xs text-content-tertiary">Mode</p>
                </div>
              </motion.div>

              {/* What happens next */}
              <motion.div
                initial={{ opacity: 0, y: 8 }}
                animate={{ opacity: 1, y: 0 }}
                transition={{ delay: 0.25 }}
                className="space-y-2"
              >
                <p className="text-2xs text-content-tertiary/60 font-medium uppercase tracking-wider">What happens next</p>
                {[
                  { icon: Eye, text: 'Every PR gets checked against your rules' },
                  { icon: BarChart3, text: 'Results appear in your dashboard' },
                  { icon: Settings, text: 'Switch to blocking when ready' },
                ].map(({ icon: ItemIcon, text }) => (
                  <div key={text} className="rounded-xl border border-edge/30 p-3 flex items-center gap-3">
                    <ItemIcon className="h-4 w-4 text-accent shrink-0" />
                    <p className="text-sm text-content-secondary">{text}</p>
                  </div>
                ))}
              </motion.div>

              {activated ? (
                <motion.div
                  initial={{ opacity: 0, scale: 0.95 }}
                  animate={{ opacity: 1, scale: 1 }}
                  className="rounded-xl border border-success/20 bg-success/5 p-4 space-y-2"
                >
                  <div className="flex items-center gap-2">
                    <motion.div initial={{ scale: 0 }} animate={{ scale: 1 }} transition={{ delay: 0.1, type: 'spring' }}>
                      <CheckCircle2 className="h-5 w-5 text-success" />
                    </motion.div>
                    <p className="text-sm font-medium text-content-primary">Pack activated</p>
                  </div>
                  {selectedRepo && (
                    <p className="text-xs text-content-tertiary ml-7">Monitoring {selectedRepo}</p>
                  )}
                </motion.div>
              ) : (
                <MagneticButton className="w-full">
                  <Button
                    size="lg"
                    className="w-full"
                    onClick={handleActivate}
                    disabled={activating}
                  >
                    {activating
                      ? elapsed > 5
                        ? `Activating... (${elapsed}s)`
                        : 'Activating...'
                      : `Activate ${pack?.name}`}
                    {!activating && <ArrowRight className="h-4 w-4" />}
                  </Button>
                </MagneticButton>
              )}
            </div>
          )}
      </div>

      {step < 3 && (
        <div className="flex items-center justify-between mt-8 pt-6">
          <Button
            variant="ghost"
            size="sm"
            onClick={() => {
              if (step === 1) onBack();
              else {
                const prev = step - 1;
                setStep(prev);
                onStepChange?.(prev, 'backward');
              }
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
