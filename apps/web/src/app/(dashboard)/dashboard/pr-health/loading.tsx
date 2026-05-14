import { PageSkeleton, PageSkeletonHeader, PageSkeletonMetricGrid, PageSkeletonList } from '@/components/ui/page-skeleton';

export default function PrHealthLoading() {
  return (
    <PageSkeleton>
      <PageSkeletonHeader />
      <PageSkeletonMetricGrid cols={4} />
      <PageSkeletonList rows={4} />
    </PageSkeleton>
  );
}
