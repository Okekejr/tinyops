'use client';

import { useState } from 'react';
import { ChevronDown, ChevronRight, ExternalLink, Check, Minus } from 'lucide-react';
import { ROLE_PERMISSIONS } from '@tinyops/shared';
import { cn } from '@/lib/utils';

const PERMISSION_LABELS: Record<string, string> = {
  canCreateRules: 'Create rules',
  canEditOwnRules: 'Edit own rules',
  canEditAllRules: 'Edit all rules',
  canDeleteRules: 'Delete rules',
  canToggleRules: 'Toggle rules',
  canSetRulesLive: 'Promote rules to live',
  canManagePacks: 'Manage packs',
  canManageMembers: 'Manage team members',
  canManageOrg: 'Manage organization',
  canApprove: 'Approve requests',
  canViewAuditLog: 'View audit log',
  canExportAuditLog: 'Export audit log',
  canManageBilling: 'Manage billing',
};

const ROLES = ['owner', 'admin', 'member'] as const;
const ROLE_LABELS: Record<string, string> = {
  owner: 'Owner',
  admin: 'Admin',
  member: 'Member',
};

export function PermissionsMatrix() {
  const [expanded, setExpanded] = useState(false);

  const permissions = Object.keys(PERMISSION_LABELS);

  return (
    <div className="border-t border-edge pt-6 mt-6">
      <button
        onClick={() => setExpanded(!expanded)}
        className="flex items-center gap-2 text-sm font-medium text-content-primary hover:text-accent transition-colors w-full text-left"
      >
        {expanded ? <ChevronDown className="h-4 w-4" /> : <ChevronRight className="h-4 w-4" />}
        Role Permissions Reference
      </button>

      {expanded && (
        <div className="mt-4 space-y-3">
          <div className="overflow-x-auto rounded-lg border border-edge">
            <table className="w-full text-xs" role="table">
              <thead>
                <tr className="border-b border-edge bg-surface-secondary/50">
                  <th scope="col" className="text-left px-4 py-2.5 font-medium text-content-secondary">Permission</th>
                  {ROLES.map((role) => (
                    <th key={role} scope="col" className="text-center px-4 py-2.5 font-medium text-content-secondary w-20">
                      {ROLE_LABELS[role]}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {permissions.map((perm, i) => (
                  <tr
                    key={perm}
                    className={cn(
                      'border-b border-edge/50 last:border-0',
                      i % 2 === 1 && 'bg-surface-secondary/20',
                    )}
                  >
                    <td scope="row" className="px-4 py-2 text-content-secondary">{PERMISSION_LABELS[perm]}</td>
                    {ROLES.map((role) => {
                      const hasPermission = ROLE_PERMISSIONS[role][perm as keyof typeof ROLE_PERMISSIONS[typeof role]];
                      return (
                        <td key={role} className="text-center px-4 py-2">
                          {hasPermission ? (
                            <Check className="h-3.5 w-3.5 text-success mx-auto" aria-label="Yes" />
                          ) : (
                            <Minus className="h-3.5 w-3.5 text-content-tertiary/50 mx-auto" aria-label="No" />
                          )}
                        </td>
                      );
                    })}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          <a
            href="https://docs.tinyops.cc/team/roles"
            target="_blank"
            rel="noopener noreferrer"
            className="inline-flex items-center gap-1 text-2xs text-accent hover:underline"
          >
            Learn about roles <ExternalLink className="h-2.5 w-2.5" />
          </a>
        </div>
      )}
    </div>
  );
}
