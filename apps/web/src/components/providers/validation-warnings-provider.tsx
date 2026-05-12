'use client';

import { useRef, useEffect, useMemo, useCallback, type ReactNode } from 'react';
import { toast } from 'sonner';
import type { ValidationWarning } from '@tinyops/shared';
import { ValidationWarningsContext } from '@/hooks/use-validation-warnings';

interface Props {
  warnings: ValidationWarning[];
  totalCount: number;
  children: ReactNode;
}

export function ValidationWarningsProvider({ warnings, totalCount, children }: Props) {
  const prevCountRef = useRef<number>(0);
  const isInitialMount = useRef(true);

  const degradedCount = useMemo(
    () => new Set(warnings.map(w => w.ruleId)).size,
    [warnings],
  );

  const getWarningsForRule = useCallback(
    (ruleId: string) => warnings.filter(w => w.ruleId === ruleId),
    [warnings],
  );

  useEffect(() => {
    if (isInitialMount.current) {
      isInitialMount.current = false;
      prevCountRef.current = degradedCount;
      return;
    }
    if (degradedCount > prevCountRef.current) {
      const newCount = degradedCount - prevCountRef.current;
      toast.warning(
        newCount === 1
          ? '1 rule skipped due to a configuration issue'
          : `${newCount} rules skipped due to configuration issues`,
        {
          duration: 8000,
          action: {
            label: 'Show affected rules',
            onClick: () => {
              window.location.href = '/rules?health=config_issue';
            },
          },
        },
      );
    }
    prevCountRef.current = degradedCount;
  }, [degradedCount]);

  const value = useMemo(() => ({
    warnings,
    hasWarnings: warnings.length > 0,
    getWarningsForRule,
    degradedCount,
    totalCount,
  }), [warnings, getWarningsForRule, degradedCount, totalCount]);

  return (
    <ValidationWarningsContext.Provider value={value}>
      {children}
    </ValidationWarningsContext.Provider>
  );
}
