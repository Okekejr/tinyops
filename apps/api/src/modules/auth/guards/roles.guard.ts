import {
  Injectable,
  CanActivate,
  ExecutionContext,
  HttpStatus,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import type { OrgRole } from '@tinyops/shared';
import { ROLES_KEY } from '../decorators/roles.decorator';
import type { AuthenticatedRequest } from './jwt.guard';
import { AppException } from '../../../common/app-exception';

@Injectable()
export class RolesGuard implements CanActivate {
  constructor(private reflector: Reflector) {}

  canActivate(context: ExecutionContext): boolean {
    const requiredRoles = this.reflector.getAllAndOverride<OrgRole[]>(
      ROLES_KEY,
      [context.getHandler(), context.getClass()],
    );
    if (!requiredRoles || requiredRoles.length === 0) return true;

    const request = context
      .switchToHttp()
      .getRequest<AuthenticatedRequest>();
    const userRole = request.user?.orgRole as OrgRole;

    if (!requiredRoles.includes(userRole)) {
      const rolesText = requiredRoles.join(' or ');
      throw new AppException({
        code: 'FORBIDDEN',
        message: `This action requires the ${rolesText} role. Contact your team owner to request access.`,
        status: HttpStatus.FORBIDDEN,
        recoverable: false,
      });
    }
    return true;
  }
}
