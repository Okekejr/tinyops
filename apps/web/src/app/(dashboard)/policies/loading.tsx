import { Skeleton } from '@/components/ui/skeleton';
import { TimeoutSkeleton } from '@/components/ui/timeout-skeleton';

export default function PoliciesLoading() {
  return (
    <TimeoutSkeleton>
      <div>
        <div className="flex items-center justify-between mb-8">
          <Skeleton className="h-7 w-32" />
          <Skeleton className="h-9 w-32 rounded-lg" />
        </div>
        <div className="space-y-2">
          {Array.from({ length: 5 }).map((_, i) => (
            <div key={i} className="flex items-center gap-4 p-4 rounded-xl border border-edge">
              <Skeleton className="h-5 w-20 rounded-full" />
              <Skeleton className="h-4 w-44" />
              <Skeleton className="h-4 w-24 ml-auto" />
              <Skeleton className="h-5 w-16 rounded-full" />
            </div>
          ))}
        </div>
      </div>
    </TimeoutSkeleton>
  );
}
