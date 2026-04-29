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
} from 'lucide-react';
import { Button } from '@/components/ui/button';
import { cn } from '@/lib/utils';
import { apiClient } from '@/lib/api-client';
import { POLICY_TEMPLATES } from '@tinyops/shared';
import { QUICK_START_TEMPLATE_IDS } from '@/constants/onboarding';
import { toast } from 'sonner';
import Link from 'next/link';

type Step = 'loading' | 'connect' | 'confirm' | 'applying' | 'partial-success' | 'success';

interface QuickStartFlowProps {
  onBack: () => void;
  onComplete: () => void;
}

const quickStartTemplates = QUICK_START_TEMPLATE_IDS.map(id =>
  POLICY_TEMPLATES.find(t => t.id === id)!
);

export function QuickStartFlow({ onBack, onComplete }: QuickStartFlowProps) {
  const router = useRouter();
  const shouldReduceMotion = useReducedMotion();

  const [step, setStep] = useState<Step>('loading');
  const [token, setToken] = useState('');
  const [connecting, setConnecting] = useState(false);
  const [connectError, setConnectError] = useState('');
  const [repos, setRepos] = useState<string[]>([]);
  const [toCreate, setToCreate] = useState(quickStartTemplates);
  const [createdCount, setCreatedCount] = useState(0);
  const [failedTemplates, setFailedTemplates] = useState<string[]>([]);
  const [alreadySetUp, setAlreadySetUp] = useState(false);

  useEffect(() => {
    apiClient.checkIntegrationHealth('github')
      .then(({ healthy }) => {
        if (healthy) {
          loadReposAndCheckDuplicates();
        } else {
          setStep('connect');
        }
      })
      .catch((e) => { console.error(e); setStep('connect'); });
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  const loadReposAndCheckDuplicates = useCallback(async () => {
    try {
      const [repoData, existingPolicies] = await Promise.all([
        apiClient.getGitHubRepos({ perPage: 100 }),
        apiClient.getPolicies(),
      ]);

      const repoNames = repoData.repos.map(r => r.fullName);
      setRepos(repoNames);

      const existingTemplateIds = new Set(
        existingPolicies.filter(p => p.isActive).map(p => p.templateId)
      );

      const remaining = quickStartTemplates.filter(
        t => !existingTemplateIds.has(t.id)
      );

      if (remaining.length === 0) {
        setAlreadySetUp(true);
        setStep('success');
        return;
      }

      setToCreate(remaining);
      setStep('confirm');
    } catch {
      setStep('confirm');
    }
  }, []);

  const handleConnect = async () => {
    if (token.startsWith('github_pat_')) {
      setConnectError('This looks like a fine-grained token. TinyOps needs a classic token starting with "ghp_".');
      return;
    }
    if (token.length < 30) {
      setConnectError('This token looks incomplete. Make sure you copied the full token.');
      return;
    }
    setConnecting(true);
    setConnectError('');
    try {
      await apiClient.connectIntegration('github', { token });
      setToken('');
      toast.success('Connected securely.');
      await loadReposAndCheckDuplicates();
    } catch (e) {
      setConnectError((e as Error).message || 'Failed to connect');
    } finally {
      setConnecting(false);
    }
  };

  const handleApply = async () => {
    setStep('applying');
    setCreatedCount(0);

    const results = await Promise.allSettled(
      toCreate.map(template =>
        apiClient.createPolicy({
          name: template.name,
          type: template.type,
          enforcementLevel: 'advisory',
          conditions: template.conditions,
          repos,
          message: template.message,
          templateId: template.id,
          source: 'onboarding-quickstart',
        })
      )
    );

    let succeeded = 0;
    const failed: string[] = [];
    results.forEach((r, i) => {
      if (r.status === 'fulfilled') {
        succeeded++;
      } else {
        const msg = (r.reason as Error)?.message ?? '';
        if (msg.includes('already exists') || msg.includes('409')) {
          succeeded++;
        } else {
          failed.push(toCreate[i].name);
        }
      }
    });

    setCreatedCount(succeeded);
    setFailedTemplates(failed);

    if (failed.length > 0 && succeeded > 0) {
      setStep('partial-success');
    } else if (failed.length === results.length) {
      toast.error('Failed to create policies. Please try again.');
      setStep('confirm');
    } else {
      setStep('success');
    }
  };

  const stepIndex: Record<Step, number> = {
    loading: 0, connect: 1, confirm: 2, applying: 3, 'partial-success': 3, success: 3,
  };
  const totalSteps = 3;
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
        aria-label="Quick setup progress"
      />

      <div className="flex items-center justify-between mb-8">
        <div className="flex items-center gap-2.5">
          <div className="flex h-7 w-7 items-center justify-center rounded-lg bg-accent">
            <ShieldCheck className="h-3.5 w-3.5 text-surface-primary" />
          </div>
          <span className="text-sm font-semibold">Quick Setup</span>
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
          initial={shouldReduceMotion ? undefined : { opacity: 0, x: 20 }}
          animate={{ opacity: 1, x: 0 }}
          exit={shouldReduceMotion ? undefined : { opacity: 0, x: -20 }}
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
                <h2 className="text-xl font-semibold text-content-primary mb-1">Connect GitHub</h2>
                <p className="text-sm text-content-tertiary">
                  Quick setup needs access to your repositories.
                </p>
              </div>

              <div className="rounded-xl border border-edge bg-surface-secondary/20 p-4 space-y-2.5">
                <div className="flex items-center gap-2">
                  <Lock className="h-3.5 w-3.5 text-accent" />
                  <span className="text-xs font-medium text-content-primary">What TinyOps accesses</span>
                </div>
                <div className="space-y-1.5 text-xs text-content-tertiary">
                  <p className="flex items-center gap-2"><Check className="h-3 w-3 text-success shrink-0" /> Repo metadata and branch protection settings</p>
                  <p className="flex items-center gap-2"><X className="h-3 w-3 text-danger shrink-0" /> Never pushes code or modifies settings</p>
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
              </div>
            </div>
          )}

          {step === 'confirm' && (
            <div className="space-y-6">
              <div>
                <h2 className="text-xl font-semibold text-content-primary mb-1">Ready to protect your repos</h2>
                <p className="text-sm text-content-tertiary">
                  We&apos;ll add {toCreate.length} {toCreate.length === 1 ? 'check' : 'checks'} to{' '}
                  {repos.length} {repos.length === 1 ? 'repo' : 'repos'} in observe mode.
                  They report issues but never block merging.
                </p>
              </div>

              <div className="space-y-2">
                {toCreate.map(t => (
                  <div key={t.id} className="flex items-center gap-3 rounded-lg bg-surface-secondary/50 p-3">
                    <Check className="h-4 w-4 text-accent shrink-0" />
                    <div>
                      <p className="text-sm text-content-primary">{t.name}</p>
                      <p className="text-xs text-content-tertiary">{t.description}</p>
                    </div>
                  </div>
                ))}
              </div>

              <div className="flex gap-3">
                <Button size="sm" className="flex-1" onClick={handleApply}>
                  Apply now
                </Button>
                <Button size="sm" variant="ghost" onClick={onBack}>
                  Let me customize
                </Button>
              </div>
            </div>
          )}

          {step === 'applying' && (
            <div className="text-center py-12">
              <Loader2 className="h-6 w-6 animate-spin text-accent mx-auto mb-4" />
              <p className="text-sm font-medium text-content-primary mb-1">Creating policies...</p>
              <p className="text-xs text-content-tertiary">This will only take a moment</p>
            </div>
          )}

          {step === 'partial-success' && (
            <div className="space-y-6 text-center py-4">
              <div className="flex h-14 w-14 items-center justify-center rounded-2xl bg-warning/10 mx-auto">
                <AlertCircle className="h-6 w-6 text-warning" />
              </div>
              <div>
                <h2 className="text-lg font-semibold text-content-primary mb-1">Almost there</h2>
                <p className="text-sm text-content-tertiary">
                  {createdCount} {createdCount === 1 ? 'policy' : 'policies'} created.{' '}
                  {failedTemplates.length} failed: {failedTemplates.join(', ')}.
                </p>
              </div>
              <div className="flex gap-3 justify-center">
                <Button size="sm" onClick={handleApply}>Retry failed</Button>
                <Button size="sm" variant="ghost" onClick={() => setStep('success')}>Continue anyway</Button>
              </div>
            </div>
          )}

          {step === 'success' && (
            <div className="space-y-8 text-center py-4">
              <motion.div
                initial={shouldReduceMotion ? undefined : { scale: 0 }}
                animate={{ scale: 1 }}
                transition={shouldReduceMotion ? { duration: 0 } : { type: 'spring', stiffness: 200, damping: 12 }}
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
                <h2 className="text-xl font-semibold text-content-primary mb-1">
                  {alreadySetUp ? 'Already set up' : 'You’re protected'}
                </h2>
                <p className="text-sm text-content-tertiary">
                  {alreadySetUp
                    ? 'Your repos already have these policies active.'
                    : `${createdCount} ${createdCount === 1 ? 'policy' : 'policies'} now watching ${repos.length} ${repos.length === 1 ? 'repo' : 'repos'} in observe mode.`
                  }
                </p>
              </motion.div>

              <motion.div
                initial={shouldReduceMotion ? undefined : { opacity: 0, y: 8 }}
                animate={{ opacity: 1, y: 0 }}
                transition={{ delay: shouldReduceMotion ? 0 : 0.2 }}
                className="grid grid-cols-1 sm:grid-cols-3 gap-2 max-w-sm mx-auto"
              >
                <div className="rounded-lg bg-surface-secondary/50 p-3 text-center">
                  <p className="text-lg font-semibold text-content-primary">{alreadySetUp ? 3 : createdCount}</p>
                  <p className="text-2xs text-content-tertiary">Policies</p>
                </div>
                <div className="rounded-lg bg-surface-secondary/50 p-3 text-center">
                  <p className="text-lg font-semibold text-content-primary">{repos.length}</p>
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

      {step === 'connect' && (
        <div className="flex items-center justify-between mt-8 pt-6">
          <Button variant="ghost" size="sm" onClick={onBack}>
            <ArrowLeft className="h-3.5 w-3.5" />
            Back
          </Button>
        </div>
      )}
    </div>
  );
}
