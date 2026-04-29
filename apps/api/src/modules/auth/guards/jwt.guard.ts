import {
  Injectable,
  CanActivate,
  ExecutionContext,
  HttpStatus,
} from '@nestjs/common';
import { AppException } from '../../../common/app-exception';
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
  canActivate(context: ExecutionContext): boolean {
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
