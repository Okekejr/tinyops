import { useSession } from 'next-auth/react';
import { ROLE_PERMISSIONS, type OrgRole } from '@tinyops/shared';

export function usePermissions() {
  const { data: session } = useSession();
  const role = ((session as { user?: { orgRole?: string } })?.user?.orgRole ?? 'member') as OrgRole;
  const perms = ROLE_PERMISSIONS[role] ?? ROLE_PERMISSIONS.member;

  return {
    role,
    ...perms,
    canEditRule: (createdBy?: string | null) => {
      if (perms.canEditAllRules) return true;
      if (!perms.canEditOwnRules) return false;
      const userId = (session as { user?: { id?: string } })?.user?.id;
      return !!createdBy && createdBy === userId;
    },
    canDeleteRule: () => perms.canDeleteRules,
    canToggleRule: () => perms.canToggleRules,
  };
}
