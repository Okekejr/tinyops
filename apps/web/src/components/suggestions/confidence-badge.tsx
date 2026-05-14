'use client';

import { SUGGESTION_LIMITS } from '@tinyops/shared';
import { Tooltip } from '@/components/ui/tooltip';
import { cn } from '@/lib/utils';

interface ConfidenceBadgeProps {
  confidence: number;
  confidenceReason?: string | null;
}

function getTier(confidence: number) {
  const { CONFIDENCE_TIERS } = SUGGESTION_LIMITS;
  if (confidence >= CONFIDENCE_TIERS.HIGH.min) return { label: CONFIDENCE_TIERS.HIGH.label, tint: 'bg-accent/10 text-accent' };
  if (confidence >= CONFIDENCE_TIERS.MEDIUM.min) return { label: CONFIDENCE_TIERS.MEDIUM.label, tint: 'bg-warning/10 text-warning' };
  return { label: CONFIDENCE_TIERS.LOW.label, tint: 'bg-content-tertiary/10 text-content-tertiary' };
}

export function ConfidenceBadge({ confidence, confidenceReason }: ConfidenceBadgeProps) {
  const tier = getTier(confidence);

  const badge = (
    <span
      className={cn('inline-flex items-center rounded-md px-1.5 py-0.5 text-2xs font-medium', tier.tint)}
      aria-label={`Confidence: ${tier.label}`}
    >
      {tier.label}
    </span>
  );

  if (confidenceReason) {
    return <Tooltip content={confidenceReason}>{badge}</Tooltip>;
  }

  return badge;
}
