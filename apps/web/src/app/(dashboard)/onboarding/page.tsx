'use client';

import { useState, Suspense } from 'react';
import { useSearchParams } from 'next/navigation';
import { useRouter } from 'next/navigation';
import { AnimatePresence, motion } from 'framer-motion';
import Link from 'next/link';
import { Zap } from 'lucide-react';
import { ProblemPicker } from '@/components/onboarding/problem-picker';
import { PackOnboarding } from '@/components/onboarding/pack-onboarding';
import { CustomRuleOnboarding } from '@/components/onboarding/custom-rule-onboarding';
import { OnboardingScanFlow } from '@/components/onboarding/onboarding-scan-flow';
import { QuickStartFlow } from '@/components/onboarding/quick-start-flow';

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

  const [view, setView] = useState<View>(preselectedPack ? 'pack' : 'picker');
  const [selectedPackId, setSelectedPackId] = useState<string | null>(preselectedPack);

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
                <Link
                  href="/dashboard"
                  className="text-2xs text-accent hover:text-accent-muted transition-colors"
                >
                  Skip setup
                </Link>
              </div>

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
                <PackOnboarding packId={selectedPackId} onBack={handleBack} />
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
                <CustomRuleOnboarding onBack={handleBack} />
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
                <OnboardingScanFlow onBack={handleBack} onComplete={() => router.push('/dashboard')} />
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
