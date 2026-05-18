import {
  Injectable,
  CanActivate,
  ExecutionContext,
  HttpStatus,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import type { AuthenticatedRequest } from './jwt.guard';
import { AppException } from '../../../common/app-exception';
import { IS_PUBLIC_KEY } from '../decorators/public.decorator';
import { SKIP_ORG_CHECK_KEY } from '../decorators/skip-org-check.decorator';

@Injectable()
export class OrgGuard implements CanActivate {
  constructor(private readonly reflector: Reflector) {}

  canActivate(context: ExecutionContext): boolean {
    const isPublic = this.reflector.getAllAndOverride<boolean>(IS_PUBLIC_KEY, [
      context.getHandler(),
      context.getClass(),
    ]);
    if (isPublic) return true;

    const skipOrgCheck = this.reflector.getAllAndOverride<boolean>(SKIP_ORG_CHECK_KEY, [
      context.getHandler(),
      context.getClass(),
    ]);
    if (skipOrgCheck) return true;

    const request = context.switchToHttp().getRequest<AuthenticatedRequest>();
    const user = request.user;

    if (!user?.orgId) {
      throw new AppException({ code: 'FORBIDDEN', message: 'No organization context', status: HttpStatus.FORBIDDEN, recoverable: false });
    }

    const requestOrgId = request.params.orgId ?? request.body?.orgId;
    if (requestOrgId && requestOrgId !== user.orgId) {
      throw new AppException({ code: 'FORBIDDEN', message: 'Access denied to this organization', status: HttpStatus.FORBIDDEN, recoverable: false });
    }

    return true;
  }
}
