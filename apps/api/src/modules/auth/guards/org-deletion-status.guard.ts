import {
  Injectable,
  CanActivate,
  ExecutionContext,
  ForbiddenException,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { getDb, organizations } from '@tinyops/db';
import { eq } from 'drizzle-orm';
import { IS_PUBLIC_KEY } from '../decorators/public.decorator';
import { SKIP_ORG_DELETION_CHECK_KEY } from '../decorators/skip-org-deletion-check.decorator';

@Injectable()
export class OrgDeletionStatusGuard implements CanActivate {
  private cache = new Map<string, { status: string; ts: number }>();
  private static readonly CACHE_TTL = 10_000;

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
    const now = Date.now();
    let status: string;

    if (cached && now - cached.ts < OrgDeletionStatusGuard.CACHE_TTL) {
      status = cached.status;
    } else {
      const db = getDb();
      const [org] = await db
        .select({ deletionStatus: organizations.deletionStatus })
        .from(organizations)
        .where(eq(organizations.id, orgId))
        .limit(1);
      status = org?.deletionStatus ?? 'active';
      this.cache.set(orgId, { status, ts: now });
    }

    if (status === 'pending_deletion') {
      throw new ForbiddenException({
        statusCode: 403,
        code: 'ORG_PENDING_DELETION',
        message: 'This organization is scheduled for deletion. No changes can be saved. Contact the owner to cancel deletion.',
      });
    }

    return true;
  }
}
