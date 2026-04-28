'use client';

import { useRef } from 'react';
import { motion, AnimatePresence, useReducedMotion } from 'framer-motion';
import { Check, AlertTriangle, ChevronDown, Pencil } from 'lucide-react';
import type { LucideIcon } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { cn } from '@/lib/utils';

interface FlowCardProps {
  step: 'when' | 'if' | 'then';
  label: string;
  icon: LucideIcon;
  summary: string | null;
  isExpanded: boolean;
  isEnabled: boolean;
  isOptional?: boolean;
  isSkipped?: boolean;
  validationState: 'incomplete' | 'valid' | 'error';
  onToggle: () => void;
  onContinue?: () => void;
  showConnector?: boolean;
  children: React.ReactNode;
}

const stepLabels: Record<string, string> = {
  when: 'WHEN',
  if: 'IF',
  then: 'THEN',
};

export function FlowCard({
  step,
  label,
  icon: Icon,
  summary,
  isExpanded,
  isEnabled,
  isOptional,
  isSkipped,
  validationState,
  onToggle,
  onContinue,
  showConnector,
  children,
}: FlowCardProps) {
  const headerId = `flow-card-header-${step}`;
  const regionId = `flow-card-region-${step}`;
  const nextCardRef = useRef<HTMLDivElement>(null);
  const reducedMotion = useReducedMotion();

  const borderColor =
    validationState === 'valid'
      ? 'border-l-success/60'
      : validationState === 'error'
        ? 'border-l-danger/60'
        : 'border-l-edge';

  const handleContinue = () => {
    onContinue?.();
  };

  const continueLabel = step === 'then' ? 'Done' : 'Continue';

  return (
    <div
      className={cn(
        !isEnabled && 'opacity-50 pointer-events-none',
      )}
      aria-disabled={!isEnabled || undefined}
      ref={nextCardRef}
    >
      <div
        className={cn(
          'rounded-xl border border-edge bg-surface-secondary/30 border-l-[3px] transition-colors duration-200',
          borderColor,
        )}
      >
        <button
          id={headerId}
          role="button"
          aria-expanded={isExpanded}
          aria-controls={regionId}
          tabIndex={isEnabled ? 0 : -1}
          onClick={onToggle}
          onKeyDown={(e) => {
            if (e.key === 'Enter' || e.key === ' ') {
              e.preventDefault();
              onToggle();
            }
          }}
          className="flex items-center gap-3 w-full px-5 py-4 text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/40 focus-visible:ring-inset rounded-xl"
        >
          <div className={cn(
            'flex h-7 w-7 items-center justify-center rounded-lg',
            validationState === 'valid' ? 'bg-success/10 text-success' : 'bg-surface-tertiary text-content-tertiary',
          )}>
            {validationState === 'valid' ? (
              <Check className="h-3.5 w-3.5" aria-label="Complete" />
            ) : validationState === 'error' ? (
              <AlertTriangle className="h-3.5 w-3.5 text-danger" aria-label="Error" />
            ) : (
              <Icon className="h-3.5 w-3.5" />
            )}
          </div>

          <div className="flex-1 min-w-0">
            <div className="flex items-center gap-2">
              <span className="text-2xs font-semibold text-content-tertiary uppercase tracking-wider">
                {stepLabels[step]}
              </span>
              {isOptional && (
                <span className="text-2xs text-content-tertiary">(optional)</span>
              )}
            </div>
            {!isExpanded && (
              <p className="text-sm text-content-primary truncate mt-0.5">
                {isSkipped ? (
                  <span className="text-content-tertiary italic">Skipped — rule always runs</span>
                ) : summary ? (
                  summary
                ) : !isEnabled ? (
                  <span className="text-content-tertiary">Configure trigger first</span>
                ) : (
                  <span className="text-content-tertiary">{label}</span>
                )}
              </p>
            )}
          </div>

          {!isExpanded && isEnabled && (summary || isSkipped) && (
            <Pencil className="h-3.5 w-3.5 text-content-tertiary" />
          )}
          {isExpanded && (
            <ChevronDown className="h-4 w-4 text-content-tertiary" />
          )}
        </button>

        <AnimatePresence initial={false}>
          {isExpanded && (
            <motion.div
              id={regionId}
              role="region"
              aria-labelledby={headerId}
              initial={reducedMotion ? { opacity: 1 } : { opacity: 0, height: 0 }}
              animate={{ opacity: 1, height: 'auto' }}
              exit={reducedMotion ? { opacity: 0 } : { opacity: 0, height: 0 }}
              transition={{ duration: reducedMotion ? 0 : 0.2, ease: [0.25, 0.46, 0.45, 0.94] }}
              className="overflow-hidden"
            >
              <div className="px-5 pb-5 pt-1">
                {children}

                {onContinue && (
                  <div className="flex justify-end mt-5 pt-4 border-t border-edge">
                    <Button size="sm" variant="secondary" onClick={handleContinue}>
                      {continueLabel}
                    </Button>
                  </div>
                )}
              </div>
            </motion.div>
          )}
        </AnimatePresence>
      </div>

      {showConnector && (
        <div className="flex justify-center py-1" aria-hidden="true">
          <div className="h-6 border-l border-edge" />
        </div>
      )}
    </div>
  );
}
