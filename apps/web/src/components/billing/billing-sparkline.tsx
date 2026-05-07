'use client';

import { Tooltip } from '@/components/ui/tooltip';

interface Props {
  data: number[];
}

const DAY_LABELS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];

export function BillingSparkline({ data }: Props) {
  if (data.length === 0 || data.every(d => d === 0)) {
    return (
      <p className="text-2xs text-content-tertiary mt-2">
        Activity will appear as billing events occur.
      </p>
    );
  }

  const max = Math.max(...data, 1);
  const width = 56;
  const height = 16;
  const barWidth = 6;
  const gap = 2;

  const tooltipLines = data.map((count, i) => {
    const date = new Date(Date.now() - (6 - i) * 24 * 60 * 60 * 1000);
    return `${DAY_LABELS[date.getDay()]}: ${count}`;
  }).join(', ');

  return (
    <Tooltip content={`Events (7d): ${tooltipLines}`} side="bottom">
      <svg
        width={width}
        height={height}
        viewBox={`0 0 ${width} ${height}`}
        className="inline-block mt-2"
        role="img"
        aria-label={`Billing events last 7 days: ${tooltipLines}`}
      >
        {data.map((count, i) => {
          const barHeight = Math.max((count / max) * height, count > 0 ? 2 : 0);
          return (
            <rect
              key={`day-${i}`}
              x={i * (barWidth + gap)}
              y={height - barHeight}
              width={barWidth}
              height={barHeight}
              rx={1}
              className="fill-success/60"
            />
          );
        })}
      </svg>
    </Tooltip>
  );
}
