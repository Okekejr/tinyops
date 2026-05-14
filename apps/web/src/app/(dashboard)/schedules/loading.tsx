import { PageSkeleton } from '@/components/ui/page-skeleton';

export default function SchedulesLoading() {
  return (
    <PageSkeleton>
      <PageSkeleton.Header />
      <PageSkeleton.Cards cols={3} rows={1} />
    </PageSkeleton>
  );
}
