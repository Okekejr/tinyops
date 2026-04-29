'use client';

import { useState, useEffect, useCallback } from 'react';
import { motion, AnimatePresence, useReducedMotion } from 'framer-motion';
import { useRouter } from 'next/navigation';
import {
  ArrowLeft,
  ArrowRight,
  Check,
  ShieldCheck,
  Github,
  AlertCircle,
  Loader2,
  Eye,
  BarChart3,
  Settings,
  Lock,
  X,
  ChevronDown,
  Zap,
} from 'lucide-react';
import { Button } from '@/components/ui/button';
import { cn } from '@/lib/utils';
import { apiClient } from '@/lib/api-client';
import { POLICY_TEMPLATES } from '@tinyops/shared';
import type { OrgScanResult, PolicySuggestion } from '@tinyops/shared';
import { toast } from 'sonner';
import { OrgScanReveal } from './org-scan-reveal';
import { SuggestionChecklist } from './suggestion-checklist';
import Link from 'next/link';
import { useSession } from 'next-auth/react';
import { saveOnboardingProgress, clearOnboardingProgress } from '@/lib/onboarding-persistence';

type Step = 'loading' | 'connect' | 'scan' | 'all-clear' | 'suggestions' | 'applying' | 'success';

const SCAN_CACHE_KEY = 'tinyops_scan_cache';
const SCAN_CACHE_VERSION = 1;
const SCAN_CACHE_TTL = 24 * 60 * 60 * 1000;

interface ScanCache {
  version: number;
  data: OrgScanResult;
  step: Step;
  cachedAt: number;
}

const stepAnimations: Record<Step, { initial: Record<string, number>; exit: Record<string, number> }> = {
  loading: { initial: { opacity: 0 }, exit: { opacity: 0 } },
  connect: { initial: { opacity: 0, x: 20 }, exit: { opacity: 0, x: -20 } },
  scan: { initial: { opacity: 0, scale: 0.97 }, exit: { opacity: 0, scale: 0.97 } },
  'all-clear': { initial: { opacity: 0, y: 8 }, exit: { opacity: 0 } },
  suggestions: { initial: { opacity: 0, x: 20 }, exit: { opacity: 0, x: -20 } },
  applying: { initial: { opacity: 0 }, exit: { opacity: 0 } },
  success: { initial: { opacity: 0, y: 12 }, exit: { opacity: 0 } },
};

interface OnboardingScanFlowProps {
  onBack: () => void;
  onComplete: () => void;
}

const SCAN_STEP_LABELS: Partial<Record<Step, string>> = {
  connect: 'Connect GitHub',
  scan: 'Scanning repos',
  suggestions: 'Review suggestions',
};

