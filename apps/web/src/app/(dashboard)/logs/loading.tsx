import { PageSkeleton } from '@/components/ui/page-skeleton';

export default function LogsLoading() {
  return (
    <PageSkeleton>
      <PageSkeleton.Header />
      <PageSkeleton.List rows={8} />
    </PageSkeleton>
  );
}
