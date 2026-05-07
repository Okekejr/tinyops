import { Controller, Get, Post, Patch, Delete, Body, Param, UseGuards, Req, HttpStatus, Inject, type OnModuleDestroy } from '@nestjs/common';
import type IORedis from 'ioredis';
import { AppException } from '../../common/app-exception';
import { Audit } from '../../common/interceptors/audit.interceptor';
import { JwtGuard } from './guards/jwt.guard';
import { OrgGuard } from './guards/org.guard';
import { RolesGuard } from './guards/roles.guard';
import { Roles } from './decorators/roles.decorator';
import { HealthCheckBypass } from './decorators/health-check-bypass.decorator';
import { SecurityAlertService } from './security-alert.service';
import { SessionService } from './session.service';
import { RevocationStoreService } from './revocation-store.service';
import { EmailQueueService } from '../notifications/email-queue.service';
import { getDb, users, orgMembers } from '@tinyops/db';
import { eq, and } from 'drizzle-orm';
import { hash, compare } from 'bcryptjs';
import { logger } from '../../common/logger';
import type { AuthenticatedRequest } from './guards/jwt.guard';

const RATE_LIMIT_MAX = 5;
const RATE_LIMIT_WINDOW_MS = 15 * 60 * 1000;
const MAX_FALLBACK_ENTRIES = 500;

@Controller('api/auth')
export class AuthController implements OnModuleDestroy {
  private readonly fallbackAttempts = new Map<string, { count: number; resetAt: number }>();
  private readonly cleanupInterval: ReturnType<typeof setInterval>;

