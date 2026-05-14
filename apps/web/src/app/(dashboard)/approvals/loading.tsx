import { PageSkeleton } from '@/components/ui/page-skeleton';

export default function ApprovalsLoading() {
  return (
    <PageSkeleton>
      <PageSkeleton.Header />
      <PageSkeleton.Cards cols={1} rows={4} />
    </PageSkeleton>
  );
}
