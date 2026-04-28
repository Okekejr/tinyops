'use client';

import { useMemo } from 'react';
import { generateSentence } from '@/lib/rule-sentence';
import type { RuleFormState } from '@/lib/rule-yaml';
import { cn } from '@/lib/utils';

interface RuleSentenceProps {
  state: RuleFormState;
  className?: string;
}

export function RuleSentence({ state, className }: RuleSentenceProps) {
  const segments = useMemo(() => generateSentence(state), [state]);

  const hasContent = segments.some(
    (s) => s.type !== 'placeholder' && s.text.trim() !== ',' && s.text.trim() !== '.',
  );

  if (!hasContent) return null;

  return (
    <p
      aria-live="polite"
      className={cn(
        'text-sm leading-relaxed',
        className,
      )}
    >
      {segments.map((segment, i) => (
        <span
          key={i}
          className={cn(
            segment.type === 'placeholder'
              ? 'text-content-tertiary italic'
              : 'text-content-secondary',
          )}
        >
          {segment.text}
        </span>
      ))}
    </p>
  );
}
