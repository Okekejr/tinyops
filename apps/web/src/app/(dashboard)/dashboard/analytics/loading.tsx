import { PageSkeleton } from '@/components/ui/page-skeleton';

export default function AnalyticsLoading() {
  return (
    <PageSkeleton>
      <PageSkeleton.Header />
      <PageSkeleton.MetricGrid cols={4} />
      <PageSkeleton.Chart />
    </PageSkeleton>
  );
}
