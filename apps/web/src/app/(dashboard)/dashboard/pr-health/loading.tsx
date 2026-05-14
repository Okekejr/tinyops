import { PageSkeleton } from '@/components/ui/page-skeleton';

export default function PrHealthLoading() {
  return (
    <PageSkeleton>
      <PageSkeleton.Header />
      <PageSkeleton.MetricGrid cols={4} />
      <PageSkeleton.List rows={4} />
    </PageSkeleton>
  );
}
