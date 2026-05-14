import { PageSkeleton, PageSkeletonHeader, PageSkeletonCards } from '@/components/ui/page-skeleton';

export default function ApprovalsLoading() {
  return (
    <PageSkeleton>
      <PageSkeletonHeader />
      <PageSkeletonCards cols={1} rows={4} />
    </PageSkeleton>
  );
}
