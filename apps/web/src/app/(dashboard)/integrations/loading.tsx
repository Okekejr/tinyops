import { PageSkeleton } from '@/components/ui/page-skeleton';

export default function IntegrationsLoading() {
  return (
    <PageSkeleton>
      <PageSkeleton.Header />
      <PageSkeleton.Cards cols={2} rows={2} />
    </PageSkeleton>
  );
}
