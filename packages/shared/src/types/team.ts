import type { OrgRole } from './user';

export interface TeamMember {
  id: string;
  userId: string;
  orgId: string;
  role: OrgRole;
  name: string;
  email: string;
  avatarUrl?: string;
  createdAt: Date;
}

export interface TeamInvite {
  email: string;
  role: OrgRole;
}
