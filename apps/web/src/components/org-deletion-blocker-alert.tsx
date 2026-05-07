'use client';

import { AlertTriangle } from 'lucide-react';
import Link from 'next/link';
import { useOrgDeletionBlocker } from '@/contexts/org-deletion-context';

export function OrgDeletionBlockerAlert() {
  const { visible, message } = useOrgDeletionBlocker();

  if (!visible) return null;

  return (
    <div
      className="border-b border-destructive/20 bg-destructive/[0.04] px-4 py-3"
      role="alert"
    >
      <div className="flex items-center gap-3">
        <AlertTriangle className="h-4 w-4 text-destructive shrink-0" />
        <p className="text-sm text-content-primary flex-1">{message}</p>
        <Link
          href="/settings?tab=danger"
          className="text-sm font-medium text-destructive hover:underline shrink-0"
        >
          Cancel deletion
        </Link>
      </div>
    </div>
  );
}
