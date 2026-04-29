import { Skeleton } from '@/components/ui/skeleton';
import { TimeoutSkeleton } from '@/components/ui/timeout-skeleton';

export default function SettingsLoading() {
  return (
    <TimeoutSkeleton>
      <div>
        <Skeleton className="h-7 w-32 mb-8" />
        <div className="flex gap-1 mb-8 border-b border-edge pb-px">
          {Array.from({ length: 4 }).map((_, i) => (
            <Skeleton key={i} className="h-9 w-24 rounded-t-lg" />
          ))}
        </div>
        <div className="space-y-6 max-w-lg">
          {Array.from({ length: 3 }).map((_, i) => (
            <div key={i} className="space-y-2">
              <Skeleton className="h-4 w-24" />
              <Skeleton className="h-10 w-full rounded-lg" />
            </div>
          ))}
          <Skeleton className="h-9 w-24 rounded-lg" />
        </div>
      </div>
    </TimeoutSkeleton>
  );
}
