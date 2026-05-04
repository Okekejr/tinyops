import {
  Injectable,
  CanActivate,
  ExecutionContext,
  HttpStatus,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { AppException } from '../../../common/app-exception';
import { IS_PUBLIC_KEY } from '../decorators/public.decorator';
import * as jwt from 'jsonwebtoken';
import type { Request } from 'express';

export interface JwtPayload {
  userId: string;
  orgId: string;
  orgRole: string;
}

export interface AuthenticatedRequest extends Request {
  user: JwtPayload;
}

@Injectable()
export class JwtGuard implements CanActivate {
  constructor(private readonly reflector: Reflector) {}

  canActivate(context: ExecutionContext): boolean {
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
      const decoded = jwt.verify(token, secret) as JwtPayload;
      if (!decoded.userId) {
        throw new AppException({ code: 'SESSION_EXPIRED', message: 'Invalid token: missing userId', status: HttpStatus.UNAUTHORIZED, recoverable: false });
      }
      request.user = decoded;
      return true;
    } catch (error) {
      if (error instanceof jwt.TokenExpiredError) {
        throw new AppException({ code: 'SESSION_EXPIRED', message: 'Token expired', status: HttpStatus.UNAUTHORIZED, recoverable: false });
      }
      if (error instanceof jwt.JsonWebTokenError) {
        throw new AppException({ code: 'SESSION_EXPIRED', message: 'Invalid token', status: HttpStatus.UNAUTHORIZED, recoverable: false });
      }
      throw error;
    }
  }
}
