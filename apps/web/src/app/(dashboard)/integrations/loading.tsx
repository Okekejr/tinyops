import { PageSkeleton, PageSkeletonHeader, PageSkeletonCards } from '@/components/ui/page-skeleton';

export default function IntegrationsLoading() {
  return (
    <PageSkeleton>
      <PageSkeletonHeader />
      <PageSkeletonCards cols={2} rows={2} />
    </PageSkeleton>
  );
}
