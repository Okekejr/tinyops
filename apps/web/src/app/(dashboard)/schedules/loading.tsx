import { Skeleton } from '@/components/ui/skeleton';
import { TimeoutSkeleton } from '@/components/ui/timeout-skeleton';

export default function SchedulesLoading() {
  return (
    <TimeoutSkeleton>
      <div>
        <Skeleton className="h-7 w-32 mb-8" />
        <div className="space-y-8">
          <div>
            <Skeleton className="h-5 w-36 mb-4" />
            <Skeleton className="h-48 w-full rounded-xl" />
          </div>
          <div>
            <div className="flex items-center justify-between mb-4">
              <Skeleton className="h-5 w-36" />
              <Skeleton className="h-9 w-32 rounded-lg" />
            </div>
            <div className="space-y-2">
              {Array.from({ length: 3 }).map((_, i) => (
                <Skeleton key={i} className="h-16 w-full rounded-xl" />
              ))}
            </div>
          </div>
        </div>
      </div>
    </TimeoutSkeleton>
  );
}
