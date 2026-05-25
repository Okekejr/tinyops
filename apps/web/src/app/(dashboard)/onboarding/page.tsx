'use client';

import { useState, useEffect, useCallback, Suspense } from 'react';
import { useSearchParams } from 'next/navigation';
import { useRouter } from 'next/navigation';
import { AnimatePresence } from 'framer-motion';
import { useSession } from 'next-auth/react';
import { PACK_REGISTRY } from '@tinyops/shared';
import { OnboardingShell } from '@/components/onboarding/onboarding-shell';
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
import { safeLocalStorage } from '@/lib/safe-storage';
import { FreePlanSummary } from '@/components/billing/free-plan-summary';
import { useBillingStatus } from '@/contexts/billing-status-context';
import type { StepConfig } from '@/components/onboarding/step-indicator';

type View = 'picker' | 'pack' | 'custom' | 'scan' | 'quick-start' | 'free-summary';

const PACK_STEPS: StepConfig[] = [
  { label: 'Connect' },
  { label: 'Configure' },
  { label: 'Scan' },
  { label: 'Activate' },
];

const CUSTOM_STEPS: StepConfig[] = [
  { label: 'Integration' },
  { label: 'Template' },
  { label: 'Test' },
];

const SCAN_STEPS: StepConfig[] = [
  { label: 'Connect' },
  { label: 'Scan' },
  { label: 'Review' },
  { label: 'Done' },
];

const QUICK_START_STEPS: StepConfig[] = [
  { label: 'Connect' },
  { label: 'Confirm' },
  { label: 'Done' },
];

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
  const { billingStatus } = useBillingStatus();

  const { data: session, status: sessionStatus, update: updateSession } = useSession();
  const orgId = (session as { user?: { orgId?: string } })?.user?.orgId;

  const markOnboardingDone = useCallback(async () => {
    await apiClient.completeOnboarding().catch(() => { void 0; });
    await updateSession({ onboardingComplete: true });
  }, [updateSession]);

  const handleOnboardingComplete = useCallback(async () => {
    await markOnboardingDone();
    const shown = safeLocalStorage.getItem('tinyops_free_summary_shown');
    if (billingStatus?.plan === 'free' && shown !== '1') {
      safeLocalStorage.setItem('tinyops_free_summary_shown', '1');
      setView('free-summary');
    } else {
      window.location.href = '/dashboard';
    }
  }, [billingStatus, markOnboardingDone]);

  const [view, setView] = useState<View>(preselectedPack ? 'pack' : 'picker');
  const [selectedPackId, setSelectedPackId] = useState<string | null>(preselectedPack);
  const [isResuming, setIsResuming] = useState(false);
  const [initialFlowState, setInitialFlowState] = useState<Record<string, unknown> | undefined>();
  const [currentStep, setCurrentStep] = useState(1);
  const [direction, setDirection] = useState<'forward' | 'backward'>('forward');

  const [rawSavedProgress] = useState<unknown>(() => {
    try {
      const raw = safeLocalStorage.getItem('tinyops_onboarding_progress');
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

  const handleStepChange = useCallback((step: number, dir?: 'forward' | 'backward') => {
    setDirection(dir ?? (step > currentStep ? 'forward' : 'backward'));
    setCurrentStep(step);
  }, [currentStep]);

  const handleSelectPack = (packId: string) => {
    setSelectedPackId(packId);
    setDirection('forward');
    setCurrentStep(1);
    setView('pack');
  };

  const handleSelectCustom = () => {
    setDirection('forward');
    setCurrentStep(1);
    setView('custom');
  };

  const handleSelectScan = () => {
    setDirection('forward');
    setCurrentStep(1);
    setView('scan');
  };

  const handleSelectQuickStart = () => {
    setDirection('forward');
    setCurrentStep(1);
    setView('quick-start');
  };

  const handleBack = () => {
    setDirection('backward');
    setView('picker');
    setSelectedPackId(null);
    setIsResuming(false);
    setInitialFlowState(undefined);
    setCurrentStep(1);
  };

  const handleResume = () => {
    if (!savedProgress) return;
    setIsResuming(true);
    setInitialFlowState(savedProgress.flowState);
    setDirection('forward');
    setView(savedProgress.view);
    setSelectedPackId(savedProgress.packId);
    if (savedProgress.meta?.currentStep) {
      setCurrentStep(savedProgress.meta.currentStep);
    }
    setSavedProgress(null);
  };

  const handleStartFresh = () => {
    clearOnboardingProgress();
    setSavedProgress(null);
  };

  const handleSkipSetup = async () => {
    clearOnboardingProgress();
    sessionStorage.setItem('tinyops_just_onboarded', 'true');
    sessionStorage.setItem('tinyops_onboarding_path', 'skip');
    await markOnboardingDone();
    window.location.href = '/dashboard';
  };

  const stepsForView = (): StepConfig[] | undefined => {
    switch (view) {
      case 'pack': return PACK_STEPS;
      case 'custom': return CUSTOM_STEPS;
      case 'scan': return SCAN_STEPS;
      case 'quick-start': return QUICK_START_STEPS;
      default: return undefined;
    }
  };

  return (
    <OnboardingShell
      steps={stepsForView()}
      currentStep={view !== 'picker' ? currentStep : undefined}
      onSkip={handleSkipSetup}
      showSkip={true}
      direction={direction}
      stepKey={view}
      wide={view === 'scan'}
      footer={undefined}
    >
      {view === 'picker' && (
        <div>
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

      {view === 'pack' && selectedPackId && (
        <PackOnboarding
          packId={selectedPackId}
          onBack={handleBack}
          initialState={isResuming ? initialFlowState : undefined}
          isResuming={isResuming}
          onStepChange={handleStepChange}
        />
      )}

      {view === 'custom' && (
        <CustomRuleOnboarding
          onBack={handleBack}
          initialState={isResuming ? initialFlowState : undefined}
          onStepChange={handleStepChange}
        />
      )}

      {view === 'scan' && (
        <OnboardingScanFlow
          onBack={handleBack}
          onComplete={async () => {
            sessionStorage.setItem('tinyops_just_onboarded', 'true');
            sessionStorage.setItem('tinyops_onboarding_path', 'scan');
            await handleOnboardingComplete();
          }}
          onStepChange={handleStepChange}
        />
      )}

      {view === 'quick-start' && (
        <QuickStartFlow
          onBack={handleBack}
          onComplete={async () => {
            sessionStorage.setItem('tinyops_just_onboarded', 'true');
            sessionStorage.setItem('tinyops_onboarding_path', 'quick-start');
            await handleOnboardingComplete();
          }}
          onStepChange={handleStepChange}
        />
      )}

      {view === 'free-summary' && (
        <FreePlanSummary onContinue={() => { window.location.href = '/dashboard'; }} />
      )}
    </OnboardingShell>
  );
}
