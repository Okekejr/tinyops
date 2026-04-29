import { Controller, Get, Patch, Body, UseGuards, Req, HttpStatus } from '@nestjs/common';
import { AppException } from '../../common/app-exception';
import { JwtGuard } from './guards/jwt.guard';
import { OrgGuard } from './guards/org.guard';
import { getDb, users } from '@tinyops/db';
import { eq } from 'drizzle-orm';
import { hash, compare } from 'bcryptjs';
import type { AuthenticatedRequest } from './guards/jwt.guard';

@Controller('api/auth')
export class AuthController {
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

  // Instance-local rate limiter — sufficient for single-instance deployments.
  // Replace with Redis-backed limiter for multi-instance/production scaling.
  private passwordAttempts = new Map<string, { count: number; resetAt: number }>();

  private checkPasswordRateLimit(userId: string): void {
    const now = Date.now();
    for (const [key, val] of this.passwordAttempts) {
      if (now >= val.resetAt) this.passwordAttempts.delete(key);
    }

    const attempts = this.passwordAttempts.get(userId);
    if (attempts && attempts.count >= 5 && now < attempts.resetAt) {
      throw new AppException({ code: 'VALIDATION_FAILED', message: 'Too many password attempts. Please try again in a few minutes.', status: HttpStatus.BAD_REQUEST });
    }
  }

  private recordFailedPasswordAttempt(userId: string): void {
    const now = Date.now();
    const existing = this.passwordAttempts.get(userId);
    if (!existing || now >= existing.resetAt) {
      this.passwordAttempts.set(userId, { count: 1, resetAt: now + 15 * 60 * 1000 });
    } else {
      this.passwordAttempts.set(userId, { count: existing.count + 1, resetAt: existing.resetAt });
    }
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

      this.checkPasswordRateLimit(req.user.userId);

      const valid = await compare(body.currentPassword, user.passwordHash);
      if (!valid) {
        this.recordFailedPasswordAttempt(req.user.userId);
        throw new AppException({ code: 'VALIDATION_FAILED', message: 'Current password is incorrect', status: HttpStatus.BAD_REQUEST });
      }

      this.passwordAttempts.delete(req.user.userId);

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
}
