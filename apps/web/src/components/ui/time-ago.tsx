'use client';

import { useEffect, useState } from 'react';
import { formatRelative, formatFull, formatWithTime, formatTooltip } from '@/lib/format-time';
import { Tooltip } from '@/components/ui/tooltip';

interface TimeAgoProps {
  date: string | Date;
  mode?: 'relative' | 'absolute' | 'absolute-with-time';
  className?: string;
}

export function TimeAgo({ date, mode = 'relative', className }: TimeAgoProps) {
  const [, setTick] = useState(0);

  useEffect(() => {
    if (mode !== 'relative') return;
    const id = setInterval(() => setTick((t) => t + 1), 60_000);
    return () => clearInterval(id);
  }, [mode]);

  const display =
    mode === 'relative'
      ? formatRelative(date)
      : mode === 'absolute-with-time'
        ? formatWithTime(date)
        : formatFull(date);

  const d = new Date(date);
  const isoString = isNaN(d.getTime()) ? undefined : d.toISOString();

  return (
    <Tooltip content={formatTooltip(date)}>
      <time dateTime={isoString} className={className}>
        {display}
      </time>
    </Tooltip>
  );
}
