import { Controller, Get, Post, Param, Body, UseGuards, Req } from '@nestjs/common';
import { JwtGuard, type AuthenticatedRequest } from '../auth/guards/jwt.guard';
import { OrgGuard } from '../auth/guards/org.guard';
import { IntegrationsService } from './integrations.service';

@Controller('api/integrations')
@UseGuards(JwtGuard, OrgGuard)
export class IntegrationsController {
  constructor(private readonly integrationsService: IntegrationsService) {}

  @Get()
  async list(@Req() req: AuthenticatedRequest) {
    return this.integrationsService.listByOrg(req.user.orgId);
  }

  @Post(':provider/connect')
  async connect(
    @Req() req: AuthenticatedRequest,
    @Param('provider') provider: string,
    @Body() body: Record<string, unknown>,
  ) {
    return this.integrationsService.connect(req.user.orgId, provider, body);
  }

  @Post(':provider/disconnect')
  async disconnect(@Req() req: AuthenticatedRequest, @Param('provider') provider: string) {
    return this.integrationsService.disconnect(req.user.orgId, provider);
  }

  @Get(':provider/checks')
  getChecks(@Param('provider') provider: string) {
    return this.integrationsService.getChecks(provider);
  }

  @Get(':provider/actions')
  getActions(@Param('provider') provider: string) {
    return this.integrationsService.getActions(provider);
  }
}
