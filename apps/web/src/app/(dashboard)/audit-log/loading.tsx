import { PageSkeleton, PageSkeletonHeader, PageSkeletonList } from '@/components/ui/page-skeleton';

export default function AuditLogLoading() {
  return (
    <PageSkeleton>
      <PageSkeletonHeader />
      <PageSkeletonList rows={6} />
    </PageSkeleton>
  );
}
