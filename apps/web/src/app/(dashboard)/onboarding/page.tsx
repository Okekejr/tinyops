'use client';

import { useState, useEffect, Suspense } from 'react';
import { useSearchParams } from 'next/navigation';
import { useRouter } from 'next/navigation';
import { AnimatePresence, motion } from 'framer-motion';
import { Zap } from 'lucide-react';
import { useSession } from 'next-auth/react';
import { PACK_REGISTRY } from '@tinyops/shared';
import { ProblemPicker } from '@/components/onboarding/problem-picker';
import { PackOnboarding } from '@/components/onboarding/pack-onboarding';
import { CustomRuleOnboarding } from '@/components/onboarding/custom-rule-onboarding';
import { OnboardingScanFlow } from '@/components/onboarding/onboarding-scan-flow';
import { QuickStartFlow } from '@/components/onboarding/quick-start-flow';
import { ResumeBanner } from '@/components/onboarding/resume-banner';
import {
  loadOnboardingProgress,
  clearOnboardingProgress,
  type OnboardingProgress,
} from '@/lib/onboarding-persistence';
import { apiClient } from '@/lib/api-client';

type View = 'picker' | 'pack' | 'custom' | 'scan' | 'quick-start';

export default function OnboardingPage() {
  return (
    <Suspense fallback={<div className="min-h-screen bg-surface-primary" />}>
      <OnboardingContent />
    </Suspense>
  );
}

function OnboardingContent() {
  const searchParams = useSearchParams();
  const router = useRouter();
  const preselectedPack = searchParams.get('pack');

  const { data: session, status: sessionStatus } = useSession();
  const orgId = (session as { user?: { orgId?: string } })?.user?.orgId;

  const [view, setView] = useState<View>(preselectedPack ? 'pack' : 'picker');
  const [selectedPackId, setSelectedPackId] = useState<string | null>(preselectedPack);
  const [isResuming, setIsResuming] = useState(false);
  const [initialFlowState, setInitialFlowState] = useState<Record<string, unknown> | undefined>();

  const [rawSavedProgress] = useState<unknown>(() => {
    try {
      const raw = localStorage.getItem('tinyops_onboarding_progress');
      if (!raw) return null;
      return JSON.parse(raw);
    } catch {
      return null;
    }
  });

  const [savedProgress, setSavedProgress] = useState<OnboardingProgress | null>(null);

  useEffect(() => {
    if (preselectedPack) return;
    if (sessionStatus !== 'authenticated' || !orgId || !rawSavedProgress) return;

    const loaded = loadOnboardingProgress(orgId);
    if (!loaded) return;

    if (loaded.packId && !PACK_REGISTRY[loaded.packId]) {
      clearOnboardingProgress();
      return;
    }

    apiClient
      .listPacks()
      .then((data) => {
        const packs = data as Array<{ id: string; activated: boolean }>;
        const activatedPack = loaded.packId
          ? packs.find((p) => p.id === loaded.packId && p.activated)
          : null;
        if (activatedPack) {
          clearOnboardingProgress();
        } else {
          setSavedProgress(loaded);
        }
      })
      .catch((e) => {
        console.error(e);
        setSavedProgress(loaded);
      });
  }, [sessionStatus, orgId, rawSavedProgress, preselectedPack]);

  useEffect(() => {
    const handler = (e: StorageEvent) => {
      if (e.key === 'tinyops_onboarding_progress' && !e.newValue) {
        setSavedProgress(null);
      }
    };
    window.addEventListener('storage', handler);
    return () => window.removeEventListener('storage', handler);
  }, []);

  const handleSelectPack = (packId: string) => {
    setSelectedPackId(packId);
    setView('pack');
  };

  const handleSelectCustom = () => {
    setView('custom');
  };

  const handleSelectScan = () => {
    setView('scan');
  };

  const handleSelectQuickStart = () => {
    setView('quick-start');
  };

  const handleBack = () => {
    setView('picker');
    setSelectedPackId(null);
    setIsResuming(false);
    setInitialFlowState(undefined);
  };

  const handleResume = () => {
    if (!savedProgress) return;
    setIsResuming(true);
    setInitialFlowState(savedProgress.flowState);
    setView(savedProgress.view);
    setSelectedPackId(savedProgress.packId);
    setSavedProgress(null);
  };

  const handleStartFresh = () => {
    clearOnboardingProgress();
    setSavedProgress(null);
  };

  const handleSkipSetup = () => {
    clearOnboardingProgress();
    router.push('/dashboard');
  };

  return (
    <div className="fixed inset-0 z-40 bg-surface-primary flex flex-col overflow-y-auto">
      <div className="flex-1 flex flex-col items-center justify-center px-6 py-12">
        <div className="w-full max-w-lg">
          {view === 'picker' && (
            <div>
              <div className="flex items-center justify-between mb-8">
                <div className="flex items-center gap-2.5">
                  <div className="flex h-7 w-7 items-center justify-center rounded-lg bg-accent">
                    <Zap className="h-3.5 w-3.5 text-surface-primary" />
                  </div>
                  <span className="text-sm font-semibold">TinyOps</span>
                </div>
                <button
                  onClick={handleSkipSetup}
                  className="text-2xs text-accent hover:text-accent-muted transition-colors"
                >
                  Skip setup
                </button>
              </div>

              <AnimatePresence>
                {savedProgress && (
                  <ResumeBanner
                    key="resume"
                    progress={savedProgress}
                    onResume={handleResume}
                    onStartFresh={handleStartFresh}
                  />
                )}
              </AnimatePresence>

              <ProblemPicker
                onSelectPack={handleSelectPack}
                onSelectCustom={handleSelectCustom}
                onSelectScan={handleSelectScan}
                onSelectQuickStart={handleSelectQuickStart}
              />
            </div>
          )}

          <AnimatePresence mode="wait">
            {view === 'pack' && selectedPackId && (
              <motion.div
                key="pack"
                initial={{ opacity: 0, x: 20 }}
                animate={{ opacity: 1, x: 0 }}
                exit={{ opacity: 0, x: -20 }}
                transition={{ duration: 0.25 }}
              >
                <PackOnboarding
                  packId={selectedPackId}
                  onBack={handleBack}
                  initialState={isResuming ? initialFlowState : undefined}
                  isResuming={isResuming}
                />
              </motion.div>
            )}

            {view === 'custom' && (
              <motion.div
                key="custom"
                initial={{ opacity: 0, x: 20 }}
                animate={{ opacity: 1, x: 0 }}
                exit={{ opacity: 0, x: -20 }}
                transition={{ duration: 0.25 }}
              >
                <CustomRuleOnboarding
                  onBack={handleBack}
                  initialState={isResuming ? initialFlowState : undefined}
                />
              </motion.div>
            )}

            {view === 'scan' && (
              <motion.div
                key="scan"
                initial={{ opacity: 0, x: 20 }}
                animate={{ opacity: 1, x: 0 }}
                exit={{ opacity: 0, x: -20 }}
                transition={{ duration: 0.25 }}
              >
                <OnboardingScanFlow
                  onBack={handleBack}
                  onComplete={() => router.push('/dashboard')}
                />
              </motion.div>
            )}

            {view === 'quick-start' && (
              <motion.div
                key="quick-start"
                initial={{ opacity: 0, x: 20 }}
                animate={{ opacity: 1, x: 0 }}
                exit={{ opacity: 0, x: -20 }}
                transition={{ duration: 0.25 }}
              >
                <QuickStartFlow onBack={handleBack} onComplete={() => router.push('/dashboard')} />
              </motion.div>
            )}
          </AnimatePresence>
        </div>
      </div>
    </div>
  );
}
