import { PageSkeleton } from '@/components/ui/page-skeleton';

export default function RulesLoading() {
  return (
    <PageSkeleton>
      <PageSkeleton.Header />
      <PageSkeleton.List rows={6} />
    </PageSkeleton>
  );
}
