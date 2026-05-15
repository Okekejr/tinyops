import { PageSkeleton, PageSkeletonHeader } from '@/components/ui/page-skeleton';
import { Skeleton } from '@/components/ui/skeleton';

export default function ViolationLoading() {
  return (
    <PageSkeleton>
      <div className="max-w-3xl mx-auto py-12 px-6">
        <PageSkeletonHeader />
        <Skeleton className="h-4 w-3/4 mb-8" />
        <div className="space-y-4">
          {Array.from({ length: 4 }).map((_, i) => (
            <Skeleton key={i} className="h-16 w-full rounded-xl" />
          ))}
        </div>
      </div>
    </PageSkeleton>
  );
}
