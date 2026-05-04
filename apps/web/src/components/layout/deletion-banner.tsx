'use client';

import { useState, useEffect } from 'react';
import { AlertTriangle, X } from 'lucide-react';
import Link from 'next/link';
import { useSession } from 'next-auth/react';
import { useApiCall } from '@/hooks/use-api-call';
import { apiClient } from '@/lib/api-client';

export function DeletionBanner() {
  const { data: session } = useSession();
  const isOwner = (session as { user?: { orgRole?: string } })?.user?.orgRole === 'owner';
  const { data: status } = useApiCall(() => apiClient.getOrgDeletionStatus());
  const [dismissed, setDismissed] = useState(false);

  useEffect(() => {
    if (!isOwner && typeof window !== 'undefined') {
      setDismissed(sessionStorage.getItem('deletion-banner-dismissed') === 'true');
    }
  }, [isOwner]);

  if (!status?.isPendingDeletion || dismissed) return null;

  const deletesAt = status.deletesAt
    ? new Date(status.deletesAt).toLocaleDateString('en-US', { month: 'long', day: 'numeric', year: 'numeric' })
    : null;

  const handleDismiss = () => {
    setDismissed(true);
    sessionStorage.setItem('deletion-banner-dismissed', 'true');
  };

  return (
    <div className="sticky top-0 z-10 flex items-center gap-2 px-4 py-2 bg-warning/10 border-b border-warning/20 text-warning text-xs">
      <AlertTriangle className="h-3.5 w-3.5 shrink-0" />
      <p className="flex-1">
        This organization is scheduled for deletion{deletesAt ? ` on ${deletesAt}` : ''}.{' '}
        {isOwner ? (
          <Link href="/settings?tab=danger" className="font-medium underline underline-offset-2">
            Cancel Deletion
          </Link>
        ) : (
          'Contact the organization owner for details.'
        )}
      </p>
      {!isOwner && (
        <button onClick={handleDismiss} className="p-0.5 hover:bg-warning/10 rounded" aria-label="Dismiss">
          <X className="h-3.5 w-3.5" />
        </button>
      )}
    </div>
  );
}
