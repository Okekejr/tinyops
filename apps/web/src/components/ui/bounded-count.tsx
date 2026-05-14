import { cn } from '@/lib/utils';
import { Tooltip } from '@/components/ui/tooltip';

interface BoundedCountProps {
  count: number;
  limit: number;
  noun?: string;
  className?: string;
}

export function BoundedCount({ count, limit, noun, className }: BoundedCountProps) {
  const isOverflow = count >= limit;
  const label = noun
    ? `More than ${limit.toLocaleString()} ${noun}`
    : `More than ${limit.toLocaleString()}`;

  return (
    <span className={cn('tabular-nums', className)} aria-label={isOverflow ? label : undefined}>
      {count.toLocaleString()}
      {isOverflow && (
        <Tooltip content={label} side="top">
          <span className="text-content-secondary ml-0.5 cursor-default" aria-hidden="true">+</span>
        </Tooltip>
      )}
    </span>
  );
}
