import {
  Injectable,
  CanActivate,
  ExecutionContext,
  OnModuleInit,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { getDb, users } from '@tinyops/db';
import { eq, desc } from 'drizzle-orm';
import { DELETION_STATUS } from '@tinyops/shared';
import { IS_PUBLIC_KEY } from '../decorators/public.decorator';
import { SKIP_DELETION_CHECK_KEY } from '../decorators/skip-deletion-check.decorator';
import { AppException } from '../../../common/app-exception';
import { logger } from '../../../common/logger';
import { BoundedMap } from '../../../common/bounded-map';
import { CACHE_NAMES } from '../../../common/cache-names';

@Injectable()
export class DeletionStatusGuard implements CanActivate, OnModuleInit {
  private cache = new BoundedMap<string, { status: string }>({
    maxSize: 10_000,
    ttlMs: 30_000,
    mode: 'count',
    name: CACHE_NAMES.DELETION_STATUS,
  });

  constructor(private readonly reflector: Reflector) {}

  async onModuleInit(): Promise<void> {
    try {
      const db = getDb();
      const recentUsers = await db
        .select({ id: users.id, deletionStatus: users.deletionStatus })
        .from(users)
        .orderBy(desc(users.updatedAt))
        .limit(100);
      for (const user of recentUsers) {
        this.cache.set(user.id, { status: user.deletionStatus });
      }
      logger.info({ count: recentUsers.length }, 'Deletion status cache warmed');
    } catch (err) {
      logger.warn({ err }, 'Cache warming failed for deletion-status, starting cold');
    }
  }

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
    let status: string;

    if (cached) {
      status = cached.status;
    } else {
      const db = getDb();
      const [user] = await db
        .select({ deletionStatus: users.deletionStatus })
        .from(users)
        .where(eq(users.id, userId))
        .limit(1);
      status = user?.deletionStatus ?? DELETION_STATUS.ACTIVE;
      this.cache.set(userId, { status });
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
