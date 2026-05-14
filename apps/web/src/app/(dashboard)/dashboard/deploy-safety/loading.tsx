import { PageSkeleton, PageSkeletonHeader, PageSkeletonMetricGrid, PageSkeletonList } from '@/components/ui/page-skeleton';

export default function DeploySafetyLoading() {
  return (
    <PageSkeleton>
      <PageSkeletonHeader />
      <PageSkeletonMetricGrid cols={3} />
      <PageSkeletonList rows={4} />
    </PageSkeleton>
  );
}
