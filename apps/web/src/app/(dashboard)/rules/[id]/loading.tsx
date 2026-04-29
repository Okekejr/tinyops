import { Skeleton } from '@/components/ui/skeleton';
import { TimeoutSkeleton } from '@/components/ui/timeout-skeleton';

export default function RuleDetailLoading() {
  return (
    <TimeoutSkeleton>
      <div>
        <div className="flex items-center gap-3 mb-6">
          <Skeleton className="h-7 w-48" />
          <Skeleton className="h-5 w-16 rounded-full" />
          <Skeleton className="h-9 w-24 rounded-lg ml-auto" />
        </div>
        <div className="flex gap-1 mb-6 border-b border-edge pb-px">
          {Array.from({ length: 4 }).map((_, i) => (
            <Skeleton key={i} className="h-9 w-24 rounded-t-lg" />
          ))}
        </div>
        <div className="space-y-4">
          <Skeleton className="h-24 w-full rounded-xl" />
          <Skeleton className="h-48 w-full rounded-xl" />
        </div>
      </div>
    </TimeoutSkeleton>
  );
}
