'use client';

import { useSession } from 'next-auth/react';
import { Download, Crown, AlertTriangle, Trash2 } from 'lucide-react';
import { Badge } from '@/components/ui/badge';

export function DangerTab() {
  const { data: session } = useSession();
  const currentUserRole = (session as { user?: { orgRole?: string } })?.user?.orgRole ?? 'member';
  const isOwner = currentUserRole === 'owner';

  return (
    <div className="space-y-8 max-w-lg">
      {/* Export Data — separate from danger zone */}
      <div className="rounded-xl border border-accent/20 bg-accent/[0.02] p-5">
        <div className="flex items-start gap-3">
          <Download className="h-5 w-5 text-accent shrink-0 mt-0.5" />
          <div className="flex-1">
            <h3 className="text-sm font-semibold text-content-primary mb-1">Export Your Data</h3>
            <p className="text-xs text-content-tertiary mb-4">
              Download a copy of your data before making any changes. Includes rules, execution logs, team members, and all settings.
            </p>
            <Badge variant="default" size="sm">Coming soon</Badge>
            <p className="text-2xs text-content-tertiary mt-3">
              Need your data sooner? Contact{' '}
              <a href="mailto:hello@tinyops.cc" className="text-accent hover:underline">hello@tinyops.cc</a>
              {' '}and we will export it for you.
            </p>
          </div>
        </div>
      </div>

      {/* Danger zone separator */}
      <div className="border-t border-edge pt-2">
        <h3 className="text-sm font-semibold text-danger">Danger Zone</h3>
      </div>

      {/* Transfer Ownership — owner only */}
      {isOwner && (
        <div className="rounded-xl border border-danger/20 bg-danger/[0.02] p-5">
          <div className="flex items-start gap-3">
            <Crown className="h-5 w-5 text-danger shrink-0 mt-0.5" />
            <div className="flex-1">
              <div className="flex items-center gap-2 mb-1">
                <h4 className="text-sm font-semibold text-content-primary">Transfer Ownership</h4>
                <Badge variant="default" size="sm">Coming soon</Badge>
              </div>
              <p className="text-xs text-content-tertiary mb-3">
                Transfer this organization to another admin. You will become an admin after the transfer.
              </p>
              <p className="text-2xs text-content-tertiary">
                Need to transfer now? Contact{' '}
                <a href="mailto:hello@tinyops.cc" className="text-accent hover:underline">hello@tinyops.cc</a>
              </p>
            </div>
          </div>
        </div>
      )}

      {/* Delete Organization */}
      <div className="rounded-xl border border-danger/20 bg-danger/[0.02] p-5">
        <div className="flex items-start gap-3">
          <Trash2 className="h-5 w-5 text-danger shrink-0 mt-0.5" />
          <div className="flex-1">
            <div className="flex items-center gap-2 mb-1">
              <h4 className="text-sm font-semibold text-content-primary">Delete Organization</h4>
              <Badge variant="default" size="sm">Coming soon</Badge>
            </div>
            <p className="text-xs text-content-tertiary mb-3">This will permanently delete:</p>
            <ul className="text-xs text-content-tertiary space-y-1 mb-3 list-disc pl-4">
              <li>All rules and execution history</li>
              <li>All integrations and configurations</li>
              <li>All team member access</li>
              <li>Your Stripe subscription will be cancelled automatically</li>
            </ul>
            <p className="text-xs text-content-secondary mb-3">Your personal account will NOT be deleted.</p>
            <p className="text-2xs text-content-tertiary">
              Need to delete your organization now? Contact{' '}
              <a href="mailto:hello@tinyops.cc" className="text-accent hover:underline">hello@tinyops.cc</a>
            </p>
          </div>
        </div>
      </div>

      {/* Delete Account */}
      <div className="rounded-xl border border-danger/20 bg-danger/[0.02] p-5">
        <div className="flex items-start gap-3">
          <AlertTriangle className="h-5 w-5 text-danger shrink-0 mt-0.5" />
          <div className="flex-1">
            <div className="flex items-center gap-2 mb-1">
              <h4 className="text-sm font-semibold text-content-primary">Delete Account</h4>
              <Badge variant="default" size="sm">Coming soon</Badge>
            </div>
            <p className="text-xs text-content-tertiary mb-3">
              Permanently delete your personal account and all associated data. This cannot be undone.
            </p>
            {isOwner && (
              <div className="rounded-lg border border-warning/30 bg-warning/5 p-3 mb-3">
                <p className="text-xs text-warning font-medium">You must transfer ownership before deleting your account.</p>
                <p className="text-2xs text-warning/80 mt-1">
                  Contact{' '}
                  <a href="mailto:hello@tinyops.cc" className="underline">hello@tinyops.cc</a>
                  {' '}for assistance with ownership transfer or account deletion.
                </p>
              </div>
            )}
            <p className="text-2xs text-content-tertiary">
              Need to delete your account now? Contact{' '}
              <a href="mailto:hello@tinyops.cc" className="text-accent hover:underline">hello@tinyops.cc</a>
            </p>
          </div>
        </div>
      </div>
    </div>
  );
}
