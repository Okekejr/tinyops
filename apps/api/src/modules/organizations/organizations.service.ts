import { Injectable, HttpStatus } from '@nestjs/common';
import { AppException } from '../../common/app-exception';
import { getDb, organizations, users, orgMembers } from '@tinyops/db';
import { eq, and, ne, sql } from 'drizzle-orm';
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

  async updateOrg(orgId: string, data: { name?: string; slug?: string; timezone?: string }) {
    const db = getDb();

    if (data.slug) {
      const available = await this.isSlugAvailable(data.slug, orgId);
      if (!available) {
        throw new AppException({
          code: 'CONFLICT',
          message: 'This slug is already in use',
          status: HttpStatus.CONFLICT,
        });
      }
    }

    const setValues: Record<string, unknown> = { updatedAt: new Date() };
    if (data.name !== undefined) setValues.name = data.name;
    if (data.slug !== undefined) setValues.slug = data.slug;
    if (data.timezone !== undefined) setValues.timezone = data.timezone;

    const [updated] = await db
      .update(organizations)
      .set(setValues)
      .where(eq(organizations.id, orgId))
      .returning();

    return updated;
  }

  async isSlugAvailable(slug: string, excludeOrgId: string): Promise<boolean> {
    const db = getDb();
    const [existing] = await db
      .select({ count: sql<number>`count(*)::int` })
      .from(organizations)
      .where(and(eq(organizations.slug, slug), ne(organizations.id, excludeOrgId)));
    return (existing?.count ?? 0) === 0;
  }

  async updateAvatarUrl(orgId: string, avatarUrl: string | null) {
    const db = getDb();
    await db
      .update(organizations)
      .set({ avatarUrl, updatedAt: new Date() })
      .where(eq(organizations.id, orgId));
  }

  async updateNotificationPreferences(orgId: string, prefs: Record<string, unknown>) {
    const db = getDb();
    await db
      .update(organizations)
      .set({ notificationPreferences: prefs, updatedAt: new Date() })
      .where(eq(organizations.id, orgId));
  }
}
