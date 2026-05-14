import { Injectable } from '@nestjs/common';
import { getDb, organizations } from '@tinyops/db';
import { eq } from 'drizzle-orm';
import type { PlanType } from '@tinyops/shared';

@Injectable()
export class OrgPlanService {
  async getPlan(orgId: string): Promise<PlanType> {
    const db = getDb();
    const [org] = await db.select({ plan: organizations.plan }).from(organizations).where(eq(organizations.id, orgId)).limit(1);
    return (org?.plan ?? 'free') as PlanType;
  }
}
