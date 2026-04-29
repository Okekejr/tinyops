import { Skeleton } from '@/components/ui/skeleton';
import { TimeoutSkeleton } from '@/components/ui/timeout-skeleton';

export default function PolicyDetailLoading() {
  return (
    <TimeoutSkeleton>
      <div>
        <div className="flex items-center gap-3 mb-6">
          <Skeleton className="h-7 w-56" />
          <Skeleton className="h-5 w-20 rounded-full" />
          <Skeleton className="h-9 w-24 rounded-lg ml-auto" />
        </div>
        <Skeleton className="h-4 w-3/4 mb-8" />
        <div className="space-y-4">
          <Skeleton className="h-32 w-full rounded-xl" />
          <Skeleton className="h-24 w-full rounded-xl" />
          <Skeleton className="h-48 w-full rounded-xl" />
        </div>
      </div>
    </TimeoutSkeleton>
  );
}
