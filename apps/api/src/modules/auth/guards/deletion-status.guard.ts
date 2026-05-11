import {
  Injectable,
  CanActivate,
  ExecutionContext,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { getDb, users } from '@tinyops/db';
import { eq } from 'drizzle-orm';
import { DELETION_STATUS } from '@tinyops/shared';
import { IS_PUBLIC_KEY } from '../decorators/public.decorator';
import { SKIP_DELETION_CHECK_KEY } from '../decorators/skip-deletion-check.decorator';
import { AppException } from '../../../common/app-exception';

@Injectable()
export class DeletionStatusGuard implements CanActivate {
  private cache = new Map<string, { status: string; ts: number }>();
  private static readonly CACHE_TTL = 30_000;

  constructor(private readonly reflector: Reflector) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const isPublic = this.reflector.getAllAndOverride<boolean>(IS_PUBLIC_KEY, [
      context.getHandler(),
      context.getClass(),
    ]);
    if (isPublic) return true;

    const skip = this.reflector.getAllAndOverride<boolean>(SKIP_DELETION_CHECK_KEY, [
      context.getHandler(),
      context.getClass(),
    ]);
    if (skip) return true;

    const request = context.switchToHttp().getRequest();
    const userId = request.user?.userId;
    if (!userId) return true;

    const cached = this.cache.get(userId);
    const now = Date.now();
    let status: string;

    if (cached && now - cached.ts < DeletionStatusGuard.CACHE_TTL) {
      status = cached.status;
    } else {
      const db = getDb();
      const [user] = await db
        .select({ deletionStatus: users.deletionStatus })
        .from(users)
        .where(eq(users.id, userId))
        .limit(1);
      status = user?.deletionStatus ?? DELETION_STATUS.ACTIVE;
      this.cache.set(userId, { status, ts: now });
    }

    if (status === DELETION_STATUS.PENDING_DELETION) {
      const method = request.method;
      if (['POST', 'PUT', 'PATCH', 'DELETE'].includes(method)) {
        throw new AppException({
          status: 403,
          code: 'ACCOUNT_PENDING_DELETION',
          message: 'Your account is scheduled for deletion. Cancel deletion in Settings to continue.',
          recoveryHint: 'Cancel deletion in Settings to continue.',
          recoveryUrl: '/settings?tab=danger',
        });
      }
    }

    return true;
  }
}
