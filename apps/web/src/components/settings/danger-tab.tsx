'use client';

import { useState, useEffect, useCallback } from 'react';
import { useSession } from 'next-auth/react';
import { Download, Crown, AlertTriangle, Trash2 } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { InlineError } from '@/components/ui/inline-error';
import { toast } from 'sonner';
import { apiClient } from '@/lib/api-client';
import { cn } from '@/lib/utils';
import type { TeamMember } from '@tinyops/shared';

export function DangerTab() {
  const { data: session } = useSession();
  const currentUserRole = (session as { user?: { orgRole?: string } })?.user?.orgRole ?? 'member';
  const isOwner = currentUserRole === 'owner';

  const [orgName, setOrgName] = useState('');
  const [orgLoading, setOrgLoading] = useState(true);
  const [confirmDeleteOrg, setConfirmDeleteOrg] = useState('');
  const [confirmDeleteAccount, setConfirmDeleteAccount] = useState('');
  const [admins, setAdmins] = useState<TeamMember[]>([]);
  const [adminsError, setAdminsError] = useState(false);
  const [adminsRetrying, setAdminsRetrying] = useState(false);
  const [transferTarget, setTransferTarget] = useState('');

  useEffect(() => {
    setOrgLoading(true);
    apiClient.getOrgProfile().then((org) => {
      setOrgName(org?.name ?? '');
    }).catch(() => {
      toast.error('Could not load organization details. Danger zone actions are disabled.');
    }).finally(() => setOrgLoading(false));
    if (isOwner) {
      apiClient.getTeamMembers().then((members) => {
        setAdmins((members as TeamMember[]).filter((m) => m.role === 'admin'));
        setAdminsError(false);
      }).catch(() => setAdminsError(true));
    }
  }, [isOwner]);

  const handleExport = () => {
    toast('Data export is coming soon. Your request has been noted.');
  };

  const handleTransfer = () => {
    if (!transferTarget) return;
    toast('Ownership transfer is coming soon. Your request has been noted.');
  };

  const handleDeleteOrg = () => {
    toast('Organization deletion is coming soon. Your request has been noted.');
  };

  const handleDeleteAccount = () => {
    toast('Account deletion is coming soon. Your request has been noted.');
  };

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
            <Button variant="secondary" size="sm" onClick={handleExport}>
              <Download className="h-3.5 w-3.5" />
              Export Data
            </Button>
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
              <h4 className="text-sm font-semibold text-content-primary mb-1">Transfer Ownership</h4>
              <p className="text-xs text-content-tertiary mb-4">
                Transfer this organization to another admin. You will become an admin after the transfer.
              </p>
              <InlineError
                visible={adminsError}
                compact
                message="Couldn't load team members for transfer"
                retrying={adminsRetrying}
                onRetry={() => {
                  setAdminsRetrying(true);
                  apiClient.getTeamMembers().then((members) => {
                    setAdmins((members as TeamMember[]).filter((m) => m.role === 'admin'));
                    setAdminsError(false);
                  }).catch(() => setAdminsError(true))
                    .finally(() => setAdminsRetrying(false));
                }}
              />
              {admins.length > 0 ? (
                <div className="space-y-3">
                  <select
                    value={transferTarget}
                    onChange={(e) => setTransferTarget(e.target.value)}
                    className="w-full h-9 px-3 rounded-lg bg-surface-primary border border-edge text-sm text-content-primary focus:outline-none focus:ring-2 focus:ring-danger/30"
                  >
                    <option value="">Select an admin...</option>
                    {admins.map((a) => (
                      <option key={a.id} value={a.id}>{a.name ?? a.email}</option>
                    ))}
                  </select>
                  <Button variant="danger" size="sm" onClick={handleTransfer} disabled={!transferTarget}>
                    Transfer Ownership
                  </Button>
                </div>
              ) : (
                <p className="text-xs text-content-tertiary">No other admins available. Promote a member to admin first.</p>
              )}
            </div>
          </div>
        </div>
      )}

      {/* Delete Organization */}
      <div className="rounded-xl border border-danger/20 bg-danger/[0.02] p-5">
        <div className="flex items-start gap-3">
          <Trash2 className="h-5 w-5 text-danger shrink-0 mt-0.5" />
          <div className="flex-1">
            <h4 className="text-sm font-semibold text-content-primary mb-1">Delete Organization</h4>
            <p className="text-xs text-content-tertiary mb-3">This will permanently delete:</p>
            <ul className="text-xs text-content-tertiary space-y-1 mb-3 list-disc pl-4">
              <li>All rules and execution history</li>
              <li>All integrations and configurations</li>
              <li>All team member access</li>
              <li>Your Stripe subscription will be cancelled automatically</li>
            </ul>
            <p className="text-xs text-content-secondary mb-4">Your personal account will NOT be deleted.</p>
            <div className="space-y-3">
              <div className="space-y-1.5">
                <label className="text-2xs text-content-tertiary">
                  Type <span className="font-mono font-medium text-content-secondary">{orgName || 'your org name'}</span> to confirm
                </label>
                <input
                  type="text"
                  value={confirmDeleteOrg}
                  onChange={(e) => setConfirmDeleteOrg(e.target.value)}
                  placeholder={orgName}
                  className="w-full h-9 px-3 rounded-lg bg-surface-primary border border-danger/30 text-sm text-content-primary placeholder:text-content-tertiary focus:outline-none focus:ring-2 focus:ring-danger/30 transition-all"
                />
              </div>
              <Button
                variant="danger"
                size="sm"
                onClick={handleDeleteOrg}
                disabled={orgLoading || !orgName || confirmDeleteOrg !== orgName}
              >
                Delete Organization
              </Button>
            </div>
          </div>
        </div>
      </div>

      {/* Delete Account */}
      <div className="rounded-xl border border-danger/20 bg-danger/[0.02] p-5">
        <div className="flex items-start gap-3">
          <AlertTriangle className="h-5 w-5 text-danger shrink-0 mt-0.5" />
          <div className="flex-1">
            <h4 className="text-sm font-semibold text-content-primary mb-1">Delete Account</h4>
            <p className="text-xs text-content-tertiary mb-3">
              Permanently delete your personal account and all associated data. This cannot be undone.
            </p>

            {isOwner && (
              <div className="rounded-lg border border-warning/30 bg-warning/5 p-3 mb-4">
                <p className="text-xs text-warning font-medium">You must transfer ownership before deleting your account.</p>
                <a href="#" onClick={(e) => { e.preventDefault(); window.scrollTo({ top: 0, behavior: 'smooth' }); }} className="text-2xs text-warning hover:underline mt-1 inline-block">
                  Transfer Ownership above
                </a>
              </div>
            )}

            {!isOwner && (
              <div className="space-y-3">
                <div className="space-y-1.5">
                  <label className="text-2xs text-content-tertiary">
                    Type <span className="font-mono font-medium text-content-secondary">delete my account</span> to confirm
                  </label>
                  <input
                    type="text"
                    value={confirmDeleteAccount}
                    onChange={(e) => setConfirmDeleteAccount(e.target.value)}
                    placeholder="delete my account"
                    className="w-full h-9 px-3 rounded-lg bg-surface-primary border border-danger/30 text-sm text-content-primary placeholder:text-content-tertiary focus:outline-none focus:ring-2 focus:ring-danger/30 transition-all"
                  />
                </div>
                <Button
                  variant="danger"
                  size="sm"
                  onClick={handleDeleteAccount}
                  disabled={confirmDeleteAccount !== 'delete my account'}
                >
                  Delete Account
                </Button>
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
