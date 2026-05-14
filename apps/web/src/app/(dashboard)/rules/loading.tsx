import { PageSkeleton, PageSkeletonHeader, PageSkeletonList } from '@/components/ui/page-skeleton';

export default function RulesLoading() {
  return (
    <PageSkeleton>
      <PageSkeletonHeader />
      <PageSkeletonList rows={6} />
    </PageSkeleton>
  );
}
