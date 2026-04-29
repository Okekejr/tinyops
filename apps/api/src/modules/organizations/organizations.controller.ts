import { Controller, Get, Req, UseGuards } from '@nestjs/common';
import { JwtGuard, type AuthenticatedRequest } from '../auth/guards/jwt.guard';
import { OrgGuard } from '../auth/guards/org.guard';
import { OrganizationsService } from './organizations.service';

@Controller('api/org')
@UseGuards(JwtGuard, OrgGuard)
export class OrganizationsController {
  constructor(private readonly organizationsService: OrganizationsService) {}

  @Get('profile')
  async getProfile(@Req() req: AuthenticatedRequest) {
    const org = await this.organizationsService.findById(req.user.orgId);
    if (!org) return {};
    return {
      id: org.id,
      name: org.name,
      slug: org.slug,
      plan: org.plan,
      githubAvatarUrl: org.githubAvatarUrl,
    };
  }
}
