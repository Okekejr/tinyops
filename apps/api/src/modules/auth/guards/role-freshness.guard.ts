import { Injectable, CanActivate, ExecutionContext, HttpStatus } from '@nestjs/common';
import { getDb, orgMembers } from '@tinyops/db';
import { and, eq } from 'drizzle-orm';
import type { AuthenticatedRequest } from './jwt.guard';
import { AppException } from '../../../common/app-exception';

const CACHE_TTL_MS = 5 * 60 * 1000;
const membershipCache = new Map<string, { role: string; checkedAt: number }>();

@Injectable()
export class RoleFreshnessGuard implements CanActivate {
  async canActivate(context: ExecutionContext): Promise<boolean> {
    const request = context.switchToHttp().getRequest<AuthenticatedRequest>();
    const user = request.user;
    if (!user?.orgId || !user?.userId) return true;

    const isRead = ['GET', 'HEAD', 'OPTIONS'].includes(request.method);
    const cacheKey = `${user.userId}:${user.orgId}`;
    const cached = membershipCache.get(cacheKey);

    if (isRead && cached && Date.now() - cached.checkedAt < CACHE_TTL_MS) {
      user.orgRole = cached.role;
      return true;
    }

    const db = getDb();
    const [member] = await db
      .select({ role: orgMembers.role })
      .from(orgMembers)
      .where(and(eq(orgMembers.orgId, user.orgId), eq(orgMembers.userId, user.userId)))
      .limit(1);

    if (!member) {
      membershipCache.delete(cacheKey);
      throw new AppException({
        code: 'ORG_MEMBERSHIP_REVOKED',
        message: 'Your access to this organization has been revoked',
        status: HttpStatus.FORBIDDEN,
        recoverable: false,
      });
    }

    membershipCache.set(cacheKey, { role: member.role, checkedAt: Date.now() });
    user.orgRole = member.role;
    return true;
  }
}
