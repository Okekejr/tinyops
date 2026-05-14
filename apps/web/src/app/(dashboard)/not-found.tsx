import { AlertCircle } from 'lucide-react';
import Link from 'next/link';
import { Button } from '@/components/ui/button';

export default function NotFound() {
  return (
    <div className="flex flex-col items-center justify-center min-h-[400px] gap-4">
      <div className="flex h-12 w-12 items-center justify-center rounded-xl bg-surface-tertiary">
        <AlertCircle className="h-6 w-6 text-content-tertiary" />
      </div>
      <h2 className="text-base font-semibold text-content-primary">
        Page not found
      </h2>
      <p className="text-sm text-content-secondary">
        This page does not exist or you do not have access.
      </p>
      <Link href="/dashboard">
        <Button variant="secondary" size="sm">Back to Dashboard</Button>
      </Link>
    </div>
  );
}
