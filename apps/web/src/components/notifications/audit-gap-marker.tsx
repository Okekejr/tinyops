'use client';

import { formatDuration } from '@/lib/format-duration';

interface AuditGapMarkerProps {
  gapStart: string;
  gapEnd: string;
  possibleReason?: string;
}

export function AuditGapMarker({ gapStart, gapEnd, possibleReason }: AuditGapMarkerProps) {
  const gapMs = new Date(gapEnd).getTime() - new Date(gapStart).getTime();

  return (
    <div className="relative py-3" role="separator" aria-label={`No activity recorded for ${formatDuration(gapMs)}`}>
      <div className="absolute left-[19px] top-0 bottom-0 border-l border-dashed border-content-tertiary/30" />
      <div className="flex items-center gap-3 pl-3">
        <div className="w-2 h-2 rounded-full bg-content-tertiary/40 ring-2 ring-surface-primary z-10" />
        <div className="flex items-center gap-2 px-3 py-1.5 rounded-lg bg-surface-tertiary/50">
          <span className="text-2xs text-content-tertiary">
            No activity recorded ({formatDuration(gapMs)})
          </span>
          {possibleReason && (
            <span className="text-2xs text-content-tertiary/60">&mdash; {possibleReason}</span>
          )}
        </div>
      </div>
    </div>
  );
}
