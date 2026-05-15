import { PageSkeleton, PageSkeletonHeader, PageSkeletonList } from '@/components/ui/page-skeleton';
import { Skeleton } from '@/components/ui/skeleton';

export default function SettingsLoading() {
  return (
    <PageSkeleton>
      <PageSkeletonHeader />
      <div className="flex gap-1 mb-8 border-b border-edge pb-px">
        {Array.from({ length: 4 }).map((_, i) => (
          <Skeleton key={i} className="h-9 w-24 rounded-t-lg" />
        ))}
      </div>
      <PageSkeletonList rows={3} />
    </PageSkeleton>
  );
}
