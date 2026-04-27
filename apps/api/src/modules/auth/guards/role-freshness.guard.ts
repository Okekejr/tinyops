import { Injectable, CanActivate, ExecutionContext } from '@nestjs/common';
import { getDb, orgMembers } from '@tinyops/db';
import { and, eq } from 'drizzle-orm';
import type { AuthenticatedRequest } from './jwt.guard';

@Injectable()
export class RoleFreshnessGuard implements CanActivate {
  async canActivate(context: ExecutionContext): Promise<boolean> {
    const request = context
      .switchToHttp()
      .getRequest<AuthenticatedRequest>();

    if (['GET', 'HEAD', 'OPTIONS'].includes(request.method)) return true;

    const user = request.user;
    if (!user?.orgId || !user?.userId) return true;

    const db = getDb();
    const [member] = await db
      .select({ role: orgMembers.role })
      .from(orgMembers)
      .where(
        and(
          eq(orgMembers.orgId, user.orgId),
          eq(orgMembers.userId, user.userId),
        ),
      )
      .limit(1);

    if (!member) return true;
    user.orgRole = member.role;
    return true;
  }
}