  constructor(
    @Inject('REDIS') private readonly redis: IORedis | null,
    private readonly securityAlertService: SecurityAlertService,
    private readonly sessionService: SessionService,
    private readonly revocationStore: RevocationStoreService,
    private readonly emailQueue: EmailQueueService,
  ) {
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

    const lastLogin = await this.sessionService.getLastLogin(req.user.userId);

    return {
      userId: req.user.userId,
      orgId: req.user.orgId,
      orgRole: req.user.orgRole,
      name: user?.name ?? null,
      email: user?.email ?? null,
      avatarUrl: user?.avatarUrl ?? null,
      isOAuth: !!user?.githubId,
      lastLoginAt: lastLogin?.createdAt?.toISOString() ?? null,
      lastLoginDevice: lastLogin?.deviceName ?? null,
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

  @Post('invalidate-sessions')
  @UseGuards(JwtGuard)
  @Audit({
    action: 'security.sessions_cleared',
    resourceType: 'auth',
    getResourceId: () => null,
    getResourceName: () => null,
  })
  async invalidateSessions(@Req() req: AuthenticatedRequest) {
    const rateLimitKey = `auth:invalidate-sessions:${req.user.userId}`;
    await this.checkSessionInvalidateRateLimit(rateLimitKey);

    const now = new Date();
    const db = getDb();
    await db.update(users)
      .set({ tokenInvalidatedAt: now })
      .where(eq(users.id, req.user.userId));

    const revokedCount = await this.sessionService.revokeAll(req.user.userId, req.user.sid);

    await this.revocationStore.writeInvalidationToCache(req.user.userId, now);

    this.sendSessionsRevokedEmail(req, revokedCount).catch(err =>
      logger.error({ err, userId: req.user.userId }, 'Failed to queue sessions-revoked email'),
    );

    return { success: true, revokedCount, message: 'All other sessions have been signed out.' };
  }

  private async sendSessionsRevokedEmail(req: AuthenticatedRequest, revokedCount: number): Promise<void> {
    const db = getDb();
    const [user] = await db.select({ email: users.email }).from(users).where(eq(users.id, req.user.userId)).limit(1);
    if (!user?.email) return;

    const deviceName = req.headers['user-agent'] ?? 'Unknown device';
    const triggeredAt = new Date().toLocaleString('en-US', { dateStyle: 'medium', timeStyle: 'short', timeZone: 'UTC' });

    await this.emailQueue.queueEmail({
      to: user.email,
      subject: 'All sessions signed out on your TinyOps account',
      templateId: 'sessions-revoked',
      data: {
        revokedCount,
        triggeredAt,
        deviceName,
        settingsUrl: `${process.env.NEXT_PUBLIC_APP_URL ?? 'https://tinyops.cc'}/settings?tab=security`,
        appUrl: process.env.NEXT_PUBLIC_APP_URL ?? 'https://tinyops.cc',
      },
      notificationId: null,
    });
  }

  @Get('security-config')
  @UseGuards(JwtGuard, OrgGuard, RolesGuard)
  @Roles('owner', 'admin')
  async getSecurityConfig(@Req() req: AuthenticatedRequest) {
    return this.securityAlertService.getOrgSecurityConfig(req.user.orgId);
  }

  @Patch('security-config')
  @UseGuards(JwtGuard, OrgGuard, RolesGuard)
  @Roles('owner', 'admin')
  @Audit({ action: 'security.config_updated', resourceType: 'auth' })
  async updateSecurityConfig(
    @Req() req: AuthenticatedRequest,
    @Body() body: { enabled?: boolean; tokenRejectionThreshold?: number; notifyRoles?: ('owner' | 'admin')[]; alertCooldownHours?: number },
  ) {
    if (body.tokenRejectionThreshold !== undefined && (!Number.isInteger(body.tokenRejectionThreshold) || body.tokenRejectionThreshold < 1 || body.tokenRejectionThreshold > 100)) {
      throw new AppException({ code: 'VALIDATION_FAILED', message: 'Threshold must be an integer between 1 and 100', status: HttpStatus.BAD_REQUEST });
    }
    if (body.alertCooldownHours !== undefined && (!Number.isInteger(body.alertCooldownHours) || body.alertCooldownHours < 1 || body.alertCooldownHours > 24)) {
      throw new AppException({ code: 'VALIDATION_FAILED', message: 'Cooldown must be an integer between 1 and 24 hours', status: HttpStatus.BAD_REQUEST });
    }
    if (body.notifyRoles !== undefined && (body.notifyRoles.length === 0 || !body.notifyRoles.every(r => ['owner', 'admin'].includes(r)))) {
      throw new AppException({ code: 'VALIDATION_FAILED', message: 'At least one role (owner or admin) must be selected', status: HttpStatus.BAD_REQUEST });
    }
    return this.securityAlertService.updateSecurityConfig(req.user.orgId, body);
  }

  @Get('sessions')
  @UseGuards(JwtGuard)
  async listSessions(@Req() req: AuthenticatedRequest) {
    const activeSessions = await this.sessionService.listActive(req.user.userId);
    return activeSessions.map(s => ({
      ...s,
      isCurrent: s.id === req.user.sid,
    }));
  }

  @Delete('sessions/:sessionId')
  @UseGuards(JwtGuard)
  @Audit({ action: 'security.session_revoked', resourceType: 'auth', getResourceId: () => null, getResourceName: () => null })
  async revokeSession(
    @Req() req: AuthenticatedRequest,
    @Param('sessionId') sessionId: string,
  ) {
    if (sessionId === req.user.sid) {
      throw new AppException({ code: 'VALIDATION_FAILED', message: 'Cannot revoke current session. Use sign-out instead.', status: HttpStatus.BAD_REQUEST, recoverable: false });
    }
    await this.sessionService.revoke(sessionId, req.user.userId);
    await this.revocationStore.writeRevocationToCache(sessionId);
    return { success: true };
  }

  @Get('health-status')
  @HealthCheckBypass()
  @UseGuards(JwtGuard, OrgGuard, RolesGuard)
  @Roles('owner', 'admin')
  getHealthStatus() {
    return this.revocationStore.getHealthStatus();
  }

  @Get('admin/sessions/:userId')
  @UseGuards(JwtGuard, OrgGuard, RolesGuard)
  @Roles('owner', 'admin')
  async adminListSessions(
    @Req() req: AuthenticatedRequest,
    @Param('userId') userId: string,
  ) {
    await this.verifyOrgMembership(userId, req.user.orgId);
    const sessions = await this.sessionService.listActive(userId);
    return sessions.map(s => ({ ...s, isCurrent: false }));
  }

  @Delete('admin/sessions/:userId/:sessionId')
  @UseGuards(JwtGuard, OrgGuard, RolesGuard)
  @Roles('owner', 'admin')
  @Audit({ action: 'security.admin_session_revoked', resourceType: 'auth', getResourceId: () => null, getResourceName: () => null })
  async adminRevokeSession(
    @Req() req: AuthenticatedRequest,
    @Param('userId') userId: string,
    @Param('sessionId') sessionId: string,
  ) {
    const rateLimitKey = `auth:admin-revoke:${req.user.userId}`;
    await this.checkAdminRateLimit(rateLimitKey, 20);
    await this.verifyOrgMembership(userId, req.user.orgId);
    await this.sessionService.revoke(sessionId, userId);
    await this.revocationStore.writeRevocationToCache(sessionId);
    return { success: true };
  }

  @Post('admin/invalidate-sessions/:userId')
  @UseGuards(JwtGuard, OrgGuard, RolesGuard)
  @Roles('owner', 'admin')
  @Audit({ action: 'security.admin_sessions_cleared', resourceType: 'auth', getResourceId: () => null, getResourceName: () => null })
  async adminInvalidateSessions(
    @Req() req: AuthenticatedRequest,
    @Param('userId') userId: string,
  ) {
    const rateLimitKey = `auth:admin-invalidate:${req.user.userId}`;
    await this.checkAdminRateLimit(rateLimitKey, 10);
    await this.verifyOrgMembership(userId, req.user.orgId);

    const now = new Date();
    const db = getDb();
    await db.update(users).set({ tokenInvalidatedAt: now }).where(eq(users.id, userId));
    const revokedCount = await this.sessionService.revokeAll(userId);
    await this.revocationStore.writeInvalidationToCache(userId, now);

    this.sendAdminRevokedEmail(userId, req.user.userId, revokedCount).catch(err =>
      logger.error({ err, userId }, 'Failed to queue admin-sessions-revoked email'),
    );

    return { success: true, revokedCount };
  }

  private async verifyOrgMembership(userId: string, orgId: string): Promise<void> {
    const db = getDb();
    const [member] = await db.select({ userId: orgMembers.userId })
      .from(orgMembers)
      .where(and(eq(orgMembers.userId, userId), eq(orgMembers.orgId, orgId)))
      .limit(1);
    if (!member) {
      throw new AppException({ code: 'NOT_FOUND', message: 'User not found in organization', status: HttpStatus.NOT_FOUND, recoverable: false });
    }
  }

  private async checkAdminRateLimit(key: string, maxCalls: number): Promise<void> {
    const windowMs = 60_000;
    if (this.redis) {
      try {
        const count = await this.redis.incr(key);
        if (count === 1) await this.redis.pexpire(key, windowMs);
        if (count > maxCalls) {
          throw new AppException({ code: 'VALIDATION_FAILED', message: 'Too many requests. Please try again in a minute.', status: HttpStatus.TOO_MANY_REQUESTS });
        }
        return;
      } catch (error) {
        if (error instanceof AppException) throw error;
      }
    }
    const now = Date.now();
    const attempts = this.fallbackAttempts.get(key);
    if (attempts && attempts.count >= maxCalls && now < attempts.resetAt) {
      throw new AppException({ code: 'VALIDATION_FAILED', message: 'Too many requests. Please try again in a minute.', status: HttpStatus.TOO_MANY_REQUESTS });
    }
    if (!attempts || now >= attempts.resetAt) {
      this.fallbackAttempts.set(key, { count: 1, resetAt: now + windowMs });
    } else {
      attempts.count++;
    }
  }

  private async sendAdminRevokedEmail(userId: string, adminUserId: string, revokedCount: number): Promise<void> {
    const db = getDb();
    const [user] = await db.select({ email: users.email }).from(users).where(eq(users.id, userId)).limit(1);
    if (!user?.email) return;

    const [admin] = await db.select({ name: users.name }).from(users).where(eq(users.id, adminUserId)).limit(1);
    const triggeredAt = new Date().toLocaleString('en-US', { dateStyle: 'medium', timeStyle: 'short', timeZone: 'UTC' });

    await this.emailQueue.queueEmail({
      to: user.email,
      subject: `An administrator signed you out of ${revokedCount} session${revokedCount !== 1 ? 's' : ''}`,
      templateId: 'admin-sessions-revoked',
      data: {
        revokedCount,
        adminName: admin?.name ?? 'An administrator',
        triggeredAt,
        settingsUrl: `${process.env.NEXT_PUBLIC_APP_URL ?? 'https://tinyops.cc'}/settings?tab=security`,
        appUrl: process.env.NEXT_PUBLIC_APP_URL ?? 'https://tinyops.cc',
      },
      notificationId: null,
    });
  }

  private async checkSessionInvalidateRateLimit(key: string): Promise<void> {
    const maxCalls = 5;
    const windowMs = 60_000;

    if (this.redis) {
      try {
        const count = await this.redis.incr(key);
        if (count === 1) await this.redis.pexpire(key, windowMs);
        if (count > maxCalls) {
          throw new AppException({ code: 'VALIDATION_FAILED', message: 'Too many requests. Please try again in a minute.', status: HttpStatus.TOO_MANY_REQUESTS });
        }
        return;
      } catch (error) {
        if (error instanceof AppException) throw error;
      }
    }

    const now = Date.now();
    const attempts = this.fallbackAttempts.get(key);
    if (attempts && attempts.count >= maxCalls && now < attempts.resetAt) {
      throw new AppException({ code: 'VALIDATION_FAILED', message: 'Too many requests. Please try again in a minute.', status: HttpStatus.TOO_MANY_REQUESTS });
    }
    if (!attempts || now >= attempts.resetAt) {
      this.fallbackAttempts.set(key, { count: 1, resetAt: now + windowMs });
    } else {
      attempts.count++;
    }
  }

  private async checkPasswordRateLimit(userId: string): Promise<void> {
    const key = `auth:pwd-attempts:${userId}`;

    if (this.redis) {
      try {
        const countStr = await this.redis.get(key);
        const count = countStr ? (parseInt(countStr, 10) || 0) : 0;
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
