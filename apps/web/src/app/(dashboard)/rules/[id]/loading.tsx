import { PageSkeleton, PageSkeletonHeader } from '@/components/ui/page-skeleton';
import { Skeleton } from '@/components/ui/skeleton';

export default function RuleDetailLoading() {
  return (
    <PageSkeleton>
      <PageSkeletonHeader />
      <div className="flex gap-1 mb-6 border-b border-edge pb-px">
        {Array.from({ length: 4 }).map((_, i) => (
          <Skeleton key={i} className="h-9 w-24 rounded-t-lg" />
        ))}
      </div>
      <div className="space-y-4">
        <Skeleton className="h-24 w-full rounded-xl" />
        <Skeleton className="h-48 w-full rounded-xl" />
      </div>
    </PageSkeleton>
  );
}
