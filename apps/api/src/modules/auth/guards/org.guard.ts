import {
  Injectable,
  CanActivate,
  ExecutionContext,
  HttpStatus,
} from '@nestjs/common';
import type { AuthenticatedRequest } from './jwt.guard';
import { AppException } from '../../../common/app-exception';

// Validates orgId from URL params or request body against the JWT's orgId.
// Does NOT verify resource-level ownership — service-layer orgId filtering is the real multi-tenancy protection.
@Injectable()
export class OrgGuard implements CanActivate {
  canActivate(context: ExecutionContext): boolean {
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
