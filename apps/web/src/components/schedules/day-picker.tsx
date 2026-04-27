'use client';

import { cn } from '@/lib/utils';

const DAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'] as const;
const WEEKDAYS = [1, 2, 3, 4, 5];
const ALL_DAYS = [0, 1, 2, 3, 4, 5, 6];

interface DayPickerProps {
  selected: number[];
  onChange: (days: number[]) => void;
}

export function DayPicker({ selected, onChange }: DayPickerProps) {
  const toggle = (day: number) => {
    onChange(
      selected.includes(day)
        ? selected.filter((d) => d !== day)
        : [...selected, day].sort(),
    );
  };

  const isWeekdays =
    WEEKDAYS.every((d) => selected.includes(d)) &&
    !selected.includes(0) &&
    !selected.includes(6);
  const isAllDays = ALL_DAYS.every((d) => selected.includes(d));

  return (
    <div role="group" aria-label="Days of week" className="space-y-2">
      <div className="flex gap-1.5">
        <button
          type="button"
          onClick={() => onChange(isWeekdays ? [] : WEEKDAYS)}
          className={cn(
            'rounded-md px-2 py-1 text-2xs transition-colors',
            isWeekdays
              ? 'bg-accent/10 text-accent'
              : 'text-content-tertiary hover:text-content-secondary',
          )}
        >
          Weekdays
        </button>
        <button
          type="button"
          onClick={() => onChange(isAllDays ? [] : ALL_DAYS)}
          className={cn(
            'rounded-md px-2 py-1 text-2xs transition-colors',
            isAllDays
              ? 'bg-accent/10 text-accent'
              : 'text-content-tertiary hover:text-content-secondary',
          )}
        >
          Every day
        </button>
      </div>
      <div className="flex gap-1.5">
        {DAYS.map((label, index) => (
          <button
            key={label}
            type="button"
            role="checkbox"
            aria-checked={selected.includes(index)}
            onClick={() => toggle(index)}
            className={cn(
              'rounded-lg px-3 py-1.5 text-xs transition-colors min-w-[40px] text-center',
              selected.includes(index)
                ? 'bg-accent/10 text-accent border border-accent/30'
                : 'bg-surface-tertiary text-content-secondary hover:text-content-primary border border-transparent',
            )}
          >
            {label}
          </button>
        ))}
      </div>
    </div>
  );
}
