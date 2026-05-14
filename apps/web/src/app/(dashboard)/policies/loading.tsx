import { PageSkeleton } from '@/components/ui/page-skeleton';

export default function PoliciesLoading() {
  return (
    <PageSkeleton>
      <PageSkeleton.Header />
      <PageSkeleton.List rows={5} />
    </PageSkeleton>
  );
}
