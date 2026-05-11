import { Injectable, CanActivate, ExecutionContext, HttpStatus } from '@nestjs/common';
import { getDb, orgMembers } from '@tinyops/db';
import { and, eq } from 'drizzle-orm';
import type { AuthenticatedRequest } from './jwt.guard';
import { AppException } from '../../../common/app-exception';
import { logger as rootLogger } from '../../../common/logger';

const log = rootLogger.child({ service: 'RoleFreshnessGuard' });

const CACHE_TTL_MS = 5 * 60 * 1000;
const MAX_MEMBERSHIP_CACHE_SIZE = 5000;
const membershipCache = new Map<string, { role: string; checkedAt: number }>();

function evictOldest(cache: Map<string, any>, maxSize: number) {
  if (cache.size <= maxSize) return;
  const evictCount = Math.floor(maxSize * 0.2);
  const iterator = cache.keys();
  for (let i = 0; i < evictCount; i++) {
    const { value, done } = iterator.next();
    if (done) break;
    cache.delete(value);
  }
}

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

    if (isRead && cached && Date.now() - cached.checkedAt < CACHE_TTL_MS) {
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
      throw new AppException({
        code: 'ORG_MEMBERSHIP_REVOKED',
        message: 'Your access to this organization has been revoked',
        status: HttpStatus.FORBIDDEN,
        recoverable: false,
      });
    }

    membershipCache.set(cacheKey, { role: member.role, checkedAt: Date.now() });
    evictOldest(membershipCache, MAX_MEMBERSHIP_CACHE_SIZE);
    user.orgRole = member.role;
    return true;
  }
}
