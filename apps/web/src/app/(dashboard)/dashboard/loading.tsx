import { PageSkeleton } from '@/components/ui/page-skeleton';

export default function DashboardLoading() {
  return (
    <PageSkeleton>
      <PageSkeleton.Header />
      <PageSkeleton.MetricGrid cols={4} />
      <PageSkeleton.Chart />
      <PageSkeleton.List rows={5} />
    </PageSkeleton>
  );
}
