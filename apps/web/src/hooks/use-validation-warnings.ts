'use client';

import { createContext, useContext } from 'react';
import type { ValidationWarning } from '@tinyops/shared';

interface ValidationWarningsContextValue {
  warnings: ValidationWarning[];
  hasWarnings: boolean;
  getWarningsForRule: (ruleId: string) => ValidationWarning[];
  degradedCount: number;
  totalCount: number;
}

export const ValidationWarningsContext = createContext<ValidationWarningsContextValue>({
  warnings: [],
  hasWarnings: false,
  getWarningsForRule: () => [],
  degradedCount: 0,
  totalCount: 0,
});

export function useValidationWarnings() {
  return useContext(ValidationWarningsContext);
}
