import { PageSkeleton } from '@/components/ui/page-skeleton';

export default function AuditLogLoading() {
  return (
    <PageSkeleton>
      <PageSkeleton.Header />
      <PageSkeleton.List rows={6} />
    </PageSkeleton>
  );
}
