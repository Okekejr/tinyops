import {
  Injectable,
  CanActivate,
  ExecutionContext,
  ForbiddenException,
} from '@nestjs/common';
import type { AuthenticatedRequest } from './jwt.guard';

// Validates orgId from URL params or request body against the JWT's orgId.
// Does NOT verify resource-level ownership — service-layer orgId filtering is the real multi-tenancy protection.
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
