import { PageSkeleton, PageSkeletonHeader, PageSkeletonCards } from '@/components/ui/page-skeleton';

export default function SchedulesLoading() {
  return (
    <PageSkeleton>
      <PageSkeletonHeader />
      <PageSkeletonCards cols={3} rows={1} />
    </PageSkeleton>
  );
}
