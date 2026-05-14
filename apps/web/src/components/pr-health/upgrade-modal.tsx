'use client';

import { motion, AnimatePresence } from 'framer-motion';
import { X, Check, Minus } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { useUpgrade } from '@/hooks/use-upgrade';
import { PLAN_LIMITS } from '@tinyops/shared';

interface UpgradeModalProps {
  isOpen: boolean;
  onClose: () => void;
}

const plans = [
  {
    name: 'Free',
    price: '$0/mo',
    current: true,
    features: [
      { text: `${PLAN_LIMITS.free.maxProtectedRepos} repo`, included: true },
      { text: `${PLAN_LIMITS.free.maxRules} rules`, included: true },
      { text: 'Daily digest only', included: true },
      { text: 'Basic dashboard', included: true },
      { text: 'Real-time alerts', included: false },
      { text: 'Advanced trends', included: false },
      { text: 'Custom thresholds', included: false },
    ],
  },
  {
    name: 'Pro',
    price: '$19/mo',
    current: false,
    recommended: true,
    features: [
      { text: `${PLAN_LIMITS.pro.maxProtectedRepos} repos`, included: true },
      { text: `${PLAN_LIMITS.pro.maxRules} rules`, included: true },
      { text: 'Real-time alerts', included: true },
      { text: 'Advanced trends', included: true },
      { text: 'Review SLA rules', included: true },
      { text: 'Custom thresholds', included: true },
      { text: 'Priority support', included: true },
    ],
  },
];

export function UpgradeModal({ isOpen, onClose }: UpgradeModalProps) {
  const { upgrade, loading: upgradeLoading } = useUpgrade();

  return (
    <AnimatePresence>
      {isOpen && (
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
            className="w-full max-w-lg rounded-xl border border-edge bg-surface-secondary p-8"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between mb-6">
              <h2 className="text-lg font-semibold text-content-primary">
                Unlock Multi-Repo PR Health
              </h2>
              <button onClick={onClose} className="text-content-tertiary hover:text-content-secondary">
                <X className="h-4 w-4" />
              </button>
            </div>

            <p className="text-sm text-content-tertiary mb-6">
              Your free plan covers {PLAN_LIMITS.free.maxProtectedRepos} repository. Upgrade to Pro to monitor up to {PLAN_LIMITS.pro.maxProtectedRepos} repos with advanced rules and faster polling.
            </p>

            <div className="grid grid-cols-2 gap-4 mb-6">
              {plans.map((plan) => (
                <div
                  key={plan.name}
                  className={`relative rounded-xl border p-5 ${
                    plan.recommended
                      ? 'border-accent ring-1 ring-accent/20'
                      : 'border-edge'
                  }`}
                >
                  {plan.recommended && (
                    <span className="absolute -top-2.5 right-4 rounded-full bg-accent px-2.5 py-0.5 text-2xs text-surface-primary font-medium">
                      Recommended
                    </span>
                  )}
                  <p className="text-sm font-semibold text-content-primary mb-1">{plan.name}</p>
                  <p className="text-xl font-bold text-content-primary mb-4">{plan.price}</p>
                  <div className="space-y-2">
                    {plan.features.map((f) => (
                      <div key={f.text} className="flex items-center gap-2 text-xs">
                        {f.included ? (
                          <Check className="h-3 w-3 text-success shrink-0" />
                        ) : (
                          <Minus className="h-3 w-3 text-content-tertiary/40 shrink-0" />
                        )}
                        <span className={f.included ? 'text-content-secondary' : 'text-content-tertiary/60'}>
                          {f.text}
                        </span>
                      </div>
                    ))}
                  </div>
                  <div className="mt-4">
                    {plan.current ? (
                      <Button variant="secondary" size="sm" className="w-full" disabled>
                        Current Plan
                      </Button>
                    ) : (
                      <Button
                        size="sm"
                        className="w-full"
                        onClick={() => upgrade('pro')}
                        loading={upgradeLoading === 'pro'}
                      >
                        Upgrade to Pro
                      </Button>
                    )}
                  </div>
                </div>
              ))}
            </div>

            <p className="text-2xs text-content-tertiary text-center">
              Not ready? You can still customize your free repo.
            </p>
          </motion.div>
        </motion.div>
      )}
    </AnimatePresence>
  );
}
