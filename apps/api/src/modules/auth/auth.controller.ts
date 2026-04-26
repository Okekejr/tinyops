import { Controller, Get, UseGuards, Req } from '@nestjs/common';
import { JwtGuard } from './guards/jwt.guard';
import { OrgGuard } from './guards/org.guard';
import type { AuthenticatedRequest } from './guards/jwt.guard';

@Controller('api/auth')
export class AuthController {
  @Get('me')
  @UseGuards(JwtGuard, OrgGuard)
  me(@Req() req: AuthenticatedRequest) {
    return {
      userId: req.user.userId,
      orgId: req.user.orgId,
      orgRole: req.user.orgRole,
    };
  }
}
