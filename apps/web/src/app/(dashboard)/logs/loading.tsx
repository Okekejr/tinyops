import { PageSkeleton, PageSkeletonHeader, PageSkeletonList } from '@/components/ui/page-skeleton';

export default function LogsLoading() {
  return (
    <PageSkeleton>
      <PageSkeletonHeader />
      <PageSkeletonList rows={8} />
    </PageSkeleton>
  );
}
