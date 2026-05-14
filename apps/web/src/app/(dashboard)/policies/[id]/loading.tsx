import { PageSkeleton, PageSkeletonHeader } from '@/components/ui/page-skeleton';
import { Skeleton } from '@/components/ui/skeleton';

export default function PolicyDetailLoading() {
  return (
    <PageSkeleton>
      <PageSkeletonHeader />
      <Skeleton className="h-4 w-3/4 mb-8" />
      <div className="space-y-4">
        <Skeleton className="h-32 w-full rounded-xl" />
        <Skeleton className="h-24 w-full rounded-xl" />
        <Skeleton className="h-48 w-full rounded-xl" />
      </div>
    </PageSkeleton>
  );
}
