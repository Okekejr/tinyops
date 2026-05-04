import { Controller, Get, Patch, Body, UseGuards, Req, HttpStatus, Inject, type OnModuleDestroy } from '@nestjs/common';
import type IORedis from 'ioredis';
import { AppException } from '../../common/app-exception';
import { JwtGuard } from './guards/jwt.guard';
import { OrgGuard } from './guards/org.guard';
import { getDb, users } from '@tinyops/db';
import { eq } from 'drizzle-orm';
import { hash, compare } from 'bcryptjs';
import type { AuthenticatedRequest } from './guards/jwt.guard';

const RATE_LIMIT_MAX = 5;
const RATE_LIMIT_WINDOW_MS = 15 * 60 * 1000;
const MAX_FALLBACK_ENTRIES = 500;

@Controller('api/auth')
export class AuthController implements OnModuleDestroy {
  private readonly fallbackAttempts = new Map<string, { count: number; resetAt: number }>();
  private readonly cleanupInterval: ReturnType<typeof setInterval>;

  constructor(@Inject('REDIS') private readonly redis: IORedis | null) {
    this.cleanupInterval = setInterval(() => {
      const now = Date.now();
      for (const [key, val] of this.fallbackAttempts) {
        if (now >= val.resetAt) this.fallbackAttempts.delete(key);
      }
    }, 5 * 60_000);
  }

  onModuleDestroy(): void {
    clearInterval(this.cleanupInterval);
    this.fallbackAttempts.clear();
  }

  @Get('me')
  @UseGuards(JwtGuard, OrgGuard)
  me(@Req() req: AuthenticatedRequest) {
    return {
      userId: req.user.userId,
      orgId: req.user.orgId,
      orgRole: req.user.orgRole,
    };
  }

  @Get('profile')
  @UseGuards(JwtGuard, OrgGuard)
  async getProfile(@Req() req: AuthenticatedRequest) {
    const db = getDb();
    const [user] = await db
      .select({ id: users.id, name: users.name, email: users.email, avatarUrl: users.avatarUrl, githubId: users.githubId })
      .from(users)
      .where(eq(users.id, req.user.userId))
      .limit(1);

    return {
      userId: req.user.userId,
      orgId: req.user.orgId,
      orgRole: req.user.orgRole,
      name: user?.name ?? null,
      email: user?.email ?? null,
      avatarUrl: user?.avatarUrl ?? null,
      isOAuth: !!user?.githubId,
    };
  }

  @Patch('profile')
  @UseGuards(JwtGuard, OrgGuard)
  async updateProfile(
    @Req() req: AuthenticatedRequest,
    @Body() body: { name?: string; currentPassword?: string; newPassword?: string },
  ) {
    const db = getDb();
    const [user] = await db.select().from(users).where(eq(users.id, req.user.userId)).limit(1);
    if (!user) throw new AppException({ code: 'VALIDATION_FAILED', message: 'User not found', status: HttpStatus.BAD_REQUEST });

    const updates: Record<string, unknown> = { updatedAt: new Date() };

    if (body.name !== undefined) {
      const trimmed = body.name.trim();
      if (trimmed.length < 2 || trimmed.length > 50) {
        throw new AppException({ code: 'VALIDATION_FAILED', message: 'Name must be between 2 and 50 characters', status: HttpStatus.BAD_REQUEST });
      }
      updates.name = trimmed;
    }

    if (body.newPassword) {
      if (!user.passwordHash) {
        throw new AppException({ code: 'VALIDATION_FAILED', message: 'Your account uses GitHub login, so passwords are not supported. Manage your security through GitHub.', status: HttpStatus.BAD_REQUEST });
      }
      if (!body.currentPassword) {
        throw new AppException({ code: 'VALIDATION_FAILED', message: 'Current password is required to set a new one', status: HttpStatus.BAD_REQUEST });
      }

      await this.checkPasswordRateLimit(req.user.userId);

      const valid = await compare(body.currentPassword, user.passwordHash);
      if (!valid) {
        await this.recordFailedPasswordAttempt(req.user.userId);
        throw new AppException({ code: 'VALIDATION_FAILED', message: 'Current password is incorrect', status: HttpStatus.BAD_REQUEST });
      }

      await this.clearPasswordAttempts(req.user.userId);

      if (body.newPassword.length < 8) {
        throw new AppException({ code: 'VALIDATION_FAILED', message: 'New password must be at least 8 characters', status: HttpStatus.BAD_REQUEST });
      }
      if (body.newPassword.length > 72) {
        throw new AppException({ code: 'VALIDATION_FAILED', message: 'Password must be 72 characters or fewer', status: HttpStatus.BAD_REQUEST });
      }
      updates.passwordHash = await hash(body.newPassword, 12);
    }

    const [updated] = await db
      .update(users)
      .set(updates)
      .where(eq(users.id, req.user.userId))
      .returning({ id: users.id, name: users.name, email: users.email });

    return updated;
  }

  private async checkPasswordRateLimit(userId: string): Promise<void> {
    const key = `auth:pwd-attempts:${userId}`;

    if (this.redis) {
      try {
        const countStr = await this.redis.get(key);
        const count = countStr ? parseInt(countStr, 10) : 0;
        if (count >= RATE_LIMIT_MAX) {
          const ttl = await this.redis.pttl(key);
          const minutes = Math.ceil(Math.max(0, ttl) / 60000);
          throw new AppException({
            code: 'VALIDATION_FAILED',
            message: `Too many password attempts. Please try again in ${minutes} minute${minutes !== 1 ? 's' : ''}.`,
            status: HttpStatus.BAD_REQUEST,
          });
        }
        return;
      } catch (error) {
        if (error instanceof AppException) throw error;
      }
    }

    const now = Date.now();
    const attempts = this.fallbackAttempts.get(userId);
    if (attempts && attempts.count >= RATE_LIMIT_MAX && now < attempts.resetAt) {
      throw new AppException({
        code: 'VALIDATION_FAILED',
        message: 'Too many password attempts. Please try again in a few minutes.',
        status: HttpStatus.BAD_REQUEST,
      });
    }
  }

  private async recordFailedPasswordAttempt(userId: string): Promise<void> {
    const key = `auth:pwd-attempts:${userId}`;

    if (this.redis) {
      try {
        const count = await this.redis.incr(key);
        if (count === 1) {
          await this.redis.pexpire(key, RATE_LIMIT_WINDOW_MS);
        }
        return;
      } catch {
        // Fall through to in-memory
      }
    }

    if (this.fallbackAttempts.size >= MAX_FALLBACK_ENTRIES) {
      const oldest = this.fallbackAttempts.keys().next().value;
      if (oldest) this.fallbackAttempts.delete(oldest);
    }

    const now = Date.now();
    const existing = this.fallbackAttempts.get(userId);
    if (!existing || now >= existing.resetAt) {
      this.fallbackAttempts.set(userId, { count: 1, resetAt: now + RATE_LIMIT_WINDOW_MS });
    } else {
      existing.count++;
    }
  }

  private async clearPasswordAttempts(userId: string): Promise<void> {
    if (this.redis) {
      try {
        await this.redis.del(`auth:pwd-attempts:${userId}`);
      } catch {
        // Best-effort
      }
    }
    this.fallbackAttempts.delete(userId);
  }
}
