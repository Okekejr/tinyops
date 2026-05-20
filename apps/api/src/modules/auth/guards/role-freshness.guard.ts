import { Injectable, CanActivate, ExecutionContext, HttpStatus } from '@nestjs/common';
import { getDb, orgMembers } from '@tinyops/db';
import { and, eq } from 'drizzle-orm';
import type { AuthenticatedRequest } from './jwt.guard';
import { AppException } from '../../../common/app-exception';
import { logger as rootLogger } from '../../../common/logger';
import { BoundedMap } from '../../../common/bounded-map';
import { CACHE_NAMES } from '../../../common/cache-names';

const log = rootLogger.child({ service: 'RoleFreshnessGuard' });

const membershipCache = new BoundedMap<string, { role: string; checkedAt: number }>({
  maxSize: 5_000,
  ttlMs: 5 * 60 * 1000,
  mode: 'count',
  name: CACHE_NAMES.ROLE_FRESHNESS,
});

export function clearMembershipCache(userId: string, orgId: string): void {
  membershipCache.delete(`${userId}:${orgId}`);
}

@Injectable()
export class RoleFreshnessGuard implements CanActivate {
  async canActivate(context: ExecutionContext): Promise<boolean> {
    const request = context.switchToHttp().getRequest<AuthenticatedRequest>();
    const user = request.user;
    if (!user?.orgId || !user?.userId) return true;

    const isRead = ['GET', 'HEAD', 'OPTIONS'].includes(request.method);
    const cacheKey = `${user.userId}:${user.orgId}`;
    const cached = membershipCache.get(cacheKey);

    if (isRead && cached) {
      user.orgRole = cached.role;
      return true;
    }

    let member: { role: string } | undefined;
    try {
      const db = getDb();
      [member] = await db
        .select({ role: orgMembers.role })
        .from(orgMembers)
        .where(and(eq(orgMembers.orgId, user.orgId), eq(orgMembers.userId, user.userId)))
        .limit(1);
    } catch (err) {
      log.warn({ err, userId: user.userId, orgId: user.orgId }, 'Role freshness DB query failed — denying access');
      throw new AppException({
        code: 'SERVICE_UNAVAILABLE',
        message: 'Our systems are temporarily unable to verify your permissions. Please try again in a moment.',
        status: HttpStatus.SERVICE_UNAVAILABLE,
        recoverable: true,
        recoveryHint: 'This is a transient infrastructure issue, not a problem with your account. Read-only operations still work. Please retry shortly.',
      });
    }

    if (!member) {
      membershipCache.delete(cacheKey);
      log.warn(
        { userId: user.userId, orgId: user.orgId, method: request.method, path: request.url },
        'Blocked access from revoked member (security.unauthorized_access_attempt)',
      );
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
