'use client';

import { useState, useEffect, Suspense } from 'react';
import { motion, AnimatePresence } from 'framer-motion';
import { useRouter, useSearchParams } from 'next/navigation';
import {
  Github,
  Check,
  ArrowRight,
  ArrowLeft,
  ShieldCheck,
  Lock,
  AlertCircle,
} from 'lucide-react';
import Link from 'next/link';
import { usePermissions } from '@/hooks/use-permissions';
import { Button } from '@/components/ui/button';
import { apiClient } from '@/lib/api-client';
import { showErrorToast } from '@/lib/error-toast';
import { RepoPickerCombobox } from '@/components/rule-builder/repo-picker';
import { ScanReveal } from '@/components/pr-health/scan-reveal';
import { HealthScoreGauge } from '@/components/pr-health/health-score-gauge';
import { PackPreview } from '@/components/pr-health/pack-preview';
import { getScoreLabel, getScoreColor } from '@/lib/pr-health';
import type { ScanResult } from '@/lib/pr-health';

export default function PrHealthOnboardingPage() {
  return (
    <Suspense>
      <PrHealthOnboardingContent />
    </Suspense>
  );
}

function PrHealthOnboardingContent() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const { canManagePacks } = usePermissions();
  const isRecovery = searchParams.get('recover') === 'true';
  const [step, setStep] = useState(1);
  const [githubConnected, setGithubConnected] = useState(false);
  const [checkingGithub, setCheckingGithub] = useState(true);
  const [token, setToken] = useState('');
  const [connecting, setConnecting] = useState(false);
  const [connectError, setConnectError] = useState('');
  const [selectedRepo, setSelectedRepo] = useState('');
  const [scanResult, setScanResult] = useState<ScanResult | null>(null);
  const [activating, setActivating] = useState(false);

  useEffect(() => {
    apiClient
      .checkIntegrationHealth('github')
      .then(({ healthy }) => {
        setGithubConnected(healthy);
        if (healthy) setStep(2);
      })
      .catch((e) => { showErrorToast(e); })
      .finally(() => setCheckingGithub(false));
  }, []);

  const handleConnect = async () => {
    setConnecting(true);
    setConnectError('');
    try {
      await apiClient.connectIntegration('github', { token });
      setGithubConnected(true);
      setTimeout(() => setStep(2), 800);
    } catch (e) {
      setConnectError((e as Error).message || 'Failed to connect');
    } finally {
      setConnecting(false);
    }
  };

  const handleScanComplete = (result: ScanResult) => {
    setScanResult(result);
    setStep(4);
  };

  const handleActivate = async () => {
    setActivating(true);
    try {
      await apiClient.activatePrHealthPack(selectedRepo);
    } catch {
      // Pack may already be activated — continue regardless
    }
    router.push('/dashboard/pr-health');
  };

  const totalSteps = 4;
  const progress = (step / totalSteps) * 100;

  if (!canManagePacks) {
    return (
      <div className="min-h-screen bg-surface-primary flex items-center justify-center">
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
      </div>
    );
  }

  if (checkingGithub) {
    return (
      <div className="min-h-screen bg-surface-primary flex items-center justify-center">
        <div className="text-sm text-content-tertiary">Checking GitHub connection...</div>
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-surface-primary flex flex-col">
      <motion.div
        className="h-1 bg-accent origin-left"
        animate={{ width: `${progress}%` }}
        transition={{ duration: 0.4, ease: [0.25, 0.46, 0.45, 0.94] }}
      />

      <div className="flex-1 flex flex-col items-center justify-center px-6 py-12">
        <div className="w-full max-w-lg">
          <div className="flex items-center justify-between mb-8">
            <div className="flex items-center gap-2.5">
              <div className="flex h-7 w-7 items-center justify-center rounded-lg bg-accent">
                <ShieldCheck className="h-3.5 w-3.5 text-surface-primary" />
              </div>
              <span className="text-sm font-semibold">PR Health</span>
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
              {/* Step 1: Connect GitHub */}
              {step === 1 && (
                <div className="space-y-6">
                  <div>
                    <h2 className="text-xl font-semibold text-content-primary mb-1">
                      Connect GitHub
                    </h2>
                    <p className="text-sm text-content-tertiary">
                      TinyOps needs read-only access to check PR metadata. Takes ~2 minutes to set up.
                    </p>
                  </div>

                  {githubConnected ? (
                    <motion.div
                      initial={{ opacity: 0 }}
                      animate={{ opacity: 1 }}
                      className="rounded-xl border border-success/20 bg-success/5 p-4 flex items-center gap-3"
                    >
                      <Check className="h-4 w-4 text-success shrink-0" />
                      <p className="text-sm text-content-secondary">GitHub connected.</p>
                    </motion.div>
                  ) : (
                    <div className="space-y-4 rounded-xl border border-edge p-5 bg-surface-secondary/30">
                      <div className="flex items-center gap-3">
                        <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-surface-tertiary">
                          <Github className="h-5 w-5 text-content-primary" />
                        </div>
                        <div>
                          <p className="text-sm font-medium text-content-primary">
                            Personal Access Token
                          </p>
                          <a
                            href="https://github.com/settings/tokens/new?scopes=repo&description=TinyOps"
                            target="_blank"
                            rel="noopener noreferrer"
                            className="text-2xs text-accent hover:text-accent-muted transition-colors"
                          >
                            Create token on GitHub &rarr;
                          </a>
                        </div>
                      </div>

                      <input
                        type="password"
                        placeholder="ghp_..."
                        value={token}
                        onChange={(e) => setToken(e.target.value)}
                        className="w-full h-9 px-3 rounded-lg bg-surface-primary border border-edge text-sm text-content-primary placeholder:text-content-tertiary focus:outline-none focus:ring-2 focus:ring-accent/30 focus:border-accent/40 transition-all"
                      />

                      {connectError && (
                        <div className="flex items-center gap-2 text-xs text-danger">
                          <AlertCircle className="h-3.5 w-3.5 shrink-0" />
                          {connectError}
                        </div>
                      )}

                      <div className="flex items-center gap-2 rounded-lg border border-accent/10 bg-accent/5 px-3 py-2.5">
                        <Lock className="h-3.5 w-3.5 text-accent shrink-0" />
                        <p className="text-2xs text-content-tertiary">
                          We only read PR metadata. No code access. No write actions.
                        </p>
                      </div>

                      <Button
                        className="w-full"
                        size="sm"
                        onClick={handleConnect}
                        disabled={connecting || !token}
                      >
                        {connecting ? 'Connecting...' : 'Connect GitHub'}
                      </Button>
                    </div>
                  )}
                </div>
              )}

              {/* Step 2: Select Repo */}
              {step === 2 && (
                <div className="space-y-6">
                  <div>
                    <h2 className="text-xl font-semibold text-content-primary mb-1">
                      {isRecovery ? 'Select a repo to restore monitoring' : 'Choose a repository to protect'}
                    </h2>
                    <p className="text-sm text-content-tertiary">
                      We&apos;ll scan its open PRs immediately.
                    </p>
                  </div>
                  <RepoPickerCombobox value={selectedRepo} onChange={setSelectedRepo} />
                </div>
              )}

              {/* Step 3: Scan Reveal */}
              {step === 3 && (
                <div className="space-y-6">
                  <ScanReveal repo={selectedRepo} onComplete={handleScanComplete} />
                </div>
              )}

              {/* Step 4: Success Payoff */}
              {step === 4 && scanResult && (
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
                      {isRecovery ? 'Monitoring restored' : `${selectedRepo.split('/').pop()} is protected`}
                    </h2>
                    <p className="text-sm text-content-tertiary">
                      {scanResult.empty
                        ? 'No open PRs right now — we\'ll monitor new ones.'
                        : `${scanResult.findings.filter((f) => f.severity === 'warning').length} issues found across ${scanResult.totalPrs} PRs`}
                    </p>
                  </motion.div>

                  {!scanResult.empty && (
                    <HealthScoreGauge score={scanResult.score ?? 0} size="lg" />
                  )}

                  <div className="space-y-3 text-left">
                    <p className="text-xs font-medium text-content-tertiary uppercase tracking-wider">
                      3 rules active · 2 coming soon
                    </p>
                    <PackPreview />
                  </div>

                  <div className="space-y-3">
                    <Button
                      size="lg"
                      className="w-full"
                      onClick={handleActivate}
                      disabled={activating}
                    >
                      {activating ? 'Activating...' : 'Go to PR Health Dashboard'}
                      <ArrowRight className="h-4 w-4" />
                    </Button>
                    <button
                      onClick={() => router.push('/dashboard/pr-health/settings')}
                      className="text-xs text-accent hover:text-accent-muted transition-colors"
                    >
                      Customize thresholds
                    </button>
                  </div>
                </div>
              )}
            </motion.div>
          </AnimatePresence>

          {step < 3 && (
            <div className="flex items-center justify-between mt-8 pt-6 border-t border-edge">
              <Button
                variant="ghost"
                size="sm"
                disabled={step === 1 || (step === 2 && !githubConnected)}
                onClick={() => setStep(step - 1)}
              >
                <ArrowLeft className="h-3.5 w-3.5" />
                Back
              </Button>
              <Button
                size="sm"
                disabled={
                  (step === 1 && !githubConnected) ||
                  (step === 2 && !selectedRepo)
                }
                onClick={() => setStep(step + 1)}
              >
                {step === 2 ? 'Select and Scan' : 'Continue'}
                <ArrowRight className="h-3.5 w-3.5" />
              </Button>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
