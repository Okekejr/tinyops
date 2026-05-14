import { PageSkeleton, PageSkeletonHeader, PageSkeletonMetricGrid, PageSkeletonChart, PageSkeletonList } from '@/components/ui/page-skeleton';

export default function DashboardLoading() {
  return (
    <PageSkeleton>
      <PageSkeletonHeader />
      <PageSkeletonMetricGrid cols={4} />
      <PageSkeletonChart />
      <PageSkeletonList rows={5} />
    </PageSkeleton>
  );
}
