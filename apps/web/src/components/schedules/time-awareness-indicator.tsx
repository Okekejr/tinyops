'use client';

import { usePoll } from '@/hooks/use-poll';
import { apiClient } from '@/lib/api-client';
import { cn } from '@/lib/utils';

export function TimeAwarenessIndicator() {
  const { data: freezeData } = usePoll(() => apiClient.getFreezeStatus(), 60_000);
  const { data: bhData } = usePoll(() => apiClient.getBusinessHoursStatus(), 60_000);

  if (!freezeData && !bhData) return null;

  if (freezeData?.frozen && freezeData.activeWindow) {
    const ms = new Date(freezeData.activeWindow.endsAt).getTime() - Date.now();
    const hours = Math.floor(ms / 3_600_000);
    const mins = Math.floor((ms % 3_600_000) / 60_000);
    const remaining = hours > 0 ? `${hours}h ${mins}m` : `${mins}m`;

    return (
      <div
        className="inline-flex items-center gap-1.5 rounded-full bg-danger/10 px-2.5 py-1 text-xs text-danger"
        title={`${freezeData.activeWindow.name} — ends in ${remaining}`}
      >
        <span className={cn('h-1.5 w-1.5 rounded-full bg-danger', 'motion-safe:animate-pulse')} />
        FROZEN {remaining}
      </div>
    );
  }

  if (bhData) {
    return (
      <div
        className={cn(
          'inline-flex items-center gap-1.5 rounded-full px-2.5 py-1 text-xs',
          bhData.isBusinessHours
            ? 'bg-success/10 text-success'
            : 'bg-warning/10 text-warning',
        )}
        title={bhData.isBusinessHours ? 'Within business hours' : 'Outside business hours'}
      >
        <span
          className={cn(
            'h-1.5 w-1.5 rounded-full',
            bhData.isBusinessHours ? 'bg-success' : 'bg-warning',
          )}
        />
        {bhData.isBusinessHours ? 'Business hours' : 'Off hours'}
      </div>
    );
  }

  return null;
}
