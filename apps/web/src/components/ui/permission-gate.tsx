'use client';

import { type ReactNode } from 'react';
import { usePermissions } from '@/hooks/use-permissions';
import { Tooltip } from '@/components/ui/tooltip';
import { ROLE_PERMISSIONS } from '@tinyops/shared';

type PermissionKey = keyof typeof ROLE_PERMISSIONS['member'];

interface PermissionGateProps {
  permission: PermissionKey;
  children: ReactNode;
  fallback?: ReactNode;
  tooltip?: string;
}

export function PermissionGate({ permission, children, fallback, tooltip }: PermissionGateProps) {
  const perms = usePermissions();

  if (perms[permission]) {
    return <>{children}</>;
  }

  if (fallback) return <>{fallback}</>;

  const requiredRole = permission === 'canManageBilling' ? 'Owner' : 'Admin or Owner';
  const message = tooltip ?? `\u{1F512} Requires ${requiredRole} role`;

  return (
    <Tooltip content={message}>
      <span className="inline-flex cursor-not-allowed opacity-50" aria-disabled="true">
        {children}
      </span>
    </Tooltip>
  );
}
