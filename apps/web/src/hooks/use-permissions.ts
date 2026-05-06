import { useSession } from 'next-auth/react';
import { ROLE_PERMISSIONS, type OrgRole } from '@tinyops/shared';

export function usePermissions() {
  const { data: session } = useSession();
  const role = ((session as { user?: { orgRole?: string } })?.user?.orgRole ?? 'member') as OrgRole;
  const perms = ROLE_PERMISSIONS[role] ?? ROLE_PERMISSIONS.member;
  const userId = (session as { user?: { id?: string } })?.user?.id;

  return {
    role,
    ...perms,
    canEditRule: (createdBy?: string | null, mode?: string | null) => {
      if (perms.canEditAllRules) return true;
      if (!perms.canEditOwnRules) return false;
      if (!mode) return false;
      if (mode === 'live') return false;
      return !!createdBy && createdBy === userId;
    },
    canToggleRule: (createdBy?: string | null, mode?: string | null) => {
      if (perms.canToggleRules) return true;
      if (!perms.canEditOwnRules) return false;
      if (!mode) return false;
      if (mode === 'live') return false;
      return !!createdBy && createdBy === userId && mode !== 'disabled';
    },
    canDeleteRule: () => perms.canDeleteRules,
  };
}
