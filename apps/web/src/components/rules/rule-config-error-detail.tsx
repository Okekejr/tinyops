'use client';

import { useRef, useEffect, useCallback } from 'react';
import { AnimatePresence, motion } from 'framer-motion';
import { useRouter } from 'next/navigation';
import { toast } from 'sonner';
import type { ValidationWarning } from '@tinyops/shared';
import { Button } from '@/components/ui/button';

function formatRelativeTime(iso: string): string {
  const ms = Date.now() - new Date(iso).getTime();
  const minutes = Math.floor(ms / 60000);
  if (minutes < 60) return `${minutes}m ago`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `${hours}h ago`;
  const days = Math.floor(hours / 24);
  return `${days}d ago`;
}

interface RuleConfigErrorDetailProps {
  ruleId: string;
  warnings: ValidationWarning[];
  expanded: boolean;
  onCollapse: () => void;
}

export function RuleConfigErrorDetail({ ruleId, warnings, expanded, onCollapse }: RuleConfigErrorDetailProps) {
  const router = useRouter();
  const editButtonRef = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    if (expanded) {
      editButtonRef.current?.focus();
    }
  }, [expanded]);

  const handleCopyDiagnostics = useCallback(() => {
    const diagnosticInfo = warnings.map(w =>
      `Field: ${w.field}\nDetail: ${w.detail}\nRule: ${w.ruleName ?? ruleId}`
    ).join('\n---\n');
    navigator.clipboard.writeText(diagnosticInfo);
    toast.success('Diagnostic info copied to clipboard');
  }, [warnings, ruleId]);

  const handleDismiss = useCallback(() => {
    sessionStorage.setItem(`config-detail-dismissed-${ruleId}`, 'true');
    onCollapse();
  }, [ruleId, onCollapse]);

  return (
    <AnimatePresence>
      {expanded && (
        <motion.div
          id={`config-detail-${ruleId}`}
          role="region"
          aria-label="Configuration issue details"
          initial={{ height: 0, opacity: 0 }}
          animate={{ height: 'auto', opacity: 1 }}
          exit={{ height: 0, opacity: 0 }}
          transition={{ duration: 0.2, ease: 'easeOut' }}
          className="overflow-hidden"
          onKeyDown={(e) => { if (e.key === 'Escape') onCollapse(); }}
        >
          <div className="px-4 py-3 bg-warning/5 rounded-b-md space-y-2 mt-1">
            {warnings.map((warning, i) => (
              <p key={i} className="text-sm text-content-tertiary">
                The {warning.field === 'conditionConfig' ? 'condition' : warning.field === 'actionConfig' ? 'action' : 'condition'} configuration
                needs attention. This rule is skipped during evaluation until the configuration is updated.
                {warning.lastSuccessful && (
                  <> Last evaluated successfully: {formatRelativeTime(warning.lastSuccessful)}.</>
                )}
              </p>
            ))}
            <div className="flex items-center gap-2">
              <Button
                ref={editButtonRef}
                size="sm"
                variant="secondary"
                onClick={() => router.push(`/rules/${ruleId}`)}
              >
                Edit Rule
              </Button>
              <Button size="sm" variant="ghost" onClick={handleCopyDiagnostics}>
                Copy diagnostic info
              </Button>
              <Button size="sm" variant="ghost" onClick={handleDismiss}>
                Dismiss
              </Button>
            </div>
          </div>
        </motion.div>
      )}
    </AnimatePresence>
  );
}
