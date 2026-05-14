import { PageSkeleton, PageSkeletonHeader, PageSkeletonList } from '@/components/ui/page-skeleton';

export default function PoliciesLoading() {
  return (
    <PageSkeleton>
      <PageSkeletonHeader />
      <PageSkeletonList rows={5} />
    </PageSkeleton>
  );
}
