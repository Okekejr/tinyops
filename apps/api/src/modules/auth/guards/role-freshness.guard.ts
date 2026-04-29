import { Injectable, CanActivate, ExecutionContext, HttpStatus } from '@nestjs/common';
import { getDb, orgMembers } from '@tinyops/db';
import { and, eq } from 'drizzle-orm';
import type { AuthenticatedRequest } from './jwt.guard';
import { AppException } from '../../../common/app-exception';

// Refreshes orgRole from the database for write operations (POST/PUT/DELETE/PATCH).
// GET/HEAD/OPTIONS use the JWT role without refresh — acceptable since no @Roles is applied to GET endpoints.
// Rejects removed users (not found in org_members) on write operations.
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

    if (!member) {
      throw new AppException({ code: 'FORBIDDEN', message: 'You are no longer a member of this organization', status: HttpStatus.FORBIDDEN, recoverable: false });
    }
    user.orgRole = member.role;
    return true;
  }
}
