'use client';

import { Info } from 'lucide-react';
import { Tooltip } from './tooltip';

interface InfoTooltipProps {
  text: string;
  side?: 'top' | 'bottom' | 'left' | 'right';
}

export function InfoTooltip({ text, side = 'top' }: InfoTooltipProps) {
  return (
    <Tooltip content={text} side={side}>
      <Info className="inline h-3.5 w-3.5 text-content-tertiary" aria-hidden="true" />
    </Tooltip>
  );
}
