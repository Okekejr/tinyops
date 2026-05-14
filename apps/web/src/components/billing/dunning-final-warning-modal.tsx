'use client';

import { useState, useEffect, useRef, useCallback } from 'react';
import { motion, AnimatePresence, useReducedMotion } from 'framer-motion';
import { useBillingStatus } from '@/contexts/billing-status-context';
import { PLAN_LIMITS } from '@tinyops/shared';

const DISMISS_KEY = 'tinyops:dunning-final-dismissed-at';
const TWENTY_FOUR_HOURS = 24 * 60 * 60 * 1000;

export function DunningFinalWarningModal() {
  const { billingStatus } = useBillingStatus();
  const [isOpen, setIsOpen] = useState(false);
  const modalRef = useRef<HTMLDivElement>(null);
  const previousFocusRef = useRef<HTMLElement | null>(null);
  const reducedMotion = useReducedMotion();

  const daysSinceFailure = billingStatus?.paymentFailedAt
    ? Math.floor((Date.now() - new Date(billingStatus.paymentFailedAt).getTime()) / 86400000)
    : 0;

  const daysRemaining = Math.max(0, 14 - daysSinceFailure);

  useEffect(() => {
    if (!billingStatus) return;
    if (billingStatus.paymentStatus === 'active') {
      localStorage.removeItem(DISMISS_KEY);
      return;
    }
    if (daysSinceFailure < 12) return;

    const dismissedAt = localStorage.getItem(DISMISS_KEY);
    if (dismissedAt && Date.now() - parseInt(dismissedAt, 10) < TWENTY_FOUR_HOURS) return;

    setIsOpen(true);
  }, [billingStatus, daysSinceFailure]);

  useEffect(() => {
    if (isOpen) {
      previousFocusRef.current = document.activeElement as HTMLElement;
      document.body.style.overflow = 'hidden';
      const firstButton = modalRef.current?.querySelector<HTMLButtonElement>('[data-primary-cta]');
      firstButton?.focus();
    } else {
      document.body.style.overflow = '';
      previousFocusRef.current?.focus();
    }
    return () => { document.body.style.overflow = ''; };
  }, [isOpen]);

  const dismiss = useCallback(() => {
    localStorage.setItem(DISMISS_KEY, String(Date.now()));
    setIsOpen(false);
  }, []);

  useEffect(() => {
    if (!isOpen) return;
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') dismiss();
      if (e.key === 'Tab') {
        const focusable = modalRef.current?.querySelectorAll<HTMLElement>(
          'button, [href], input, select, textarea, [tabindex]:not([tabindex="-1"])',
        );
        if (!focusable || focusable.length === 0) return;
        const first = focusable[0];
        const last = focusable[focusable.length - 1];
        if (e.shiftKey && document.activeElement === first) {
          e.preventDefault();
          last.focus();
        } else if (!e.shiftKey && document.activeElement === last) {
          e.preventDefault();
          first.focus();
        }
      }
    };
    document.addEventListener('keydown', handleKeyDown);
    return () => document.removeEventListener('keydown', handleKeyDown);
  }, [isOpen, dismiss]);

  if (!isOpen || !billingStatus) return null;

  const circumference = 2 * Math.PI * 42;
  const progress = Math.min(1, daysSinceFailure / 14);
  const dashOffset = circumference * (1 - progress);

  return (
    <AnimatePresence>
      {isOpen && (
        <motion.div
          initial={reducedMotion ? { opacity: 1 } : { opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          className="fixed inset-0 z-50 flex items-center justify-center p-4"
        >
          <div className="absolute inset-0 bg-black/60 backdrop-blur-sm" onClick={dismiss} />
          <motion.div
            ref={modalRef}
            role="dialog"
            aria-modal="true"
            aria-labelledby="dunning-warning-title"
            initial={reducedMotion ? {} : { opacity: 0, scale: 0.96 }}
            animate={{ opacity: 1, scale: 1 }}
            exit={reducedMotion ? {} : { opacity: 0, scale: 0.96 }}
            transition={{ duration: 0.2, ease: 'easeOut' }}
            className="relative bg-surface-secondary border border-edge rounded-2xl shadow-xl max-w-md w-full p-6"
          >
            <div className="flex flex-col items-center text-center">
              <div className="relative w-24 h-24 mb-4">
                <svg className="w-24 h-24 -rotate-90" viewBox="0 0 96 96">
                  <circle
                    cx="48"
                    cy="48"
                    r="42"
                    fill="none"
                    stroke="currentColor"
                    strokeWidth="4"
                    className="text-edge"
                  />
                  <motion.circle
                    cx="48"
                    cy="48"
                    r="42"
                    fill="none"
                    stroke="currentColor"
                    strokeWidth="4"
                    strokeLinecap="round"
                    className="text-danger"
                    strokeDasharray={circumference}
                    initial={reducedMotion ? { strokeDashoffset: dashOffset } : { strokeDashoffset: circumference }}
                    animate={{ strokeDashoffset: dashOffset }}
                    transition={{ duration: 1.2, ease: 'easeOut', delay: 0.3 }}
                  />
                </svg>
                <div className="absolute inset-0 flex flex-col items-center justify-center">
                  <span className="text-2xl font-bold text-content-primary">{daysRemaining}</span>
                  <span className="text-2xs text-content-tertiary">days left</span>
                </div>
              </div>

              <h2 id="dunning-warning-title" className="text-base font-semibold text-content-primary">
                {daysRemaining === 0
                  ? 'Your account is being downgraded'
                  : 'Your account will be downgraded'}
              </h2>
              <p className="text-sm text-content-secondary mt-2">
                {daysRemaining === 0
                  ? "We haven't been able to process your payment. Your account is being downgraded to the free plan. Update your payment method now to restore your features."
                  : `We haven't been able to process your payment. Without a valid payment method, your account will be downgraded in ${daysRemaining} day${daysRemaining !== 1 ? 's' : ''}.`}
              </p>

              {billingStatus.usage && (() => {
                const rulesExcess = Math.max(0, billingStatus.usage.rules.used - PLAN_LIMITS.free.maxRules);
                const integrationsExcess = Math.max(0, billingStatus.usage.integrations.used - PLAN_LIMITS.free.integrations);
                const teamMembersExcess = Math.max(0, billingStatus.usage.teamMembers.used - PLAN_LIMITS.free.maxTeamMembers);
                const totalExcess = rulesExcess + integrationsExcess + teamMembersExcess;

                if (totalExcess > 0) {
                  return (
                    <div className="w-full mt-4 p-3 rounded-lg bg-surface-tertiary text-left">
                      <p className="text-2xs font-medium text-content-secondary uppercase tracking-wider mb-2">
                        What you&apos;ll lose
                      </p>
                      <ul className="space-y-1.5 text-xs text-content-secondary">
                        {rulesExcess > 0 && (
                          <li className="flex justify-between">
                            <span>You have <strong>{billingStatus.usage.rules.used}</strong> rules. Free plan allows <strong>{PLAN_LIMITS.free.maxRules}</strong>.</span>
                            <span className="text-warning font-medium">
                              {rulesExcess} {rulesExcess === 1 ? 'rule' : 'rules'} will be paused
                            </span>
                          </li>
                        )}
                        {integrationsExcess > 0 && (
                          <li className="flex justify-between">
                            <span>You have <strong>{billingStatus.usage.integrations.used}</strong> integrations. Free plan allows <strong>{PLAN_LIMITS.free.integrations}</strong>.</span>
                            <span className="text-warning font-medium">
                              {integrationsExcess} will be disconnected
                            </span>
                          </li>
                        )}
                        {teamMembersExcess > 0 && (
                          <li className="flex justify-between">
                            <span>You have <strong>{billingStatus.usage.teamMembers.used}</strong> team members. Free plan allows <strong>{PLAN_LIMITS.free.maxTeamMembers}</strong>.</span>
                            <span className="text-warning font-medium">
                              {teamMembersExcess} will be removed
                            </span>
                          </li>
                        )}
                      </ul>
                    </div>
                  );
                }

                return (
                  <div className="w-full mt-4 p-3 rounded-lg bg-surface-tertiary text-left">
                    <p className="text-xs text-content-secondary">
                      Your current usage is within free plan limits. No rules, integrations, or team members will be affected.
                    </p>
                  </div>
                );
              })()}

              <button
                data-primary-cta
                onClick={() => { dismiss(); window.location.href = '/settings?tab=billing&action=update-payment'; }}
                className="w-full mt-4 py-2.5 px-4 rounded-lg bg-accent text-white text-sm font-medium hover:bg-accent/90 transition-colors focus:outline-none focus:ring-2 focus:ring-accent/50 focus:ring-offset-2 focus:ring-offset-surface-secondary"
              >
                Update payment — takes 30 seconds
              </button>
              <button
                onClick={dismiss}
                className="mt-3 text-xs text-content-tertiary hover:text-content-secondary transition-colors"
              >
                Remind me tomorrow
              </button>
              {daysRemaining > 0 && (
                <p className="text-2xs text-content-tertiary mt-1">
                  Your account will be downgraded in {daysRemaining} day{daysRemaining !== 1 ? 's' : ''} if payment isn&apos;t updated
                </p>
              )}
            </div>
          </motion.div>
        </motion.div>
      )}
    </AnimatePresence>
  );
}
