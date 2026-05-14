import { PageSkeleton } from '@/components/ui/page-skeleton';

export default function DeploySafetyLoading() {
  return (
    <PageSkeleton>
      <PageSkeleton.Header />
      <PageSkeleton.MetricGrid cols={3} />
      <PageSkeleton.List rows={4} />
    </PageSkeleton>
  );
}
