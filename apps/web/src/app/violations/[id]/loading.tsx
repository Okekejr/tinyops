import { Skeleton } from '@/components/ui/skeleton';
import { TimeoutSkeleton } from '@/components/ui/timeout-skeleton';

export default function ViolationLoading() {
  return (
    <TimeoutSkeleton>
      <div className="max-w-3xl mx-auto py-12 px-6">
        <div className="flex items-center gap-3 mb-6">
          <Skeleton className="h-8 w-8 rounded-full" />
          <Skeleton className="h-7 w-56" />
          <Skeleton className="h-6 w-16 rounded-full ml-auto" />
        </div>
        <Skeleton className="h-4 w-3/4 mb-8" />
        <div className="space-y-4">
          {Array.from({ length: 4 }).map((_, i) => (
            <Skeleton key={i} className="h-16 w-full rounded-xl" />
          ))}
        </div>
      </div>
    </TimeoutSkeleton>
  );
}
