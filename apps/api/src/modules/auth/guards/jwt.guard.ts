import {
  Injectable,
  CanActivate,
  ExecutionContext,
  HttpStatus,
  Optional,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { AppException } from '../../../common/app-exception';
import { AuditWriterService } from '../../../common/services/audit-writer.service';
import { SecurityAlertService } from '../security-alert.service';
import { RevocationStoreService } from '../revocation-store.service';
import { IS_PUBLIC_KEY } from '../decorators/public.decorator';
import { IS_HEALTH_CHECK_KEY } from '../decorators/health-check-bypass.decorator';
import { logger as rootLogger } from '../../../common/logger';
import { appConfig } from '../../../common/app-config';
import * as jwt from 'jsonwebtoken';
import type { Request } from 'express';

const logger = rootLogger.child({ service: 'JwtGuard' });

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

  constructor(
    private readonly reflector: Reflector,
    private readonly auditWriter: AuditWriterService,
    private readonly revocationStore: RevocationStoreService,
    @Optional() private readonly securityAlertService?: SecurityAlertService,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const isPublic = this.reflector.getAllAndOverride<boolean>(IS_PUBLIC_KEY, [
      context.getHandler(),
      context.getClass(),
    ]);
    if (isPublic) return true;

    const isHealthCheck = this.reflector.getAllAndOverride<boolean>(IS_HEALTH_CHECK_KEY, [
      context.getHandler(),
      context.getClass(),
    ]);

    const request = context.switchToHttp().getRequest<AuthenticatedRequest>();
    const authHeader = request.headers.authorization;

    if (!authHeader?.startsWith('Bearer ')) {
      throw new AppException({ code: 'SESSION_EXPIRED', message: 'Missing or invalid authorization header', status: HttpStatus.UNAUTHORIZED, recoverable: false });
    }

    const token = authHeader.slice(7);
    const secret = appConfig.nextAuthSecret;

    if (!secret) {
      throw new AppException({ code: 'SESSION_EXPIRED', message: 'Server misconfigured: missing auth secret', status: HttpStatus.UNAUTHORIZED, recoverable: false });
    }

    try {
      const decoded = jwt.verify(token, secret, { algorithms: ['HS256'] }) as JwtPayload & { iat?: number };
      if (!decoded.userId) {
        throw new AppException({ code: 'SESSION_EXPIRED', message: 'Invalid token: missing userId', status: HttpStatus.UNAUTHORIZED, recoverable: false });
      }

      if (!isHealthCheck) {
        const invalidatedAt = await this.revocationStore.getTokenInvalidatedAt(decoded.userId);
        if (invalidatedAt && decoded.iat && decoded.iat < Math.floor(invalidatedAt.getTime() / 1000)) {
          void this.auditWriter.write({
            orgId: decoded.orgId ?? 'system',
            actorId: decoded.userId,
            action: 'security.token_invalidated',
            resourceType: 'auth',
            resourceId: decoded.userId,
            resourceName: null,
            metadata: { reason: 'token_issued_before_invalidation' },
          }).catch((err) => logger.error({ err, userId: decoded.userId }, 'Failed to write token_invalidated audit event'));
          throw new AppException({ code: 'SESSION_EXPIRED', message: 'Session invalidated. Please sign in again.', status: HttpStatus.UNAUTHORIZED, recoverable: false });
        }

        if (decoded.sid) {
          const isRevoked = await this.revocationStore.isRevoked(decoded.sid);
          if (isRevoked) {
            void this.auditWriter.write({
              orgId: decoded.orgId,
              actorId: decoded.userId,
              action: 'security.session_revoked',
              resourceType: 'auth',
              resourceId: decoded.sid,
              resourceName: null,
              metadata: { reason: 'session_revoked_by_user' },
            }).catch((err) => logger.error({ err, userId: decoded.userId }, 'Failed to write session_revoked audit event'));
            throw new AppException({ code: 'SESSION_EXPIRED', message: 'This session has been revoked. Please sign in again.', status: HttpStatus.UNAUTHORIZED, recoverable: false });
          }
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

        void this.auditWriter.write({
          orgId: claimedPayload?.orgId ?? 'system',
          actorId: claimedPayload?.userId ?? 'anonymous',
          action: 'security.token_rejected',
          resourceType: 'auth',
          resourceId: null,
          resourceName: null,
          metadata,
        }).catch((err) => logger.error({ err }, 'Failed to write token_rejected audit event'));

        this.securityAlertService?.onTokenRejected(claimedPayload?.orgId ?? 'system', metadata);

        throw new AppException({ code: 'SESSION_EXPIRED', message: 'Invalid token', status: HttpStatus.UNAUTHORIZED, recoverable: false });
      }
      throw error;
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
