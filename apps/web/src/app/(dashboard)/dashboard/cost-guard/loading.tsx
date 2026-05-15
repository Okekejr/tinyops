import { PageSkeleton, PageSkeletonHeader, PageSkeletonMetricGrid, PageSkeletonChart } from '@/components/ui/page-skeleton';

export default function CostGuardLoading() {
  return (
    <PageSkeleton>
      <PageSkeletonHeader />
      <PageSkeletonMetricGrid cols={3} />
      <PageSkeletonChart />
    </PageSkeleton>
  );
}
