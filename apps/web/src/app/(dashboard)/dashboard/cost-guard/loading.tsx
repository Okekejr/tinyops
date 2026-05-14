import { PageSkeleton } from '@/components/ui/page-skeleton';

export default function CostGuardLoading() {
  return (
    <PageSkeleton>
      <PageSkeleton.Header />
      <PageSkeleton.MetricGrid cols={3} />
      <PageSkeleton.Chart />
    </PageSkeleton>
  );
}
