import { Injectable } from '@nestjs/common';
import { getDb, organizations, users, orgMembers } from '@tinyops/db';
import { eq } from 'drizzle-orm';
import type { PlanType } from '@tinyops/shared';

export interface OrgWithOwner {
  id: string;
  name: string;
  slug: string;
  plan: PlanType;
  owner: { id: string; email: string; name: string | null };
}

@Injectable()
export class OrganizationsService {
  async findById(id: string) {
    const db = getDb();
    const [org] = await db.select().from(organizations).where(eq(organizations.id, id)).limit(1);
    return org ?? null;
  }

  async findWithOwner(orgId: string): Promise<OrgWithOwner | null> {
    const db = getDb();
    const [org] = await db.select().from(organizations).where(eq(organizations.id, orgId)).limit(1);
    if (!org) return null;

    const [owner] = await db.select().from(users).where(eq(users.id, org.ownerId)).limit(1);
    if (!owner) return null;

    return {
      id: org.id,
      name: org.name,
      slug: org.slug,
      plan: org.plan as PlanType,
      owner: { id: owner.id, email: owner.email, name: owner.name },
    };
  }

  async getMemberCount(orgId: string): Promise<number> {
    const db = getDb();
    const members = await db.select().from(orgMembers).where(eq(orgMembers.orgId, orgId));
    return members.length;
  }
}
