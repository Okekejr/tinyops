import { Skeleton } from '@/components/ui/skeleton';
import { TimeoutSkeleton } from '@/components/ui/timeout-skeleton';

export default function AuditLogLoading() {
  return (
    <TimeoutSkeleton>
      <div>
        <div className="flex items-center justify-between mb-8">
          <Skeleton className="h-7 w-32" />
        </div>
        <div className="flex gap-2 mb-6">
          {Array.from({ length: 4 }).map((_, i) => (
            <Skeleton key={i} className="h-7 w-20 rounded-full" />
          ))}
        </div>
        <div className="space-y-2">
          {Array.from({ length: 6 }).map((_, i) => (
            <div key={i} className="flex items-center gap-4 p-4 rounded-lg">
              <Skeleton className="h-7 w-7 rounded-full" />
              <div className="flex-1 space-y-1.5">
                <Skeleton className="h-4 w-64" />
                <Skeleton className="h-3 w-32" />
              </div>
              <Skeleton className="h-4 w-20" />
            </div>
          ))}
        </div>
      </div>
    </TimeoutSkeleton>
  );
}
