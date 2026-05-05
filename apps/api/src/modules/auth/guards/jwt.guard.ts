import {
  Injectable,
  CanActivate,
  ExecutionContext,
  HttpStatus,
  Optional,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { LRUCache } from 'lru-cache';
import { AppException } from '../../../common/app-exception';
import { AuditWriterService } from '../../../common/services/audit-writer.service';
import { SecurityAlertService } from '../security-alert.service';
import { IS_PUBLIC_KEY } from '../decorators/public.decorator';
import { getDb, users, sessions } from '@tinyops/db';
import { eq } from 'drizzle-orm';
import * as jwt from 'jsonwebtoken';
import type { Request } from 'express';

export interface JwtPayload {
  userId: string;
  orgId: string;
  orgRole: string;
  sid?: string;
}

export interface AuthenticatedRequest extends Request {
  user: JwtPayload;
}

@Injectable()
export class JwtGuard implements CanActivate {
  private static MAX_SEGMENT_LENGTH = 2048;

  private invalidationCache = new LRUCache<string, { at: Date | null }>({
    max: 500,
    ttl: 30_000,
  });

  private sessionRevokedCache = new LRUCache<string, { revoked: boolean }>({
    max: 1000,
    ttl: 30_000,
  });

  constructor(
    private readonly reflector: Reflector,
    private readonly auditWriter: AuditWriterService,
    @Optional() private readonly securityAlertService?: SecurityAlertService,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const isPublic = this.reflector.getAllAndOverride<boolean>(IS_PUBLIC_KEY, [
      context.getHandler(),
      context.getClass(),
    ]);
    if (isPublic) return true;

    const request = context.switchToHttp().getRequest<AuthenticatedRequest>();
    const authHeader = request.headers.authorization;

    if (!authHeader?.startsWith('Bearer ')) {
      throw new AppException({ code: 'SESSION_EXPIRED', message: 'Missing or invalid authorization header', status: HttpStatus.UNAUTHORIZED, recoverable: false });
    }

    const token = authHeader.slice(7);
    const secret = process.env.NEXTAUTH_SECRET;

    if (!secret) {
      throw new AppException({ code: 'SESSION_EXPIRED', message: 'Server misconfigured: missing auth secret', status: HttpStatus.UNAUTHORIZED, recoverable: false });
    }

    try {
      const decoded = jwt.verify(token, secret, { algorithms: ['HS256'] }) as JwtPayload & { iat?: number };
      if (!decoded.userId) {
        throw new AppException({ code: 'SESSION_EXPIRED', message: 'Invalid token: missing userId', status: HttpStatus.UNAUTHORIZED, recoverable: false });
      }

      const invalidatedAt = await this.getTokenInvalidatedAt(decoded.userId);
      if (invalidatedAt && decoded.iat && decoded.iat < Math.floor(invalidatedAt.getTime() / 1000)) {
        this.auditWriter.write({
          orgId: decoded.orgId ?? 'system',
          actorId: decoded.userId,
          action: 'security.token_invalidated',
          resourceType: 'auth',
          resourceId: decoded.userId,
          resourceName: null,
          metadata: { reason: 'token_issued_before_invalidation' },
        });
        throw new AppException({ code: 'SESSION_EXPIRED', message: 'Session invalidated. Please sign in again.', status: HttpStatus.UNAUTHORIZED, recoverable: false });
      }

      if (decoded.sid) {
        const isRevoked = await this.isSessionRevoked(decoded.sid);
        if (isRevoked) {
          this.auditWriter.write({
            orgId: decoded.orgId,
            actorId: decoded.userId,
            action: 'security.session_revoked',
            resourceType: 'auth',
            resourceId: decoded.sid,
            resourceName: null,
            metadata: { reason: 'session_revoked_by_user' },
          });
          throw new AppException({ code: 'SESSION_EXPIRED', message: 'This session has been revoked. Please sign in again.', status: HttpStatus.UNAUTHORIZED, recoverable: false });
        }
      }

      request.user = decoded;
      return true;
    } catch (error) {
      if (error instanceof AppException) throw error;
      if (error instanceof jwt.TokenExpiredError) {
        throw new AppException({ code: 'SESSION_EXPIRED', message: 'Token expired', status: HttpStatus.UNAUTHORIZED, recoverable: false });
      }
      if (error instanceof jwt.JsonWebTokenError) {
        const ip = this.extractClientIp(request);
        const userAgent = request.headers['user-agent'] ?? 'unknown';
        const header = this.safeDecodeHeader(token);
        const claimedPayload = this.safeDecodePayload(token);

        const metadata = {
          reason: error.message,
          ip,
          userAgent,
          tokenAlg: header?.alg ?? 'unknown',
          tokenTyp: header?.typ ?? 'unknown',
          claimedOrgId: claimedPayload?.orgId ?? null,
        };

        this.auditWriter.write({
          orgId: claimedPayload?.orgId ?? 'system',
          actorId: claimedPayload?.userId ?? 'anonymous',
          action: 'security.token_rejected',
          resourceType: 'auth',
          resourceId: null,
          resourceName: null,
          metadata,
        });

        this.securityAlertService?.onTokenRejected(claimedPayload?.orgId ?? 'system', metadata);

        throw new AppException({ code: 'SESSION_EXPIRED', message: 'Invalid token', status: HttpStatus.UNAUTHORIZED, recoverable: false });
      }
      throw error;
    }
  }

  private async getTokenInvalidatedAt(userId: string): Promise<Date | null> {
    const cached = this.invalidationCache.get(userId);
    if (cached !== undefined) return cached.at;

    try {
      const db = getDb();
      const [user] = await db.select({ tokenInvalidatedAt: users.tokenInvalidatedAt })
        .from(users).where(eq(users.id, userId)).limit(1);
      const value = user?.tokenInvalidatedAt ?? null;
      this.invalidationCache.set(userId, { at: value });
      return value;
    } catch (error) {
      // Fail-open: prefer availability over locking all users on DB hiccup
      return null;
    }
  }

  private async isSessionRevoked(sessionId: string): Promise<boolean> {
    const cached = this.sessionRevokedCache.get(sessionId);
    if (cached !== undefined) return cached.revoked;

    try {
      const db = getDb();
      const [session] = await db.select({ revokedAt: sessions.revokedAt })
        .from(sessions).where(eq(sessions.id, sessionId)).limit(1);
      const revoked = session !== undefined && session.revokedAt !== null;
      this.sessionRevokedCache.set(sessionId, { revoked });
      return revoked;
    } catch (error) {
      // Fail-open: prefer availability over locking users on DB hiccup
      return false;
    }
  }

  private safeDecodeHeader(token: string): { alg?: string; typ?: string; kid?: string } | null {
    try {
      const [headerB64] = token.split('.');
      if (!headerB64 || headerB64.length > JwtGuard.MAX_SEGMENT_LENGTH) return null;
      const parsed = JSON.parse(Buffer.from(headerB64, 'base64url').toString());
      return { alg: parsed.alg, typ: parsed.typ, kid: parsed.kid };
    } catch {
      return null;
    }
  }

  private safeDecodePayload(token: string): { orgId?: string; userId?: string } | null {
    try {
      const parts = token.split('.');
      if (!parts[1] || parts[1].length > JwtGuard.MAX_SEGMENT_LENGTH) return null;
      const parsed = JSON.parse(Buffer.from(parts[1], 'base64url').toString());
      return { orgId: parsed.orgId, userId: parsed.userId };
    } catch {
      return null;
    }
  }

  private extractClientIp(request: AuthenticatedRequest): string {
    const xff = request.headers['x-forwarded-for'];
    if (typeof xff === 'string') {
      const ips = xff.split(',').map(s => s.trim());
      return ips[0] ?? request.socket?.remoteAddress ?? 'unknown';
    }
    if (Array.isArray(xff)) return xff[0] ?? 'unknown';
    return request.socket?.remoteAddress ?? 'unknown';
  }
}
