import { Suspense } from 'react';
import { Spinner } from '@/components/ui/spinner';
import { ConfirmDeletionContent } from './content';

export default function ConfirmDeletionPage() {
  return (
    <Suspense
      fallback={
        <div className="min-h-screen bg-surface-primary flex items-center justify-center">
          <Spinner />
        </div>
      }
    >
      <ConfirmDeletionContent />
    </Suspense>
  );
}
