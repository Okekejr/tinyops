import { PageSkeleton, PageSkeletonHeader, PageSkeletonMetricGrid, PageSkeletonChart } from '@/components/ui/page-skeleton';

export default function AnalyticsLoading() {
  return (
    <PageSkeleton>
      <PageSkeletonHeader />
      <PageSkeletonMetricGrid cols={4} />
      <PageSkeletonChart />
    </PageSkeleton>
  );
}
