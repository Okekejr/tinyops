'use client';

import { motion } from 'framer-motion';
import { cn } from '@/lib/utils';

interface PeriodToggleProps {
  value: '7d' | '30d';
  onChange: (v: '7d' | '30d') => void;
}

const options: { label: string; value: '7d' | '30d' }[] = [
  { label: '7 days', value: '7d' },
  { label: '30 days', value: '30d' },
];

export function PeriodToggle({ value, onChange }: PeriodToggleProps) {
  return (
    <div className="flex items-center gap-0.5 rounded-lg bg-surface-secondary p-0.5 border border-edge">
      {options.map((opt) => {
        const isActive = value === opt.value;
        return (
          <button
            key={opt.value}
            onClick={() => onChange(opt.value)}
            className={cn(
              'relative rounded-md px-3 py-1.5 text-xs font-medium transition-colors',
              isActive ? 'text-content-primary' : 'text-content-tertiary hover:text-content-secondary',
            )}
          >
            {isActive && (
              <motion.div
                layoutId="period-toggle-active"
                className="absolute inset-0 rounded-md bg-surface-tertiary"
                transition={{ type: 'spring', bounce: 0.15, duration: 0.4 }}
              />
            )}
            <span className="relative z-10">{opt.label}</span>
          </button>
        );
      })}
    </div>
  );
}
