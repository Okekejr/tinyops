import {
  Injectable,
  CanActivate,
  ExecutionContext,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { getDb, organizations } from '@tinyops/db';
import { eq } from 'drizzle-orm';
import { DELETION_STATUS } from '@tinyops/shared';
import { IS_PUBLIC_KEY } from '../decorators/public.decorator';
import { SKIP_ORG_DELETION_CHECK_KEY } from '../decorators/skip-org-deletion-check.decorator';
import { AppException } from '../../../common/app-exception';
import { BoundedMap } from '../../../common/bounded-map';
import { CACHE_NAMES } from '../../../common/cache-names';

@Injectable()
export class OrgDeletionStatusGuard implements CanActivate {
  private cache = new BoundedMap<string, { status: string }>({
    maxSize: 5_000,
    ttlMs: 10_000,
    mode: 'count',
    name: CACHE_NAMES.ORG_DELETION_STATUS,
  });

  constructor(private readonly reflector: Reflector) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const isPublic = this.reflector.getAllAndOverride<boolean>(IS_PUBLIC_KEY, [
      context.getHandler(),
      context.getClass(),
    ]);
    if (isPublic) return true;

    const skip = this.reflector.getAllAndOverride<boolean>(SKIP_ORG_DELETION_CHECK_KEY, [
      context.getHandler(),
      context.getClass(),
    ]);
    if (skip) return true;

    const request = context.switchToHttp().getRequest();
    const orgId = request.user?.orgId;
    if (!orgId) return true;

    const method = request.method?.toUpperCase();
    if (method === 'GET') return true;

    const cached = this.cache.get(orgId);
    let status: string;

    if (cached) {
      status = cached.status;
    } else {
      const db = getDb();
      const [org] = await db
        .select({ deletionStatus: organizations.deletionStatus })
        .from(organizations)
        .where(eq(organizations.id, orgId))
        .limit(1);
      status = org?.deletionStatus ?? DELETION_STATUS.ACTIVE;
      this.cache.set(orgId, { status });
    }

    if (status === DELETION_STATUS.PENDING_DELETION) {
      throw new AppException({
        status: 403,
        code: 'ORG_PENDING_DELETION',
        message: 'This organization is scheduled for deletion. No changes can be saved. Contact the owner to cancel deletion.',
        recoveryHint: 'Contact the owner to cancel deletion.',
        recoveryUrl: '/settings?tab=danger',
      });
    }

    return true;
  }
}
