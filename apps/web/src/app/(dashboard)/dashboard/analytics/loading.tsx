import { Skeleton } from '@/components/ui/skeleton';
import { TimeoutSkeleton } from '@/components/ui/timeout-skeleton';

export default function AnalyticsLoading() {
  return (
    <TimeoutSkeleton>
      <div>
        <Skeleton className="h-7 w-32 mb-8" />
        <div className="grid grid-cols-2 md:grid-cols-4 gap-4 mb-8">
          {Array.from({ length: 4 }).map((_, i) => (
            <Skeleton key={i} className="h-24 w-full rounded-xl" />
          ))}
        </div>
        <Skeleton className="h-64 w-full rounded-xl" />
      </div>
    </TimeoutSkeleton>
  );
}
