import {
  Injectable,
  CanActivate,
  ExecutionContext,
  ForbiddenException,
} from '@nestjs/common';
import type { AuthenticatedRequest } from './jwt.guard';

@Injectable()
export class OrgGuard implements CanActivate {
  canActivate(context: ExecutionContext): boolean {
    const request = context.switchToHttp().getRequest<AuthenticatedRequest>();
    const user = request.user;

    if (!user?.orgId) {
      throw new ForbiddenException('No organization context');
    }

    const requestOrgId = request.params.orgId ?? request.body?.orgId;
    if (requestOrgId && requestOrgId !== user.orgId) {
      throw new ForbiddenException('Access denied to this organization');
    }

    return true;
  }
}