export function OnboardingScanFlow({ onBack, onComplete }: OnboardingScanFlowProps) {
  const router = useRouter();
  const shouldReduceMotion = useReducedMotion();
  const { data: session } = useSession();
  const orgId = (session as { user?: { orgId?: string } })?.user?.orgId ?? '';

  const [step, setStep] = useState<Step>('loading');
  const [token, setToken] = useState('');
  const [connecting, setConnecting] = useState(false);
  const [connectError, setConnectError] = useState('');
  const [scanResult, setScanResult] = useState<OrgScanResult | null>(null);
  const [remainingQuota, setRemainingQuota] = useState(Infinity);

  const [createdCount, setCreatedCount] = useState(0);
  const [totalToCreate, setTotalToCreate] = useState(0);
  const [appliedCount, setAppliedCount] = useState(0);
  const [appliedSuggestionIds, setAppliedSuggestionIds] = useState<Set<string>>(new Set());
  const [failedSuggestions, setFailedSuggestions] = useState<Array<{ suggestion: PolicySuggestion; error: string }>>([]);
  const [permissionsWarning, setPermissionsWarning] = useState('');
  const [showTroubleshooting, setShowTroubleshooting] = useState(false);
  const [showWhyToken, setShowWhyToken] = useState(false);

  useEffect(() => {
    try {
      const raw = localStorage.getItem(SCAN_CACHE_KEY);
      if (raw) {
        const cache = JSON.parse(raw) as ScanCache;
        if (cache.version === SCAN_CACHE_VERSION && Date.now() - cache.cachedAt < SCAN_CACHE_TTL) {
          setScanResult(cache.data);
          setStep(cache.step);
          if (cache.step === 'suggestions') fetchQuota();
          return;
        }
        localStorage.removeItem(SCAN_CACHE_KEY);
      }
    } catch {
      localStorage.removeItem(SCAN_CACHE_KEY);
    }
    apiClient.checkIntegrationHealth('github')
      .then(({ healthy }) => setStep(healthy ? 'scan' : 'connect'))
      .catch(() => setStep('connect'));
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    if (scanResult && (step === 'suggestions' || step === 'all-clear')) {
      const cache: ScanCache = { version: SCAN_CACHE_VERSION, data: scanResult, step, cachedAt: Date.now() };
      localStorage.setItem(SCAN_CACHE_KEY, JSON.stringify(cache));
      if (orgId) {
        saveOnboardingProgress(orgId, {
          view: 'scan',
          packId: null,
          flowState: { step },
          meta: {
            packName: 'GitHub Scan',
            stepLabel: SCAN_STEP_LABELS[step] ?? 'Scan',
            totalSteps: 4,
            currentStep: step === 'suggestions' ? 3 : 3,
            completedSummary: `GitHub connected. ${scanResult.summary.totalRepos} repos scanned.`,
          },
        });
      }
    }
    if (step === 'success') {
      localStorage.removeItem(SCAN_CACHE_KEY);
      clearOnboardingProgress();
    }
  }, [scanResult, step]);

  useEffect(() => {
    if (step === 'applying') {
      const handler = (e: BeforeUnloadEvent) => {
        e.preventDefault();
      };
      window.addEventListener('beforeunload', handler);
      return () => window.removeEventListener('beforeunload', handler);
    }
  }, [step]);

  useEffect(() => {
    if (step === 'scan') {
      apiClient.checkScanPermissions?.()
        .then(({ adminIssue }) => {
          if (adminIssue) {
            setPermissionsWarning('Some repos need admin access to fully scan. Results may be partial for repos where you lack admin privileges.');
          }
        })
        .catch((e) => { console.error(e); });
    }
  }, [step]);

  const fetchQuota = useCallback(async () => {
    try {
      const [usage, policies] = await Promise.all([
        apiClient.getUsage() as Promise<{ limits?: { maxPolicies?: number } }>,
        apiClient.getPolicies(),
      ]);
      const max = usage?.limits?.maxPolicies ?? Infinity;
      setRemainingQuota(max === -1 ? Infinity : Math.max(0, max - policies.length));
    } catch {
      setRemainingQuota(Infinity);
    }
  }, []);

  const handleConnect = async () => {
    if (token.startsWith('github_pat_')) {
      setConnectError('This looks like a fine-grained token. TinyOps needs a classic token starting with "ghp_". Click "Create token" above to generate the right type.');
      return;
    }
    if (token.length < 30) {
      setConnectError('This token looks incomplete. Make sure you copied the full token from GitHub.');
      return;
    }
    setConnecting(true);
    setConnectError('');
    try {
      await apiClient.connectIntegration('github', { token });
      setToken('');
      toast.success('Connected securely. Your token is encrypted and stored safely.');
      setStep('scan');
    } catch (e) {
      setConnectError((e as Error).message || 'Failed to connect');
    } finally {
      setConnecting(false);
    }
  };

  const handleScanComplete = useCallback((result: OrgScanResult) => {
    setScanResult(result);
    if (result.suggestions.length === 0) {
      setStep('all-clear');
    } else {
      fetchQuota();
      setStep('suggestions');
    }
  }, [fetchQuota]);

  const handleApply = async (selected: PolicySuggestion[]) => {
    setStep('applying');
    setTotalToCreate(selected.length);
    setCreatedCount(0);

    const newApplied = new Set(appliedSuggestionIds);
    const localFailed: Array<{ suggestion: PolicySuggestion; error: string }> = [];
    let successCount = 0;

    for (const suggestion of selected) {
      if (newApplied.has(suggestion.id)) {
        successCount++;
        setCreatedCount(successCount);
        continue;
      }

      try {
        const template = suggestion.templateId
          ? POLICY_TEMPLATES.find((t) => t.id === suggestion.templateId)
          : null;

        const conditions = template?.conditions ?? { logic: 'and' as const, conditions: [] };

        await apiClient.createPolicy({
          name: suggestion.name,
          type: template?.type ?? 'pr',
          enforcementLevel: 'advisory',
          conditions,
          repos: suggestion.repos,
          message: template?.message ?? '',
          templateId: suggestion.templateId ?? undefined,
        });

        newApplied.add(suggestion.id);
        successCount++;
        setCreatedCount(successCount);
      } catch (e) {
        const msg = (e as Error).message;
        if (msg.includes('limit') || msg.includes('Forbidden')) {
          const remaining = selected.filter((s) => !newApplied.has(s.id));
          remaining.forEach((s) => localFailed.push({ suggestion: s, error: 'Plan limit reached' }));
          break;
        }
        localFailed.push({ suggestion, error: msg });
      }
    }

    setAppliedSuggestionIds(newApplied);
    setFailedSuggestions(localFailed);

    if (localFailed.length === 0 && successCount === selected.length) {
      setAppliedCount(successCount);
      setStep('success');
    } else if (successCount > 0) {
      toast.success(`Created ${successCount} of ${selected.length} policies`);
      fetchQuota();
      setStep('suggestions');
    } else {
      toast.error('Failed to create policies. Please try again.');
      setStep('suggestions');
    }
  };

  const stepIndex = { loading: 0, connect: 1, scan: 2, 'all-clear': 3, suggestions: 3, applying: 4, success: 4 };
  const totalSteps = 4;
  const progress = (stepIndex[step] / totalSteps) * 100;

  return (
    <div className="space-y-0">
      <motion.div
        className="h-1 bg-accent origin-left rounded-full mb-8"
        animate={{ width: `${progress}%` }}
        transition={{ duration: 0.4, ease: [0.25, 0.46, 0.45, 0.94] }}
        role="progressbar"
        aria-valuenow={Math.round(progress)}
        aria-valuemin={0}
        aria-valuemax={100}
        aria-label="Onboarding progress"
      />

      <div className="flex items-center justify-between mb-8">
        <div className="flex items-center gap-2.5">
          <div className="flex h-7 w-7 items-center justify-center rounded-lg bg-accent">
            <ShieldCheck className="h-3.5 w-3.5 text-surface-primary" />
          </div>
          <span className="text-sm font-semibold">GitHub Scan</span>
        </div>
        <div aria-live="polite" aria-atomic="true">
          <span className="text-2xs text-content-tertiary">
            Step {Math.min(stepIndex[step] + 1, totalSteps)} of {totalSteps}
          </span>
        </div>
      </div>

      <AnimatePresence mode="wait">
        <motion.div
          key={step}
          initial={shouldReduceMotion ? undefined : stepAnimations[step]?.initial}
          animate={{ opacity: 1, x: 0, y: 0, scale: 1 }}
          exit={shouldReduceMotion ? undefined : stepAnimations[step]?.exit}
          transition={{ duration: 0.25 }}
        >
          {step === 'loading' && (
            <div className="py-12 text-center">
              <Loader2 className="h-5 w-5 animate-spin text-content-tertiary mx-auto mb-2" />
              <p className="text-sm text-content-tertiary">Checking GitHub connection...</p>
            </div>
          )}

          {step === 'connect' && (
            <div className="space-y-6">
              <div>
                <h2 className="text-xl font-semibold text-content-primary mb-1">
                  Connect GitHub
                </h2>
                <p className="text-sm text-content-tertiary">
                  We need access to your repositories to scan for protection gaps.
                </p>
              </div>

              <div className="rounded-xl border border-edge bg-surface-secondary/20 p-4 space-y-2.5">
                <div className="flex items-center gap-2">
                  <Lock className="h-3.5 w-3.5 text-accent" />
                  <span className="text-xs font-medium text-content-primary">What TinyOps accesses</span>
                </div>
                <div className="space-y-1.5 text-xs text-content-tertiary">
                  <p className="flex items-center gap-2">
                    <Check className="h-3 w-3 text-success shrink-0" />
                    Repo metadata, branch protection settings, CODEOWNERS files
                  </p>
                  <p className="flex items-center gap-2">
                    <X className="h-3 w-3 text-danger shrink-0" />
                    Never pushes code, modifies settings, or reads file contents
                  </p>
                  <p className="flex items-center gap-2">
                    <Lock className="h-3 w-3 text-accent shrink-0" />
                    Token encrypted at rest with AES-256-GCM
                  </p>
                </div>
              </div>

              <div className="space-y-3">
                <div className="flex items-center gap-4 rounded-xl border border-edge p-4">
                  <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-surface-tertiary shrink-0">
                    <Github className="h-5 w-5 text-content-primary" />
                  </div>
                  <div className="flex-1">
                    <p className="text-sm font-medium text-content-primary">GitHub</p>
                    <p className="text-xs text-content-tertiary">Not connected</p>
                  </div>
                </div>

                <div className="space-y-3 rounded-xl border border-edge p-4 bg-surface-secondary/30">
                  <div className="space-y-1.5">
                    <label className="text-xs font-medium text-content-secondary">Personal Access Token</label>
                    <a
                      href="https://github.com/settings/tokens/new?scopes=repo&description=TinyOps"
                      target="_blank"
                      rel="noopener noreferrer"
                      className="text-2xs text-accent hover:text-accent-muted transition-colors block"
                    >
                      Create token &rarr;
                    </a>
                    <div className="text-2xs text-content-tertiary space-y-1 mt-1.5 mb-2">
                      <p>1. Click &quot;Create token&quot; to open GitHub</p>
                      <p>2. Scopes are pre-selected — scroll down and click &quot;Generate token&quot;</p>
                      <p>3. Copy the token (starts with <code className="text-accent/80">ghp_</code>) and paste below</p>
                    </div>
                    <input
                      type="password"
                      placeholder="ghp_..."
                      value={token}
                      onChange={(e) => { setToken(e.target.value); setConnectError(''); }}
                      className="w-full h-9 px-3 rounded-lg bg-surface-primary border border-edge text-sm text-content-primary placeholder:text-content-tertiary focus:outline-none focus:ring-2 focus:ring-accent/30 focus:border-accent/40 transition-all"
                    />
                  </div>
                  {connectError && (
                    <div className="flex items-start gap-2 text-xs text-danger">
                      <AlertCircle className="h-3.5 w-3.5 shrink-0 mt-0.5" />
                      <span>{connectError}</span>
                    </div>
                  )}
                  <Button size="sm" className="w-full" onClick={handleConnect} disabled={connecting || !token}>
                    {connecting ? 'Connecting...' : 'Connect GitHub'}
                  </Button>

                  <button
                    onClick={() => setShowTroubleshooting(!showTroubleshooting)}
                    className="text-2xs text-content-tertiary hover:text-content-secondary transition-colors flex items-center gap-1"
                  >
                    Token didn&apos;t work?
                    <ChevronDown className={cn('h-3 w-3 transition-transform', showTroubleshooting && 'rotate-180')} />
                  </button>
                  {showTroubleshooting && (
                    <div className="text-2xs text-content-tertiary space-y-1 bg-surface-primary/50 rounded-lg p-3">
                      <p>1. Make sure you copied the full token</p>
                      <p>2. Check that &quot;repo&quot; scope is selected</p>
                      <p>3. Try generating a new token — tokens can only be viewed once</p>
                    </div>
                  )}

                  <button
                    onClick={() => setShowWhyToken(!showWhyToken)}
                    className="text-2xs text-content-tertiary hover:text-content-secondary transition-colors flex items-center gap-1"
                  >
                    Why do I need this?
                    <ChevronDown className={cn('h-3 w-3 transition-transform', showWhyToken && 'rotate-180')} />
                  </button>
                  {showWhyToken && (
                    <div className="text-2xs text-content-tertiary bg-surface-primary/50 rounded-lg p-3">
                      TinyOps reads your repo settings to suggest protections. The &quot;repo&quot; scope is
                      GitHub&apos;s only option for reading branch protection — TinyOps will only read, never write.
                    </div>
                  )}
                </div>
              </div>
            </div>
          )}

          {step === 'scan' && (
            <div className="space-y-4">
              {permissionsWarning && (
                <div className="rounded-lg border border-warning/30 bg-warning/5 px-4 py-3 text-xs text-warning">
                  <AlertCircle className="h-3.5 w-3.5 inline mr-1.5" />
                  {permissionsWarning}
                </div>
              )}
              <OrgScanReveal
                onComplete={handleScanComplete}
                onCancel={onBack}
              />
            </div>
          )}

          {step === 'all-clear' && scanResult && (
            <div className="space-y-6 text-center py-4">
              <motion.div
                initial={shouldReduceMotion ? undefined : { scale: 0 }}
                animate={{ scale: 1 }}
                transition={shouldReduceMotion ? { duration: 0 } : { type: 'spring', stiffness: 400, damping: 20 }}
                className="flex h-14 w-14 items-center justify-center rounded-2xl bg-success/10 mx-auto"
              >
                <ShieldCheck className="h-6 w-6 text-success" />
              </motion.div>
              <div>
                <h2 className="text-lg font-semibold text-content-primary mb-1">Your repos are well-configured</h2>
                <p className="text-sm text-content-tertiary max-w-sm mx-auto">
                  We checked {scanResult.summary.totalRepos} {scanResult.summary.totalRepos === 1 ? 'repo' : 'repos'} and everything looks good.
                </p>
              </div>

              <div className="text-left max-w-sm mx-auto space-y-2">
                <p className="text-xs font-medium text-content-secondary mb-2">What we checked:</p>
                <div className="flex items-center gap-2 text-xs text-content-tertiary">
                  <Check className="h-3.5 w-3.5 text-success shrink-0" />
                  Branch protection rules
                </div>
                <div className="flex items-center gap-2 text-xs text-content-tertiary">
                  <Check className="h-3.5 w-3.5 text-success shrink-0" />
                  Required reviews
                </div>
                <div className="flex items-center gap-2 text-xs text-content-tertiary">
                  <Check className="h-3.5 w-3.5 text-success shrink-0" />
                  CI status checks
                </div>
                <div className="flex items-center gap-2 text-xs text-content-tertiary">
                  <Check className="h-3.5 w-3.5 text-success shrink-0" />
                  CODEOWNERS files
                </div>
              </div>

              <p className="text-xs text-content-tertiary">
                You can still create custom policies for extra coverage.
              </p>

              <div className="space-y-3 pt-2">
                <Button size="sm" className="w-full" onClick={() => router.push('/policies')}>
                  Create custom policy
                  <ArrowRight className="h-4 w-4" />
                </Button>
                <Button size="sm" variant="ghost" className="w-full" onClick={() => router.push('/dashboard')}>
                  Go to Dashboard
                </Button>
              </div>
            </div>
          )}

          {step === 'suggestions' && scanResult && (
            <SuggestionChecklist
              suggestions={scanResult.suggestions}
              onApply={handleApply}
              onSkip={onComplete}
              remainingQuota={remainingQuota}
              appliedIds={appliedSuggestionIds}
              failedItems={failedSuggestions}
              retryMode={appliedSuggestionIds.size > 0}
            />
          )}

          {step === 'applying' && (
            <div className="text-center py-12">
              <Loader2 className="h-6 w-6 animate-spin text-accent mx-auto mb-4" />
              <p className="text-sm font-medium text-content-primary mb-1">Creating policies...</p>
              <p className="text-xs text-content-tertiary">{createdCount} of {totalToCreate} created</p>
            </div>
          )}

          {step === 'success' && (
            <div className="space-y-8 text-center py-4">
              <motion.div
                initial={shouldReduceMotion ? undefined : { scale: 0 }}
                animate={{ scale: 1 }}
                transition={shouldReduceMotion ? { duration: 0 } : { type: 'spring', stiffness: 200, damping: 12, mass: 0.8 }}
              >
                <div className="flex h-16 w-16 items-center justify-center rounded-2xl bg-accent/10 mx-auto mb-4">
                  <ShieldCheck className="h-7 w-7 text-accent" />
                </div>
              </motion.div>

              <motion.div
                initial={shouldReduceMotion ? undefined : { opacity: 0, y: 8 }}
                animate={{ opacity: 1, y: 0 }}
                transition={{ delay: shouldReduceMotion ? 0 : 0.1 }}
              >
                <h2 className="text-xl font-semibold text-content-primary mb-1">You&apos;re protected</h2>
                <p className="text-sm text-content-tertiary">
                  {appliedCount} {appliedCount === 1 ? 'policy' : 'policies'} now observing your repos.
                </p>
              </motion.div>

              <motion.div
                initial={shouldReduceMotion ? undefined : { opacity: 0, y: 8 }}
                animate={{ opacity: 1, y: 0 }}
                transition={{ delay: shouldReduceMotion ? 0 : 0.2 }}
                className="grid grid-cols-1 sm:grid-cols-3 gap-2 max-w-sm mx-auto"
              >
                <div className="rounded-lg bg-surface-secondary/50 p-3 text-center">
                  <p className="text-lg font-semibold text-content-primary">{appliedCount}</p>
                  <p className="text-2xs text-content-tertiary">Policies</p>
                </div>
                <div className="rounded-lg bg-surface-secondary/50 p-3 text-center">
                  <p className="text-lg font-semibold text-content-primary">
                    {scanResult ? new Set(scanResult.suggestions.filter((s) => appliedSuggestionIds.has(s.id)).flatMap((s) => s.repos)).size : 0}
                  </p>
                  <p className="text-2xs text-content-tertiary">Repos</p>
                </div>
                <div className="rounded-lg bg-surface-secondary/50 p-3 text-center">
                  <p className="text-lg font-semibold text-accent">Observing</p>
                  <p className="text-2xs text-content-tertiary">Mode</p>
                </div>
              </motion.div>

              <motion.div
                initial={shouldReduceMotion ? undefined : { opacity: 0, y: 8 }}
                animate={{ opacity: 1, y: 0 }}
                transition={{ delay: shouldReduceMotion ? 0 : 0.3 }}
                className="space-y-4"
              >
                <p className="text-xs font-medium text-content-secondary mb-3">What happens next:</p>
                <div className="space-y-3 text-left max-w-sm mx-auto">
                  <div className="flex items-start gap-3">
                    <Eye className="h-4 w-4 text-accent shrink-0 mt-0.5" />
                    <p className="text-sm text-content-secondary">We&apos;ll check every PR against your policies</p>
                  </div>
                  <div className="flex items-start gap-3">
                    <BarChart3 className="h-4 w-4 text-accent shrink-0 mt-0.5" />
                    <p className="text-sm text-content-secondary">You&apos;ll see results in your dashboard</p>
                  </div>
                  <div className="flex items-start gap-3">
                    <Settings className="h-4 w-4 text-accent shrink-0 mt-0.5" />
                    <p className="text-sm text-content-secondary">Switch any policy to blocking when you&apos;re ready</p>
                  </div>
                  <div className="flex items-start gap-3 mt-2 pt-2 border-t border-edge/50">
                    <ShieldCheck className="h-4 w-4 text-accent/60 shrink-0 mt-0.5" />
                    <p className="text-xs text-content-tertiary">
                      Why observe first? We want you to see how policies work before they block anything.
                    </p>
                  </div>
                </div>

                <div className="space-y-3 pt-4">
                  <Button size="lg" className="w-full" onClick={() => router.push('/dashboard')}>
                    Go to Dashboard
                    <ArrowRight className="h-4 w-4" />
                  </Button>
                  <Link
                    href="/policies"
                    className="text-xs text-accent hover:text-accent-muted transition-colors block text-center"
                  >
                    or explore policies
                  </Link>
                </div>
              </motion.div>
            </div>
          )}
        </motion.div>
      </AnimatePresence>

      {(step === 'connect' || step === 'suggestions' || step === 'all-clear') && (
        <div className="flex items-center justify-between mt-8 pt-6">
          <Button
            variant="ghost"
            size="sm"
            onClick={() => {
              if (step === 'connect' || step === 'all-clear') onBack();
              else if (step === 'suggestions') setStep('scan');
            }}
          >
            <ArrowLeft className="h-3.5 w-3.5" />
            Back
          </Button>
        </div>
      )}
    </div>
  );
}
